use rusqlite::{params, Connection};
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

fn move_preserving_metadata(src: &Path, dst: &Path) -> Result<(), String> {
    if fs::rename(src, dst).is_ok() {
        return Ok(());
    }

    // Cross-volume fallback: copy, verify size, preserve timestamps, then remove source
    let src_meta = fs::metadata(src).map_err(|e| e.to_string())?;
    let expected_len = src_meta.len();
    let modified = src_meta.modified().ok();
    let accessed = src_meta.accessed().ok();

    let copied_len = fs::copy(src, dst).map_err(|e| e.to_string())?;
    if copied_len != expected_len {
        let _ = fs::remove_file(dst);
        return Err("Copied byte count mismatch".to_string());
    }

    if modified.is_some() || accessed.is_some() {
        if let Ok(dst_file) = fs::OpenOptions::new().write(true).open(dst) {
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

    let _ = fs::set_permissions(dst, src_meta.permissions());

    fs::remove_file(src).map_err(|e| {
        let _ = fs::remove_file(dst);
        e.to_string()
    })
}

/// Moves all active (`unreviewed` and `kept`) media items for `month_key` into `target_dir`,
/// keeping filenames and file metadata intact, without holding the SQLite mutex during I/O.
pub fn move_month_media(
    conn_arc: &Arc<Mutex<Connection>>,
    month_key: &str,
    target_dir: &str,
) -> Result<MoveResult, String> {
    let target_root = Path::new(target_dir);
    if !target_root.exists() || !target_root.is_dir() {
        return Err(format!("Destination folder does not exist: {target_dir}"));
    }

    let items: Vec<(i64, String, String, i64)> = {
        let conn = conn_arc.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, path, file_name, size_bytes
                 FROM media_items
                 WHERE month_key = ?1 AND status IN ('unreviewed', 'kept')",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![month_key], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
            })
            .map_err(|e| e.to_string())?;
        rows.filter_map(|r| r.ok()).collect()
    };

    if items.is_empty() {
        return Ok(MoveResult {
            moved_count: 0,
            moved_bytes: 0,
            skipped_paths: Vec::new(),
            failed_paths: Vec::new(),
        });
    }

    let mut moved: Vec<(i64, String, i64)> = Vec::new();
    let mut skipped_paths = Vec::new();
    let mut failed_paths = Vec::new();
    let mut moved_bytes = 0i64;

    for (id, src_str, file_name, size_bytes) in items {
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
        let mut conn = conn_arc.lock().map_err(|e| e.to_string())?;
        let watched_folder_id: Option<i64> = conn
            .query_row(
                "SELECT id FROM folders WHERE ?1 = path OR ?1 LIKE path || '\\%' LIMIT 1",
                params![target_dir],
                |row| row.get(0),
            )
            .ok();

        let tx = conn.transaction().map_err(|e| e.to_string())?;
        if let Some(new_fid) = watched_folder_id {
            let mut stmt = tx
                .prepare("UPDATE media_items SET path = ?1, folder_id = ?2 WHERE id = ?3")
                .map_err(|e| e.to_string())?;
            for (id, new_path, _) in &moved {
                stmt.execute(params![new_path, new_fid, id])
                    .map_err(|e| e.to_string())?;
            }
        } else {
            let mut stmt = tx
                .prepare("DELETE FROM media_items WHERE id = ?1")
                .map_err(|e| e.to_string())?;
            for (id, _, _) in &moved {
                stmt.execute(params![id]).map_err(|e| e.to_string())?;
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
    }

    Ok(MoveResult {
        moved_count: moved.len(),
        moved_bytes,
        skipped_paths,
        failed_paths,
    })
}
