use crate::error::{AppError, AppResult};
use crate::path_guard::is_network_path;
use jiff::{civil, tz::TimeZone, Timestamp};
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

// Helper alias avoided: keep MediaItem clean with String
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

pub fn format_month_label(month_key: &str) -> String {
    let parts: Vec<&str> = month_key.split('-').collect();
    if parts.len() == 2 {
        if let (Ok(year), Ok(month)) = (parts[0].parse::<i16>(), parts[1].parse::<i8>()) {
            if let Ok(d) = civil::Date::new(year, month, 1) {
                return d.strftime("%B %Y").to_string();
            }
        }
    }
    month_key.to_string()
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

pub fn get_month_buckets(conn: &Connection) -> Result<Vec<MonthBucket>> {
    let mut stmt = conn.prepare(
        "
        SELECT
            month_key,
            COUNT(*) AS total_items,
            SUM(CASE WHEN status IN ('kept', 'staged_trash') THEN 1 ELSE 0 END) AS reviewed_items,
            SUM(CASE WHEN status = 'staged_trash' THEN 1 ELSE 0 END) AS staged_trash_items,
            SUM(size_bytes) AS total_bytes
        FROM media_items
        WHERE status != 'trashed'
        GROUP BY month_key
        ORDER BY month_key DESC
        ",
    )?;

    let rows = stmt.query_map([], |row| {
        let month_key: String = row.get(0)?;
        Ok(MonthBucket {
            label: format_month_label(&month_key),
            month_key,
            total_items: row.get(1)?,
            reviewed_items: row.get(2)?,
            staged_trash_items: row.get(3)?,
            total_bytes: row.get(4)?,
        })
    })?;

    rows.collect()
}

pub fn map_media_item(row: &rusqlite::Row<'_>) -> Result<MediaItem> {
    Ok(MediaItem {
        id: row.get(0)?,
        folder_id: row.get(1)?,
        path: row.get(2)?,
        file_name: row.get(3)?,
        ext: row.get(4)?,
        media_type: row.get(5)?,
        size_bytes: row.get(6)?,
        captured_at: row.get(7)?,
        month_key: row.get(8)?,
        status: row.get(9)?,
    })
}

pub fn get_queue(
    conn: &Connection,
    mode: &str,
    month_key: Option<&str>,
    folder_id: Option<i64>,
    include_reviewed: bool,
) -> AppResult<Vec<MediaItem>> {
    let status_filter = if include_reviewed {
        "status IN ('unreviewed', 'kept', 'staged_trash')"
    } else {
        "status = 'unreviewed'"
    };

    match mode {
        "month" => {
            let key = month_key.unwrap_or_default();
            let sql = format!(
                "SELECT id, folder_id, path, file_name, ext, media_type, size_bytes, captured_at, month_key, status
                 FROM media_items
                 WHERE month_key = ?1 AND {status_filter}
                 ORDER BY captured_at DESC, id DESC"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map(params![key], map_media_item)?;
            Ok(rows.collect::<Result<Vec<_>>>()?)
        }
        "folder" => {
            let fid = folder_id.unwrap_or_default();
            let sql = format!(
                "SELECT id, folder_id, path, file_name, ext, media_type, size_bytes, captured_at, month_key, status
                 FROM media_items
                 WHERE folder_id = ?1 AND {status_filter}
                 ORDER BY captured_at DESC, id DESC"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map(params![fid], map_media_item)?;
            Ok(rows.collect::<Result<Vec<_>>>()?)
        }
        "largest" => {
            let sql = format!(
                "SELECT id, folder_id, path, file_name, ext, media_type, size_bytes, captured_at, month_key, status
                 FROM media_items
                 WHERE {status_filter}
                 ORDER BY size_bytes DESC, captured_at DESC
                 LIMIT 500"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map([], map_media_item)?;
            Ok(rows.collect::<Result<Vec<_>>>()?)
        }
        _ => Err(AppError::InvalidInput(format!(
            "Unsupported queue mode: {mode}"
        ))),
    }
}

pub fn get_staged_trash(conn: &Connection) -> Result<Vec<MediaItem>> {
    let mut stmt = conn.prepare(
        "SELECT id, folder_id, path, file_name, ext, media_type, size_bytes, captured_at, month_key, status
         FROM media_items
         WHERE status = 'staged_trash'
         ORDER BY size_bytes DESC, id DESC",
    )?;
    let rows = stmt.query_map([], map_media_item)?;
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_db_buckets_and_queue_flow() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "
            PRAGMA foreign_keys = ON;
            CREATE TABLE folders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                path TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                last_scanned_at INTEGER NOT NULL
            );
            CREATE TABLE media_items (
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
            ",
        )
        .unwrap();

        conn.execute(
            "INSERT INTO folders (path, name, last_scanned_at) VALUES ('C:\\\\Pics', 'Pics', 1000)",
            [],
        )
        .unwrap();
        let fid = conn.last_insert_rowid();

        conn.execute(
            "INSERT INTO media_items (folder_id, path, file_name, ext, media_type, size_bytes, captured_at, month_key, status)
             VALUES (?1, 'C:\\\\Pics\\\\a.jpg', 'a.jpg', 'jpg', 'image', 500, 1700000000, '2023-11', 'unreviewed'),
                    (?1, 'C:\\\\Pics\\\\b.mp4', 'b.mp4', 'mp4', 'video', 5000, 1700000100, '2023-11', 'unreviewed')",
            params![fid],
        )
        .unwrap();

        let largest = get_queue(&conn, "largest", None, None, false).unwrap();
        assert_eq!(largest.len(), 2);
        assert_eq!(largest[0].file_name, "b.mp4");

        set_item_status(&conn, largest[0].id, "staged_trash").unwrap();
        let staged = get_staged_trash(&conn).unwrap();
        assert_eq!(staged.len(), 1);
        assert_eq!(staged[0].file_name, "b.mp4");

        let months = get_month_buckets(&conn).unwrap();
        assert_eq!(months.len(), 1);
        assert_eq!(months[0].total_items, 2);
        assert_eq!(months[0].reviewed_items, 1);
        assert_eq!(months[0].staged_trash_items, 1);
    }
}
