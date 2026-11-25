use crate::db::timestamp_to_month_key;
use exif::{In, Reader, Tag};
use jiff::{civil::DateTime as CivilDateTime, tz::TimeZone, Timestamp};
use jwalk::WalkDir;
use rusqlite::{params, Connection};
use serde::Serialize;
use std::collections::HashSet;
use std::fs::File;
use std::io::BufReader;
use std::path::Path;
use std::time::UNIX_EPOCH;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub folder_id: i64,
    pub added: usize,
    pub updated: usize,
    pub removed: usize,
    pub total: usize,
}

fn classify_extension(ext: &str) -> Option<&'static str> {
    match ext {
        "jpg" | "jpeg" | "png" | "webp" | "gif" | "heic" | "heif" => Some("image"),
        "mp4" | "mov" => Some("video"),
        _ => None,
    }
}

fn extract_exif_timestamp(path: &Path) -> Option<i64> {
    let file = File::open(path).ok()?;
    let mut reader = BufReader::new(file);
    let exif = Reader::new().read_from_container(&mut reader).ok()?;
    let field = exif
        .get_field(Tag::DateTimeOriginal, In::PRIMARY)
        .or_else(|| exif.get_field(Tag::DateTime, In::PRIMARY))?;
    let raw = field.display_value().to_string();
    let raw_trimmed = raw.trim();
    if raw_trimmed.len() >= 19 {
        let date_part = raw_trimmed[0..10].replace(':', "-");
        let time_part = &raw_trimmed[11..19];
        let full = format!("{date_part} {time_part}");
        if let Ok(naive) = CivilDateTime::strptime("%Y-%m-%d %H:%M:%S", &full) {
            return naive
                .to_zoned(TimeZone::system())
                .ok()
                .map(|z| z.timestamp().as_second());
        }
    }
    None
}

pub struct ScannedEntry {
    pub path: String,
    pub file_name: String,
    pub ext: String,
    pub media_type: String,
    pub size_bytes: i64,
    pub captured_at: i64,
    pub month_key: String,
}

pub struct CollectedScan {
    pub folder_name: String,
    pub entries: Vec<ScannedEntry>,
    pub seen_paths: HashSet<String>,
}

fn is_network_path(path: &Path) -> bool {
    let raw = path.to_string_lossy();
    if raw.starts_with("\\\\") {
        return true;
    }
    if let Ok(canon) = std::fs::canonicalize(path) {
        let s = canon.to_string_lossy();
        return s.starts_with("\\\\?\\UNC\\") || s.starts_with("\\\\");
    }
    false
}

/// Walks the filesystem without holding any database lock.
pub fn collect_folder_entries(folder_path: &str) -> Result<CollectedScan, String> {
    let path_obj = Path::new(folder_path);
    if !path_obj.exists() || !path_obj.is_dir() {
        return Err(format!("Folder does not exist: {folder_path}"));
    }

    let now = Timestamp::now().as_second();
    let folder_name = path_obj
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(folder_path)
        .to_string();

    let skip_exif = is_network_path(path_obj);
    let mut entries = Vec::new();
    let mut seen_paths = HashSet::new();

    // Limit jwalk parallelism on network shares to avoid saturating SMB connections
    let walk = if skip_exif {
        WalkDir::new(path_obj)
            .skip_hidden(true)
            .parallelism(jwalk::Parallelism::RayonNewPool(2))
    } else {
        WalkDir::new(path_obj).skip_hidden(true)
    };

    for entry in walk {
        let Ok(entry) = entry else { continue };
        if !entry.file_type().is_file() {
            continue;
        }
        let p = entry.path();
        let Some(ext_raw) = p.extension().and_then(|e| e.to_str()) else {
            continue;
        };
        let ext = ext_raw.to_ascii_lowercase();
        let Some(media_type) = classify_extension(&ext) else {
            continue;
        };

        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let size_bytes = meta.len() as i64;
        let fallback_ts = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(now);

        let captured_at =
            if !skip_exif && matches!(ext.as_str(), "jpg" | "jpeg" | "heic" | "heif") {
                extract_exif_timestamp(&p).unwrap_or(fallback_ts)
            } else {
                fallback_ts
            };

        let month_key = timestamp_to_month_key(captured_at);
        let path_str = p.to_string_lossy().to_string();
        let file_name = p
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();

        seen_paths.insert(path_str.clone());
        entries.push(ScannedEntry {
            path: path_str,
            file_name,
            ext,
            media_type: media_type.to_string(),
            size_bytes,
            captured_at,
            month_key,
        });
    }

    Ok(CollectedScan {
        folder_name,
        entries,
        seen_paths,
    })
}

pub fn save_collected_scan(
    conn: &mut Connection,
    folder_path: &str,
    collected: CollectedScan,
) -> Result<ScanResult, String> {
    let now = Timestamp::now().as_second();
    conn.execute(
        "INSERT INTO folders (path, name, last_scanned_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(path) DO UPDATE SET name = excluded.name, last_scanned_at = excluded.last_scanned_at",
        params![folder_path, collected.folder_name, now],
    )
    .map_err(|e| e.to_string())?;

    let folder_id: i64 = conn
        .query_row(
            "SELECT id FROM folders WHERE path = ?1",
            params![folder_path],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;

    let CollectedScan {
        entries,
        seen_paths,
        ..
    } = collected;

    let existing_paths: Vec<(i64, String)> = {
        let mut stmt = conn
            .prepare("SELECT id, path FROM media_items WHERE folder_id = ?1 AND status != 'trashed'")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![folder_id], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(|e| e.to_string())?;
        rows.filter_map(|r| r.ok()).collect()
    };

    let existing_set: HashSet<String> = existing_paths.iter().map(|(_, p)| p.clone()).collect();

    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let mut added = 0usize;
    let mut updated = 0usize;
    let mut removed = 0usize;

    {
        let mut upsert_stmt = tx
            .prepare(
                "INSERT INTO media_items (folder_id, path, file_name, ext, media_type, size_bytes, captured_at, month_key, status)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'unreviewed')
                 ON CONFLICT(path) DO UPDATE SET
                    folder_id = excluded.folder_id,
                    size_bytes = excluded.size_bytes,
                    captured_at = excluded.captured_at,
                    month_key = excluded.month_key",
            )
            .map_err(|e| e.to_string())?;

        for item in &entries {
            if existing_set.contains(&item.path) {
                updated += 1;
            } else {
                added += 1;
            }
            upsert_stmt
                .execute(params![
                    folder_id,
                    item.path,
                    item.file_name,
                    item.ext,
                    item.media_type,
                    item.size_bytes,
                    item.captured_at,
                    item.month_key
                ])
                .map_err(|e| e.to_string())?;
        }
    }

    {
        let mut del_stmt = tx
            .prepare("DELETE FROM media_items WHERE id = ?1")
            .map_err(|e| e.to_string())?;
        for (id, path) in existing_paths {
            if !seen_paths.contains(&path) {
                del_stmt.execute(params![id]).map_err(|e| e.to_string())?;
                removed += 1;
            }
        }
    }

    tx.commit().map_err(|e| e.to_string())?;

    Ok(ScanResult {
        folder_id,
        added,
        updated,
        removed,
        total: entries.len(),
    })
}
