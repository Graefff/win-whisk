use crate::error::{AppError, AppResult};
use rusqlite::{params, Connection};
use serde::Serialize;
use std::path::Path;
use std::sync::{Arc, Mutex};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashResult {
    pub trashed_count: usize,
    pub freed_bytes: i64,
    pub failed_paths: Vec<String>,
}

/// Moves all staged_trash items to the Windows Recycle Bin without holding
/// the SQLite mutex during filesystem I/O.
pub fn commit_staged_trash(
    conn_arc: &Arc<Mutex<Connection>>,
    cache_dir: &Path,
) -> AppResult<TrashResult> {
    let staged: Vec<(i64, String, i64)> = {
        let conn = conn_arc
            .lock()
            .map_err(|_| AppError::OperationFailed("Database lock unavailable".into()))?;
        let mut stmt = conn
            .prepare("SELECT id, path, size_bytes FROM media_items WHERE status = 'staged_trash'")?;
        let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    if staged.is_empty() {
        return Ok(TrashResult {
            trashed_count: 0,
            freed_bytes: 0,
            failed_paths: Vec::new(),
        });
    }

    let staged_mtimes: Vec<i64> = staged
        .iter()
        .map(|(_, p, _)| {
            std::fs::metadata(p)
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0)
        })
        .collect();

    let mut trashed_ids = Vec::new();
    let mut trashed_cache_keys = Vec::new();
    let mut freed_bytes = 0i64;
    let mut failed_paths = Vec::new();

    let existing_paths: Vec<&Path> = staged
        .iter()
        .map(|(_, p, _)| Path::new(p.as_str()))
        .filter(|p| p.exists())
        .collect();

    let batch_ok = if !existing_paths.is_empty() {
        trash::delete_all(&existing_paths).is_ok()
    } else {
        true
    };

    if batch_ok {
        for ((id, path, size), mtime) in staged.iter().zip(staged_mtimes.iter()) {
            trashed_ids.push(*id);
            trashed_cache_keys.push((path.clone(), *mtime));
            freed_bytes += *size;
        }
    } else {
        for ((id, path, size), mtime) in staged.iter().zip(staged_mtimes.iter()) {
            let p = Path::new(path.as_str());
            if !p.exists() || trash::delete(p).is_ok() {
                trashed_ids.push(*id);
                trashed_cache_keys.push((path.clone(), *mtime));
                freed_bytes += *size;
            } else {
                failed_paths.push(path.clone());
            }
        }
    }

    if !trashed_ids.is_empty() {
        let mut conn = conn_arc
            .lock()
            .map_err(|_| AppError::OperationFailed("Database lock unavailable".into()))?;
        let tx = conn.transaction()?;
        {
            let mut stmt = tx.prepare("UPDATE media_items SET status = 'trashed' WHERE id = ?1")?;
            for id in &trashed_ids {
                stmt.execute(params![id])?;
            }
        }
        tx.commit()?;
        drop(conn);
        crate::media::prune_cached_thumbnails(&trashed_cache_keys, cache_dir);
    }

    Ok(TrashResult {
        trashed_count: trashed_ids.len(),
        freed_bytes,
        failed_paths,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn test_commit_staged_trash_with_real_schema() {
        let dir = std::env::temp_dir().join("win_whisk_trash_test");
        let _ = fs::create_dir_all(&dir);
        let db_path = dir.join("test.db");
        let _ = fs::remove_file(&db_path);
        let conn = crate::db::init_db(&db_path).unwrap();
        conn.execute(
            "INSERT INTO folders (path, name, last_scanned_at) VALUES ('C:\\Test', 'Test', 1)",
            [],
        )
        .unwrap();
        let folder_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO media_items (folder_id, path, file_name, ext, media_type, size_bytes, captured_at, month_key, status)
             VALUES (?1, 'C:\\Test\\missing.jpg', 'missing.jpg', 'jpg', 'image', 123, 1000, '1970-01', 'staged_trash')",
            params![folder_id],
        )
        .unwrap();

        let conn_arc = Arc::new(Mutex::new(conn));
        let res = commit_staged_trash(&conn_arc, &dir).unwrap();
        assert_eq!(res.trashed_count, 1);
        assert_eq!(res.freed_bytes, 123);
        assert!(res.failed_paths.is_empty());
        let _ = fs::remove_dir_all(&dir);
    }
}
