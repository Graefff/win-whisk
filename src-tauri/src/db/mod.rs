mod buckets;
mod queue;

pub use buckets::{get_month_buckets, get_queue_buckets};
pub use queue::{get_queue, get_staged_trash, map_media_item, media_type_clause};

use crate::error::{AppError, AppResult};
use crate::path_guard::is_network_path;
use jiff::{tz::TimeZone, Timestamp};
use rusqlite::{params, Connection, Result};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::{atomic::AtomicBool, Arc, Mutex};

pub struct AppState {
    pub conn: Arc<Mutex<Connection>>,
    pub cache_dir: PathBuf,
    pub thumb_limiter: Arc<crate::media::ThumbnailSemaphore>,
    pub dedupe_cancel: Arc<AtomicBool>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderSummary {
    pub id: i64,
    pub path: String,
    pub name: String,
    pub total_items: i64,
    pub reviewed_items: i64,
    pub staged_trash_items: i64,
    pub total_bytes: i64,
    pub last_scanned_at: i64,
    pub is_network: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthBucket {
    pub month_key: String,
    pub label: String,
    pub total_items: i64,
    pub reviewed_items: i64,
    pub staged_trash_items: i64,
    pub total_bytes: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueBucket {
    pub key: String,
    pub label: String,
    pub total_items: i64,
    pub reviewed_items: i64,
    pub staged_trash_items: i64,
    pub total_bytes: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaItem {
    pub id: i64,
    pub folder_id: i64,
    pub path: String,
    pub file_name: String,
    pub ext: String,
    pub media_type: String,
    pub size_bytes: i64,
    pub captured_at: i64,
    pub month_key: String,
    pub status: String,
}

pub fn init_db(db_path: &PathBuf) -> Result<Connection> {
    let conn = Connection::open(db_path)?;
    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;

        CREATE TABLE IF NOT EXISTS folders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            path TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            last_scanned_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS media_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            folder_id INTEGER NOT NULL,
            path TEXT UNIQUE NOT NULL,
            file_name TEXT NOT NULL,
            ext TEXT NOT NULL,
            media_type TEXT NOT NULL,
            size_bytes INTEGER NOT NULL,
            captured_at INTEGER NOT NULL,
            month_key TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'unreviewed',
            FOREIGN KEY(folder_id) REFERENCES folders(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_media_month ON media_items(month_key, status);
        CREATE INDEX IF NOT EXISTS idx_media_folder ON media_items(folder_id, status);
        CREATE INDEX IF NOT EXISTS idx_media_size ON media_items(size_bytes DESC);

        CREATE TABLE IF NOT EXISTS file_hashes (
            item_id INTEGER PRIMARY KEY,
            size_bytes INTEGER NOT NULL,
            mtime INTEGER NOT NULL DEFAULT 0,
            sha256 TEXT,
            dhash INTEGER,
            FOREIGN KEY(item_id) REFERENCES media_items(id) ON DELETE CASCADE
        );
        ",
    )?;
    Ok(conn)
}

pub fn get_folders(conn: &Connection) -> Result<Vec<FolderSummary>> {
    let mut stmt = conn.prepare(
        "
        SELECT
            f.id,
            f.path,
            f.name,
            COALESCE(SUM(CASE WHEN m.status != 'trashed' THEN 1 ELSE 0 END), 0) AS total_items,
            COALESCE(SUM(CASE WHEN m.status IN ('kept', 'staged_trash') THEN 1 ELSE 0 END), 0) AS reviewed_items,
            COALESCE(SUM(CASE WHEN m.status = 'staged_trash' THEN 1 ELSE 0 END), 0) AS staged_trash_items,
            COALESCE(SUM(CASE WHEN m.status != 'trashed' THEN m.size_bytes ELSE 0 END), 0) AS total_bytes,
            f.last_scanned_at
        FROM folders f
        LEFT JOIN media_items m ON m.folder_id = f.id
        GROUP BY f.id
        ORDER BY f.last_scanned_at DESC
        ",
    )?;

    let rows = stmt.query_map([], |row| {
        let path: String = row.get(1)?;
        let is_network = is_network_path(Path::new(&path));
        Ok(FolderSummary {
            id: row.get(0)?,
            path,
            name: row.get(2)?,
            total_items: row.get(3)?,
            reviewed_items: row.get(4)?,
            staged_trash_items: row.get(5)?,
            total_bytes: row.get(6)?,
            last_scanned_at: row.get(7)?,
            is_network,
        })
    })?;

    rows.collect()
}

pub fn set_item_status(conn: &Connection, item_id: i64, status: &str) -> AppResult<()> {
    if !matches!(
        status,
        "unreviewed" | "kept" | "staged_trash" | "trashed"
    ) {
        return Err(AppError::InvalidInput(format!(
            "Invalid media status: {status}"
        )));
    }
    let updated = conn.execute(
        "UPDATE media_items SET status = ?1 WHERE id = ?2",
        params![status, item_id],
    )?;
    if updated == 0 {
        return Err(AppError::NotFound("Media item not found".into()));
    }
    Ok(())
}

pub fn stage_items_trash(conn: &mut Connection, item_ids: &[i64]) -> AppResult<usize> {
    if item_ids.is_empty() {
        return Ok(0);
    }
    let tx = conn.transaction()?;
    let mut staged = 0usize;
    {
        let mut stmt = tx.prepare(
            "UPDATE media_items SET status = 'staged_trash' WHERE id = ?1 AND status != 'trashed'",
        )?;
        for id in item_ids {
            staged += stmt.execute(params![id])?;
        }
    }
    tx.commit()?;
    Ok(staged)
}

pub fn remove_folder(conn: &Connection, folder_id: i64) -> Result<()> {
    conn.execute("DELETE FROM folders WHERE id = ?1", params![folder_id])?;
    Ok(())
}

pub fn timestamp_to_month_key(ts: i64) -> String {
    Timestamp::from_second(ts)
        .ok()
        .map(|t| t.to_zoned(TimeZone::system()).strftime("%Y-%m").to_string())
        .unwrap_or_else(|| "1970-01".to_string())
}
