use super::DedupeFilter;
use crate::db::{map_media_item, media_type_clause, MediaItem};
use crate::error::{AppError, AppResult};
use rusqlite::types::Value as SqlValue;
use rusqlite::{params, params_from_iter, Connection};
use std::sync::{Arc, Mutex};

pub(super) struct CachedCandidate {
    pub item: MediaItem,
    pub cached_size: Option<i64>,
    pub cached_mtime: Option<i64>,
    pub cached_sha256: Option<String>,
    pub cached_dhash: Option<i64>,
}

fn build_filter_clauses(filter: &DedupeFilter) -> AppResult<(String, Vec<SqlValue>)> {
    let mut clauses = Vec::new();
    let mut bind_vals = Vec::new();

    let _ = media_type_clause(&filter.media_filter)?;
    match filter.media_filter.as_str() {
        "image" => clauses.push("m.media_type = 'image'".to_string()),
        "video" => clauses.push("m.media_type = 'video'".to_string()),
        _ => {}
    }

    if let Some(fid) = filter.folder_id {
        clauses.push("m.folder_id = ?".to_string());
        bind_vals.push(SqlValue::Integer(fid));
    }

    let q = filter.search_query.trim().to_ascii_lowercase();
    if !q.is_empty() {
        clauses.push("INSTR(LOWER(m.path), ?) > 0".to_string());
        bind_vals.push(SqlValue::Text(q));
    }

    let sql = if clauses.is_empty() {
        "1 = 1".to_string()
    } else {
        clauses.join(" AND ")
    };
    Ok((sql, bind_vals))
}

pub(super) fn load_size_candidates(
    conn: &Connection,
    filter: &DedupeFilter,
) -> AppResult<Vec<CachedCandidate>> {
    let (filter_sql, mut bind_vals) = build_filter_clauses(filter)?;
    let (_, inner_vals) = build_filter_clauses(filter)?;
    bind_vals.extend(inner_vals);

    let sql = format!(
        "
        SELECT m.id, m.folder_id, m.path, m.file_name, m.ext, m.media_type, m.size_bytes, m.captured_at, m.month_key, m.status,
               h.size_bytes, h.mtime, h.sha256, h.dhash
        FROM media_items m
        LEFT JOIN file_hashes h ON h.item_id = m.id
        WHERE m.status != 'trashed'
          AND m.size_bytes > 0
          AND {filter_sql}
          AND m.size_bytes IN (
              SELECT m2.size_bytes
              FROM media_items m2
              WHERE m2.status != 'trashed'
                AND m2.size_bytes > 0
                AND {}
              GROUP BY m2.size_bytes
              HAVING COUNT(*) > 1
          )
        ORDER BY m.size_bytes DESC, m.captured_at ASC, m.id ASC
        ",
        filter_sql.replace("m.", "m2.")
    );

    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params_from_iter(bind_vals), |row| {
        Ok(CachedCandidate {
            item: map_media_item(row)?,
            cached_size: row.get(10)?,
            cached_mtime: row.get(11)?,
            cached_sha256: row.get(12)?,
            cached_dhash: row.get(13)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub(super) fn load_image_candidates(
    conn: &Connection,
    filter: &DedupeFilter,
) -> AppResult<Vec<CachedCandidate>> {
    let (filter_sql, bind_vals) = build_filter_clauses(filter)?;
    let sql = format!(
        "
        SELECT m.id, m.folder_id, m.path, m.file_name, m.ext, m.media_type, m.size_bytes, m.captured_at, m.month_key, m.status,
               h.size_bytes, h.mtime, h.sha256, h.dhash
        FROM media_items m
        LEFT JOIN file_hashes h ON h.item_id = m.id
        WHERE m.status != 'trashed'
          AND m.media_type = 'image'
          AND LOWER(m.ext) IN ('jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif')
          AND {filter_sql}
        ORDER BY m.size_bytes DESC, m.id ASC
        "
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params_from_iter(bind_vals), |row| {
        Ok(CachedCandidate {
            item: map_media_item(row)?,
            cached_size: row.get(10)?,
            cached_mtime: row.get(11)?,
            cached_sha256: row.get(12)?,
            cached_dhash: row.get(13)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub(super) fn upsert_sha256_cache(
    conn_arc: &Arc<Mutex<Connection>>,
    entries: &[(i64, i64, i64, String)],
) -> AppResult<()> {
    if entries.is_empty() {
        return Ok(());
    }
    let mut conn = conn_arc
        .lock()
        .map_err(|_| AppError::OperationFailed("Database lock unavailable".into()))?;
    let tx = conn.transaction()?;
    {
        let mut stmt = tx.prepare(
            "INSERT INTO file_hashes (item_id, size_bytes, mtime, sha256)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(item_id) DO UPDATE SET
               size_bytes = excluded.size_bytes,
               mtime = excluded.mtime,
               sha256 = excluded.sha256,
               dhash = CASE
                 WHEN file_hashes.size_bytes = excluded.size_bytes AND file_hashes.mtime = excluded.mtime
                 THEN file_hashes.dhash
                 ELSE NULL
               END",
        )?;
        for (item_id, size_bytes, mtime, sha256) in entries {
            stmt.execute(params![item_id, size_bytes, mtime, sha256])?;
        }
    }
    tx.commit()?;
    Ok(())
}

pub(super) fn upsert_dhash_cache(
    conn_arc: &Arc<Mutex<Connection>>,
    entries: &[(i64, i64, i64, i64)],
) -> AppResult<()> {
    if entries.is_empty() {
        return Ok(());
    }
    let mut conn = conn_arc
        .lock()
        .map_err(|_| AppError::OperationFailed("Database lock unavailable".into()))?;
    let tx = conn.transaction()?;
    {
        let mut stmt = tx.prepare(
            "INSERT INTO file_hashes (item_id, size_bytes, mtime, dhash)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(item_id) DO UPDATE SET
               size_bytes = excluded.size_bytes,
               mtime = excluded.mtime,
               dhash = excluded.dhash,
               sha256 = CASE
                 WHEN file_hashes.size_bytes = excluded.size_bytes AND file_hashes.mtime = excluded.mtime
                 THEN file_hashes.sha256
                 ELSE NULL
               END",
        )?;
        for (item_id, size_bytes, mtime, dhash) in entries {
            stmt.execute(params![item_id, size_bytes, mtime, dhash])?;
        }
    }
    tx.commit()?;
    Ok(())
}
