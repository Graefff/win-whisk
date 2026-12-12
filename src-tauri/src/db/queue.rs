use super::MediaItem;
use crate::error::{AppError, AppResult};
use rusqlite::{params, Connection, Result};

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

pub fn media_type_clause(media_filter: &str) -> AppResult<&'static str> {
    match media_filter {
        "all" | "" => Ok("1 = 1"),
        "image" => Ok("media_type = 'image'"),
        "video" => Ok("media_type = 'video'"),
        _ => Err(AppError::InvalidInput(format!(
            "Unsupported media filter: {media_filter}"
        ))),
    }
}

fn order_by_clause(sort_by: &str) -> AppResult<&'static str> {
    match sort_by {
        "newest" | "" => Ok("captured_at DESC, id DESC"),
        "oldest" => Ok("captured_at ASC, id ASC"),
        "largest" => Ok("size_bytes DESC, captured_at DESC"),
        "smallest" => Ok("size_bytes ASC, captured_at DESC"),
        "random" => Ok("RANDOM()"),
        _ => Err(AppError::InvalidInput(format!(
            "Unsupported sort order: {sort_by}"
        ))),
    }
}

pub fn get_queue(
    conn: &Connection,
    mode: &str,
    bucket_key: Option<&str>,
    folder_id: Option<i64>,
    sort_by: &str,
    media_filter: &str,
    include_reviewed: bool,
) -> AppResult<Vec<MediaItem>> {
    let status_filter = if include_reviewed {
        "status IN ('unreviewed', 'kept', 'staged_trash')"
    } else {
        "status = 'unreviewed'"
    };
    let type_clause = media_type_clause(media_filter)?;
    let order_by = order_by_clause(sort_by)?;

    match mode {
        "month" => {
            let key = bucket_key.unwrap_or_default();
            let sql = format!(
                "SELECT id, folder_id, path, file_name, ext, media_type, size_bytes, captured_at, month_key, status
                 FROM media_items
                 WHERE month_key = ?1 AND {status_filter} AND {type_clause}
                 ORDER BY {order_by}"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map(params![key], map_media_item)?;
            Ok(rows.collect::<Result<Vec<_>>>()?)
        }
        "week" => {
            let key = bucket_key.unwrap_or_default();
            let sql = format!(
                "SELECT id, folder_id, path, file_name, ext, media_type, size_bytes, captured_at, month_key, status
                 FROM media_items
                 WHERE STRFTIME('%Y-W%W', captured_at, 'unixepoch', 'localtime') = ?1 AND {status_filter} AND {type_clause}
                 ORDER BY {order_by}"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map(params![key], map_media_item)?;
            Ok(rows.collect::<Result<Vec<_>>>()?)
        }
        "day" => {
            let key = bucket_key.unwrap_or_default();
            let sql = format!(
                "SELECT id, folder_id, path, file_name, ext, media_type, size_bytes, captured_at, month_key, status
                 FROM media_items
                 WHERE DATE(captured_at, 'unixepoch', 'localtime') = ?1 AND {status_filter} AND {type_clause}
                 ORDER BY {order_by}"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map(params![key], map_media_item)?;
            Ok(rows.collect::<Result<Vec<_>>>()?)
        }
        "year" => {
            let key = bucket_key.unwrap_or_default();
            let sql = format!(
                "SELECT id, folder_id, path, file_name, ext, media_type, size_bytes, captured_at, month_key, status
                 FROM media_items
                 WHERE SUBSTR(month_key, 1, 4) = ?1 AND {status_filter} AND {type_clause}
                 ORDER BY {order_by}"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map(params![key], map_media_item)?;
            Ok(rows.collect::<Result<Vec<_>>>()?)
        }
        "folder" => {
            let fid = folder_id
                .or_else(|| bucket_key.and_then(|k| k.parse::<i64>().ok()))
                .unwrap_or_default();
            let sql = format!(
                "SELECT id, folder_id, path, file_name, ext, media_type, size_bytes, captured_at, month_key, status
                 FROM media_items
                 WHERE folder_id = ?1 AND {status_filter} AND {type_clause}
                 ORDER BY {order_by}"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map(params![fid], map_media_item)?;
            Ok(rows.collect::<Result<Vec<_>>>()?)
        }
        "type" => {
            let key = bucket_key.unwrap_or_default();
            let sql = format!(
                "SELECT id, folder_id, path, file_name, ext, media_type, size_bytes, captured_at, month_key, status
                 FROM media_items
                 WHERE LOWER(ext) = LOWER(?1) AND {status_filter} AND {type_clause}
                 ORDER BY {order_by}"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map(params![key], map_media_item)?;
            Ok(rows.collect::<Result<Vec<_>>>()?)
        }
        "all" => {
            let sql = format!(
                "SELECT id, folder_id, path, file_name, ext, media_type, size_bytes, captured_at, month_key, status
                 FROM media_items
                 WHERE {status_filter} AND {type_clause}
                 ORDER BY {order_by}"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map([], map_media_item)?;
            Ok(rows.collect::<Result<Vec<_>>>()?)
        }
        "largest" => {
            let sql = format!(
                "SELECT id, folder_id, path, file_name, ext, media_type, size_bytes, captured_at, month_key, status
                 FROM media_items
                 WHERE {status_filter} AND {type_clause}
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

#[cfg(test)]
mod tests {
    use super::super::{get_month_buckets, get_queue_buckets, set_item_status};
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

        let largest = get_queue(&conn, "largest", None, None, "largest", "all", false).unwrap();
        assert_eq!(largest.len(), 2);
        assert_eq!(largest[0].file_name, "b.mp4");

        let oldest = get_queue(&conn, "all", None, None, "oldest", "all", false).unwrap();
        assert_eq!(oldest[0].file_name, "a.jpg");

        let images_only = get_queue(&conn, "all", None, None, "newest", "image", false).unwrap();
        assert_eq!(images_only.len(), 1);
        assert_eq!(images_only[0].file_name, "a.jpg");

        let year_buckets = get_queue_buckets(&conn, "year", "newest", "all").unwrap();
        assert_eq!(year_buckets.len(), 1);
        assert_eq!(year_buckets[0].key, "2023");

        let type_buckets = get_queue_buckets(&conn, "type", "smallest", "all").unwrap();
        assert_eq!(type_buckets.len(), 2);
        assert_eq!(type_buckets[0].key, "jpg");
        assert_eq!(type_buckets[0].label, ".JPG");
        assert_eq!(type_buckets[1].key, "mp4");
        assert_eq!(type_buckets[1].label, ".MP4");

        let folder_buckets = get_queue_buckets(&conn, "folder", "largest", "all").unwrap();
        assert_eq!(folder_buckets.len(), 1);
        assert_eq!(folder_buckets[0].label, "Pics");

        let week_buckets = get_queue_buckets(&conn, "week", "newest", "all").unwrap();
        assert_eq!(week_buckets.len(), 1);
        let week_items = get_queue(
            &conn,
            "week",
            Some(&week_buckets[0].key),
            None,
            "newest",
            "all",
            false,
        )
        .unwrap();
        assert_eq!(week_items.len(), 2);

        let day_buckets = get_queue_buckets(&conn, "day", "newest", "all").unwrap();
        assert_eq!(day_buckets.len(), 1);
        let day_items = get_queue(
            &conn,
            "day",
            Some(&day_buckets[0].key),
            None,
            "oldest",
            "all",
            false,
        )
        .unwrap();
        assert_eq!(day_items.len(), 2);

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
