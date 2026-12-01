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
    let staged: Vec<(i64, String, i64, i64)> = {
        let conn = conn_arc
            .lock()
            .map_err(|_| AppError::OperationFailed("Database lock unavailable".into()))?;
        let mut stmt = conn.prepare(
            "SELECT id, path, size_bytes, modified_at FROM media_items WHERE status = 'staged_trash'",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };

    if staged.is_empty() {
        return Ok(TrashResult {
            trashed_count: 0,
            freed_bytes: 0,
            failed_paths: Vec::new(),
        });
    }

    let mut trashed_ids = Vec::new();
    let mut trashed_cache_keys = Vec::new();
    let mut freed_bytes = 0i64;
    let mut failed_paths = Vec::new();

    let existing_paths: Vec<&Path> = staged
        .iter()
        .map(|(_, p, _, _)| Path::new(p.as_str()))
        .filter(|p| p.exists())
        .collect();

    let batch_ok = if !existing_paths.is_empty() {
        trash::delete_all(&existing_paths).is_ok()
    } else {
        true
    };

    if batch_ok {
        for (id, path, size, mtime) in &staged {
            trashed_ids.push(*id);
            trashed_cache_keys.push((path.clone(), *mtime));
            freed_bytes += *size;
        }
    } else {
        for (id, path, size, mtime) in &staged {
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
