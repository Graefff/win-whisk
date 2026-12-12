use super::{media_type_clause, MonthBucket, QueueBucket};
use crate::error::{AppError, AppResult};
use jiff::civil;
use rusqlite::{Connection, Result};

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

pub fn format_day_label(day_key: &str) -> String {
    let parts: Vec<&str> = day_key.split('-').collect();
    if parts.len() == 3 {
        if let (Ok(y), Ok(m), Ok(d)) = (
            parts[0].parse::<i16>(),
            parts[1].parse::<i8>(),
            parts[2].parse::<i8>(),
        ) {
            if let Ok(date) = civil::Date::new(y, m, d) {
                return date.strftime("%b %d, %Y").to_string();
            }
        }
    }
    day_key.to_string()
}

pub fn format_week_label(week_key: &str) -> String {
    if let Some((year, week)) = week_key.split_once("-W") {
        return format!("Week {week}, {year}");
    }
    week_key.to_string()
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

fn bucket_order_by_clause(group_by: &str, sort_by: &str) -> AppResult<&'static str> {
    match sort_by {
        "newest" | "" => match group_by {
            "month" => Ok("month_key DESC"),
            "week" => Ok("week_key DESC"),
            "day" => Ok("day_key DESC"),
            "year" => Ok("year_key DESC"),
            "folder" => Ok("MAX(m.captured_at) DESC, f.name ASC"),
            "type" => Ok("MAX(captured_at) DESC"),
            _ => Ok("total_bytes DESC"),
        },
        "oldest" => match group_by {
            "month" => Ok("month_key ASC"),
            "week" => Ok("week_key ASC"),
            "day" => Ok("day_key ASC"),
            "year" => Ok("year_key ASC"),
            "folder" => Ok("MIN(m.captured_at) ASC, f.name ASC"),
            "type" => Ok("MIN(captured_at) ASC"),
            _ => Ok("total_bytes ASC"),
        },
        "largest" => Ok("total_bytes DESC"),
        "smallest" => Ok("total_bytes ASC"),
        "random" => Ok("RANDOM()"),
        _ => Err(AppError::InvalidInput(format!(
            "Unsupported sort order: {sort_by}"
        ))),
    }
}

