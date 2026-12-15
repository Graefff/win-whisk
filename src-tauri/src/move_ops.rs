use crate::error::{AppError, AppResult};
use crate::path_guard::{path_is_within_folder, validate_user_directory};
use rusqlite::types::Value as SqlValue;
use rusqlite::{params, params_from_iter, Connection};
use serde::Serialize;
use std::fs::{self, FileTimes};
use std::path::Path;
use std::sync::{Arc, Mutex};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveResult {
    pub moved_count: usize,
    pub moved_bytes: i64,
    pub skipped_paths: Vec<String>,
    pub failed_paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveProgress {
    pub month_key: String,
    pub current: usize,
    pub total: usize,
    pub file_name: String,
}

fn move_preserving_metadata(src: &Path, dst: &Path) -> Result<(), String> {
    if dst.exists() {
        return Err("Destination already exists".into());
    }

    if fs::rename(src, dst).is_ok() {
        return Ok(());
    }

    // Cross-volume fallback: copy to staging temp file, verify size, preserve metadata, atomic rename, then remove source
    let src_meta = fs::metadata(src).map_err(|e| e.to_string())?;
    let expected_len = src_meta.len();
    let modified = src_meta.modified().ok();
    let accessed = src_meta.accessed().ok();

    let tmp_name = format!(
        ".{}.tmp.{}",
        dst.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("media"),
        std::process::id()
    );
    let tmp_dst = dst.with_file_name(tmp_name);

    let copied_len = fs::copy(src, &tmp_dst).map_err(|e| e.to_string())?;
    if copied_len != expected_len {
        let _ = fs::remove_file(&tmp_dst);
        return Err("Copied byte count mismatch".to_string());
    }

    if modified.is_some() || accessed.is_some() {
        if let Ok(dst_file) = fs::OpenOptions::new().write(true).open(&tmp_dst) {
            let mut times = FileTimes::new();
            if let Some(m) = modified {
                times = times.set_modified(m);
            }
            if let Some(a) = accessed {
                times = times.set_accessed(a);
            }
            let _ = dst_file.set_times(times);
        }
    }

    let _ = fs::set_permissions(&tmp_dst, src_meta.permissions());

    if dst.exists() {
        let _ = fs::remove_file(&tmp_dst);
        return Err("Destination appeared during copy".into());
    }

    fs::rename(&tmp_dst, dst).map_err(|e| {
        let _ = fs::remove_file(&tmp_dst);
        e.to_string()
    })?;

    fs::remove_file(src).map_err(|e| {
        let _ = fs::remove_file(dst);
        e.to_string()
    })
}

fn execute_move_items<F>(
    conn_arc: &Arc<Mutex<Connection>>,
    items: Vec<(i64, String, String, i64)>,
    progress_key: &str,
    target_root: &Path,
    on_progress: F,
) -> AppResult<MoveResult>
where
    F: Fn(MoveProgress),
{
    if items.is_empty() {
        return Ok(MoveResult {
            moved_count: 0,
            moved_bytes: 0,
            skipped_paths: Vec::new(),
            failed_paths: Vec::new(),
        });
    }

    let total = items.len();
    let mut moved: Vec<(i64, String, i64)> = Vec::new();
    let mut skipped_paths = Vec::new();
    let mut failed_paths = Vec::new();
    let mut moved_bytes = 0i64;

    for (idx, (id, src_str, file_name, size_bytes)) in items.into_iter().enumerate() {
        on_progress(MoveProgress {
            month_key: progress_key.to_string(),
            current: idx + 1,
            total,
            file_name: file_name.clone(),
        });

        let src = Path::new(&src_str);
        if !src.exists() {
            failed_paths.push(src_str);
            continue;
        }

        let dst = target_root.join(&file_name);
        if src == dst || dst.exists() {
            skipped_paths.push(src_str);
            continue;
        }

        match move_preserving_metadata(src, &dst) {
            Ok(()) => {
                moved_bytes += size_bytes;
                moved.push((id, dst.to_string_lossy().to_string(), size_bytes));
            }
            Err(_) => {
                failed_paths.push(src_str);
            }
        }
    }

    if !moved.is_empty() {
        let mut conn = conn_arc
            .lock()
            .map_err(|_| AppError::OperationFailed("Database lock unavailable".into()))?;

        let watched_folders: Vec<(i64, String)> = {
            let mut stmt = conn.prepare("SELECT id, path FROM folders")?;
            let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };

        let watched_folder_id = watched_folders
            .into_iter()
            .find(|(_, fpath)| path_is_within_folder(target_root, Path::new(fpath)))
            .map(|(fid, _)| fid);

        let tx = conn.transaction()?;
        if let Some(new_fid) = watched_folder_id {
            let mut stmt =
                tx.prepare("UPDATE media_items SET path = ?1, folder_id = ?2 WHERE id = ?3")?;
            for (id, new_path, _) in &moved {
                stmt.execute(params![new_path, new_fid, id])?;
            }
        } else {
            let mut stmt = tx.prepare("DELETE FROM media_items WHERE id = ?1")?;
            for (id, _, _) in &moved {
                stmt.execute(params![id])?;
            }
        }
        tx.commit()?;
    }

    Ok(MoveResult {
        moved_count: moved.len(),
        moved_bytes,
        skipped_paths,
        failed_paths,
    })
}

/// Moves all active (`unreviewed` and `kept`) media items for `month_key` into `target_dir`,
/// keeping filenames and file metadata intact, without holding the SQLite mutex during I/O.
pub fn move_month_media_with_progress<F>(
    conn_arc: &Arc<Mutex<Connection>>,
    month_key: &str,
    target_dir: &str,
    on_progress: F,
) -> AppResult<MoveResult>
where
    F: Fn(MoveProgress),
{
    if month_key.trim().is_empty() {
        return Err(AppError::InvalidInput("Month key cannot be empty".into()));
    }
    let target_root = validate_user_directory(target_dir)?;

    let items: Vec<(i64, String, String, i64)> = {
        let conn = conn_arc
            .lock()
            .map_err(|_| AppError::OperationFailed("Database lock unavailable".into()))?;
        let mut stmt = conn.prepare(
            "SELECT id, path, file_name, size_bytes
             FROM media_items
             WHERE month_key = ?1 AND status IN ('unreviewed', 'kept')",
        )?;
        let rows = stmt.query_map(params![month_key], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    execute_move_items(conn_arc, items, month_key, &target_root, on_progress)
}

/// Moves all active (`unreviewed` and `kept`) media items across multiple finished bucket `keys`
/// into `target_dir`.
pub fn move_buckets_media_with_progress<F>(
    conn_arc: &Arc<Mutex<Connection>>,
    group_by: &str,
    keys: &[String],
    target_dir: &str,
    on_progress: F,
) -> AppResult<MoveResult>
where
    F: Fn(MoveProgress),
{
    if keys.is_empty() {
        return Ok(MoveResult {
            moved_count: 0,
            moved_bytes: 0,
            skipped_paths: Vec::new(),
            failed_paths: Vec::new(),
        });
    }
    let target_root = validate_user_directory(target_dir)?;

    let key_expr = match group_by {
        "month" => "month_key",
        "week" => "STRFTIME('%Y-W%W', captured_at, 'unixepoch', 'localtime')",
        "day" => "DATE(captured_at, 'unixepoch', 'localtime')",
        "year" => "SUBSTR(month_key, 1, 4)",
        "folder" => "CAST(folder_id AS TEXT)",
        "type" => "LOWER(ext)",
        _ => {
            return Err(AppError::InvalidInput(format!(
                "Unsupported group_by mode: {group_by}"
            )))
        }
    };

    let placeholders = vec!["?"; keys.len()].join(", ");
    let bind_vals: Vec<SqlValue> = keys.iter().cloned().map(SqlValue::Text).collect();
    let sql = format!(
        "SELECT id, path, file_name, size_bytes
         FROM media_items
         WHERE {key_expr} IN ({placeholders}) AND status IN ('unreviewed', 'kept')"
    );

    let items: Vec<(i64, String, String, i64)> = {
        let conn = conn_arc
            .lock()
            .map_err(|_| AppError::OperationFailed("Database lock unavailable".into()))?;
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(params_from_iter(bind_vals), |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    let progress_key = if keys.len() == 1 {
        keys[0].as_str()
    } else {
        "__finished__"
    };
    execute_move_items(conn_arc, items, progress_key, &target_root, on_progress)
}

#[cfg(test)]
pub fn move_month_media(
    conn_arc: &Arc<Mutex<Connection>>,
    month_key: &str,
    target_dir: &str,
) -> AppResult<MoveResult> {
    move_month_media_with_progress(conn_arc, month_key, target_dir, |_| {})
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_move_month_skips_collisions_and_preserves_names() {
        let base = std::env::temp_dir().join(format!("wd_move_test_{}", std::process::id()));
        let src_dir = base.join("src");
        let dst_dir = base.join("dst");
        fs::create_dir_all(&src_dir).unwrap();
        fs::create_dir_all(&dst_dir).unwrap();

        let src_a = src_dir.join("photo_a.jpg");
        let src_b = src_dir.join("photo_b.jpg");
        let dst_b = dst_dir.join("photo_b.jpg");
        fs::write(&src_a, b"12345").unwrap();
        fs::write(&src_b, b"67890").unwrap();
        fs::write(&dst_b, b"existing").unwrap();

        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "
            CREATE TABLE folders (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT UNIQUE, name TEXT, last_scanned_at INTEGER);
            CREATE TABLE media_items (id INTEGER PRIMARY KEY AUTOINCREMENT, folder_id INTEGER, path TEXT UNIQUE, file_name TEXT, ext TEXT, media_type TEXT, size_bytes INTEGER, captured_at INTEGER, month_key TEXT, status TEXT);
            ",
        ).unwrap();
        conn.execute("INSERT INTO folders (path, name, last_scanned_at) VALUES (?1, 'src', 1)", params![src_dir.to_string_lossy().to_string()]).unwrap();
        let fid = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO media_items (folder_id, path, file_name, ext, media_type, size_bytes, captured_at, month_key, status)
             VALUES (?1, ?2, 'photo_a.jpg', 'jpg', 'image', 5, 1700000000, '2026-11', 'kept'),
                    (?1, ?3, 'photo_b.jpg', 'jpg', 'image', 5, 1700000000, '2026-11', 'unreviewed')",
            params![fid, src_a.to_string_lossy().to_string(), src_b.to_string_lossy().to_string()],
        ).unwrap();

        let arc = Arc::new(Mutex::new(conn));
        let res = move_month_media(&arc, "2026-11", &dst_dir.to_string_lossy()).unwrap();

        assert_eq!(res.moved_count, 1);
        assert_eq!(res.skipped_paths.len(), 1);
        assert!(dst_dir.join("photo_a.jpg").exists());
        assert!(!src_a.exists());
        assert!(src_b.exists());

        let _ = fs::remove_dir_all(&base);
    }
}