pub fn get_queue_buckets(
    conn: &Connection,
    group_by: &str,
    sort_by: &str,
    media_filter: &str,
) -> AppResult<Vec<QueueBucket>> {
    let type_clause = media_type_clause(media_filter)?;
    let order_by = bucket_order_by_clause(group_by, sort_by)?;
    match group_by {
        "month" => {
            let sql = format!(
                "SELECT month_key,
                        COUNT(*) AS total_items,
                        SUM(CASE WHEN status IN ('kept', 'staged_trash') THEN 1 ELSE 0 END) AS reviewed_items,
                        SUM(CASE WHEN status = 'staged_trash' THEN 1 ELSE 0 END) AS staged_trash_items,
                        SUM(size_bytes) AS total_bytes
                 FROM media_items
                 WHERE status != 'trashed' AND {type_clause}
                 GROUP BY month_key
                 ORDER BY {order_by}"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map([], |row| {
                let key: String = row.get(0)?;
                Ok(QueueBucket {
                    label: format_month_label(&key),
                    key,
                    total_items: row.get(1)?,
                    reviewed_items: row.get(2)?,
                    staged_trash_items: row.get(3)?,
                    total_bytes: row.get(4)?,
                })
            })?;
            Ok(rows.collect::<Result<Vec<_>>>()?)
        }
        "week" => {
            let sql = format!(
                "SELECT STRFTIME('%Y-W%W', captured_at, 'unixepoch', 'localtime') AS week_key,
                        COUNT(*) AS total_items,
                        SUM(CASE WHEN status IN ('kept', 'staged_trash') THEN 1 ELSE 0 END) AS reviewed_items,
                        SUM(CASE WHEN status = 'staged_trash' THEN 1 ELSE 0 END) AS staged_trash_items,
                        SUM(size_bytes) AS total_bytes
                 FROM media_items
                 WHERE status != 'trashed' AND {type_clause}
                 GROUP BY week_key
                 ORDER BY {order_by}"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map([], |row| {
                let key: String = row.get(0)?;
                Ok(QueueBucket {
                    label: format_week_label(&key),
                    key,
                    total_items: row.get(1)?,
                    reviewed_items: row.get(2)?,
                    staged_trash_items: row.get(3)?,
                    total_bytes: row.get(4)?,
                })
            })?;
            Ok(rows.collect::<Result<Vec<_>>>()?)
        }
        "day" => {
            let sql = format!(
                "SELECT DATE(captured_at, 'unixepoch', 'localtime') AS day_key,
                        COUNT(*) AS total_items,
                        SUM(CASE WHEN status IN ('kept', 'staged_trash') THEN 1 ELSE 0 END) AS reviewed_items,
                        SUM(CASE WHEN status = 'staged_trash' THEN 1 ELSE 0 END) AS staged_trash_items,
                        SUM(size_bytes) AS total_bytes
                 FROM media_items
                 WHERE status != 'trashed' AND {type_clause}
                 GROUP BY day_key
                 ORDER BY {order_by}"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map([], |row| {
                let key: String = row.get(0)?;
                Ok(QueueBucket {
                    label: format_day_label(&key),
                    key,
                    total_items: row.get(1)?,
                    reviewed_items: row.get(2)?,
                    staged_trash_items: row.get(3)?,
                    total_bytes: row.get(4)?,
                })
            })?;
            Ok(rows.collect::<Result<Vec<_>>>()?)
        }
        "year" => {
            let sql = format!(
                "SELECT SUBSTR(month_key, 1, 4) AS year_key,
                        COUNT(*) AS total_items,
                        SUM(CASE WHEN status IN ('kept', 'staged_trash') THEN 1 ELSE 0 END) AS reviewed_items,
                        SUM(CASE WHEN status = 'staged_trash' THEN 1 ELSE 0 END) AS staged_trash_items,
                        SUM(size_bytes) AS total_bytes
                 FROM media_items
                 WHERE status != 'trashed' AND {type_clause}
                 GROUP BY year_key
                 ORDER BY {order_by}"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map([], |row| {
                let key: String = row.get(0)?;
                Ok(QueueBucket {
                    label: key.clone(),
                    key,
                    total_items: row.get(1)?,
                    reviewed_items: row.get(2)?,
                    staged_trash_items: row.get(3)?,
                    total_bytes: row.get(4)?,
                })
            })?;
            Ok(rows.collect::<Result<Vec<_>>>()?)
        }
        "folder" => {
            let type_clause_m = match media_filter {
                "image" => "m.media_type = 'image'",
                "video" => "m.media_type = 'video'",
                _ => "1 = 1",
            };
            let sql = format!(
                "SELECT f.id, f.name,
                        COUNT(m.id) AS total_items,
                        COALESCE(SUM(CASE WHEN m.status IN ('kept', 'staged_trash') THEN 1 ELSE 0 END), 0) AS reviewed_items,
                        COALESCE(SUM(CASE WHEN m.status = 'staged_trash' THEN 1 ELSE 0 END), 0) AS staged_trash_items,
                        COALESCE(SUM(m.size_bytes), 0) AS total_bytes
                 FROM folders f
                 INNER JOIN media_items m ON m.folder_id = f.id
                 WHERE m.status != 'trashed' AND {type_clause_m}
                 GROUP BY f.id
                 ORDER BY {order_by}"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map([], |row| {
                let id: i64 = row.get(0)?;
                Ok(QueueBucket {
                    key: id.to_string(),
                    label: row.get(1)?,
                    total_items: row.get(2)?,
                    reviewed_items: row.get(3)?,
                    staged_trash_items: row.get(4)?,
                    total_bytes: row.get(5)?,
                })
            })?;
            Ok(rows.collect::<Result<Vec<_>>>()?)
        }
        "type" => {
            let sql = format!(
                "SELECT LOWER(ext) AS ext_key,
                        COUNT(*) AS total_items,
                        SUM(CASE WHEN status IN ('kept', 'staged_trash') THEN 1 ELSE 0 END) AS reviewed_items,
                        SUM(CASE WHEN status = 'staged_trash' THEN 1 ELSE 0 END) AS staged_trash_items,
                        SUM(size_bytes) AS total_bytes
                 FROM media_items
                 WHERE status != 'trashed' AND {type_clause}
                 GROUP BY ext_key
                 ORDER BY {order_by}"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map([], |row| {
                let key: String = row.get(0)?;
                let label = if key.is_empty() {
                    "Unknown".to_string()
                } else {
                    format!(".{}", key.to_ascii_uppercase())
                };
                Ok(QueueBucket {
                    key,
                    label,
                    total_items: row.get(1)?,
                    reviewed_items: row.get(2)?,
                    staged_trash_items: row.get(3)?,
                    total_bytes: row.get(4)?,
                })
            })?;
            Ok(rows.collect::<Result<Vec<_>>>()?)
        }
        _ => Err(AppError::InvalidInput(format!(
            "Unsupported group_by mode: {group_by}"
        ))),
    }
}
