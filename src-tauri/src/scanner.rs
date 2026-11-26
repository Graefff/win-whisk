use crate::db::timestamp_to_month_key;
use crate::error::AppResult;
use crate::path_guard::{is_network_path, is_supported_media_ext, validate_user_directory};
use exif::{In, Reader, Tag};
use jiff::{civil::DateTime as CivilDateTime, tz::TimeZone, Timestamp};
use jwalk::WalkDir;
use rusqlite::{params, Connection};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub folder_path: String,
    pub files_found: usize,
}

fn classify_extension(ext: &str) -> Option<&'static str> {
    if !is_supported_media_ext(ext) {
        return None;
    }
    match ext {
        "mp4" | "mov" => Some("video"),
        _ => Some("image"),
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

/// Loads `(path -> (size_bytes, captured_at))` for an already-indexed folder so
/// re-scans can skip opening unchanged files to re-parse EXIF headers.
pub fn load_known_folder_files(
    conn: &Connection,
    folder_path: &str,
) -> AppResult<HashMap<String, (i64, i64)>> {
    let mut stmt = conn.prepare(
        "SELECT m.path, m.size_bytes, m.captured_at
         FROM media_items m
         INNER JOIN folders f ON f.id = m.folder_id
         WHERE f.path = ?1 AND m.status != 'trashed'",
    )?;
    let rows = stmt.query_map(params![folder_path], |row| {
        Ok((
            row.get::<_, String>(0)?,
            (row.get::<_, i64>(1)?, row.get::<_, i64>(2)?),
        ))
    })?;
    Ok(rows.collect::<rusqlite::Result<HashMap<_, _>>>()?)
}

/// Walks the filesystem without holding any database lock, emitting periodic progress.
/// Files present in `known_files` with matching `size_bytes` reuse their stored `captured_at`
/// without re-reading EXIF headers.
pub fn collect_folder_entries_with_known<F>(
    folder_path: &str,
    known_files: &HashMap<String, (i64, i64)>,
    on_progress: F,
) -> AppResult<CollectedScan>
where
    F: Fn(ScanProgress),
{
    let path_obj = validate_user_directory(folder_path)?;

    let now = Timestamp::now().as_second();
    let folder_name = path_obj
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(folder_path)
        .to_string();

    let skip_exif = is_network_path(&path_obj);
    let mut entries = Vec::new();
    let mut seen_paths = HashSet::new();

    // Limit jwalk parallelism on network shares to avoid saturating SMB connections
    let walk = if skip_exif {
        WalkDir::new(&path_obj)
            .skip_hidden(true)
            .parallelism(jwalk::Parallelism::RayonNewPool(2))
    } else {
        WalkDir::new(&path_obj).skip_hidden(true)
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
        let path_str = p.to_string_lossy().to_string();

        let captured_at = if let Some(&(known_size, known_captured_at)) = known_files.get(&path_str)
        {
            if known_size == size_bytes {
                known_captured_at
            } else {
                let fallback_ts = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_secs() as i64)
                    .unwrap_or(now);
                if !skip_exif && matches!(ext.as_str(), "jpg" | "jpeg" | "heic" | "heif") {
                    extract_exif_timestamp(&p).unwrap_or(fallback_ts)
                } else {
                    fallback_ts
                }
            }
        } else {
            let fallback_ts = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64)
                .unwrap_or(now);
            if !skip_exif && matches!(ext.as_str(), "jpg" | "jpeg" | "heic" | "heif") {
                extract_exif_timestamp(&p).unwrap_or(fallback_ts)
            } else {
                fallback_ts
            }
        };

        let month_key = timestamp_to_month_key(captured_at);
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

        if entries.len().is_multiple_of(100) {
            on_progress(ScanProgress {
                folder_path: folder_path.to_string(),
                files_found: entries.len(),
            });
        }
    }

    on_progress(ScanProgress {
        folder_path: folder_path.to_string(),
        files_found: entries.len(),
    });

    Ok(CollectedScan {
        folder_name,
        entries,
        seen_paths,
    })
}

#[cfg(test)]
pub fn collect_folder_entries(folder_path: &str) -> AppResult<CollectedScan> {
    collect_folder_entries_with_known(folder_path, &HashMap::new(), |_| {})
}

pub fn save_collected_scan(
    conn: &mut Connection,
    folder_path: &str,
    collected: CollectedScan,
) -> AppResult<ScanResult> {
    let now = Timestamp::now().as_second();
    conn.execute(
        "INSERT INTO folders (path, name, last_scanned_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(path) DO UPDATE SET name = excluded.name, last_scanned_at = excluded.last_scanned_at",
        params![folder_path, collected.folder_name, now],
    )?;

    let folder_id: i64 = conn.query_row(
        "SELECT id FROM folders WHERE path = ?1",
        params![folder_path],
        |row| row.get(0),
    )?;

    let CollectedScan {
        entries,
        seen_paths,
        ..
    } = collected;

    let existing_map: HashMap<String, (i64, i64, i64)> = {
        let mut stmt = conn.prepare(
            "SELECT id, path, size_bytes, captured_at FROM media_items WHERE folder_id = ?1 AND status != 'trashed'",
        )?;
        let rows = stmt.query_map(params![folder_id], |row| {
            Ok((
                row.get::<_, String>(1)?,
                (row.get::<_, i64>(0)?, row.get::<_, i64>(2)?, row.get::<_, i64>(3)?),
            ))
        })?;
        rows.collect::<rusqlite::Result<HashMap<_, _>>>()?
    };

    let tx = conn.transaction()?;
    let mut added = 0usize;
    let mut updated = 0usize;
    let mut removed = 0usize;

    {
        let mut upsert_stmt = tx.prepare(
            "INSERT INTO media_items (folder_id, path, file_name, ext, media_type, size_bytes, captured_at, month_key, status)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'unreviewed')
             ON CONFLICT(path) DO UPDATE SET
                folder_id = excluded.folder_id,
                size_bytes = excluded.size_bytes,
                captured_at = excluded.captured_at,
                month_key = excluded.month_key",
        )?;

        for item in &entries {
            if let Some(&(_, prev_size, prev_ts)) = existing_map.get(&item.path) {
                if prev_size == item.size_bytes && prev_ts == item.captured_at {
                    continue;
                }
                updated += 1;
            } else {
                added += 1;
            }
            upsert_stmt.execute(params![
                folder_id,
                item.path,
                item.file_name,
                item.ext,
                item.media_type,
                item.size_bytes,
                item.captured_at,
                item.month_key
            ])?;
        }
    }

    {
        let mut del_stmt = tx.prepare("DELETE FROM media_items WHERE id = ?1")?;
        for (path, (id, _, _)) in existing_map {
            if !seen_paths.contains(&path) {
                del_stmt.execute(params![id])?;
                removed += 1;
            }
        }
    }

    tx.commit()?;

    Ok(ScanResult {
        folder_id,
        added,
        updated,
        removed,
        total: entries.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_rescan_preserves_reviewed_status_and_adds_new_files() {
        let dir = std::env::temp_dir().join(format!("wd_scan_test_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f1 = dir.join("one.jpg");
        std::fs::write(&f1, b"img1").unwrap();

        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "
            CREATE TABLE folders (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT UNIQUE, name TEXT, last_scanned_at INTEGER);
            CREATE TABLE media_items (id INTEGER PRIMARY KEY AUTOINCREMENT, folder_id INTEGER, path TEXT UNIQUE, file_name TEXT, ext TEXT, media_type TEXT, size_bytes INTEGER, captured_at INTEGER, month_key TEXT, status TEXT DEFAULT 'unreviewed');
            ",
        ).unwrap();

        let dir_str = dir.to_string_lossy().to_string();
        let c1 = collect_folder_entries(&dir_str).unwrap();
        let r1 = save_collected_scan(&mut conn, &dir_str, c1).unwrap();
        assert_eq!(r1.added, 1);

        conn.execute("UPDATE media_items SET status = 'kept'", []).unwrap();

        let f2 = dir.join("two.mp4");
        std::fs::write(&f2, b"vid2").unwrap();
        let c2 = collect_folder_entries(&dir_str).unwrap();
        let r2 = save_collected_scan(&mut conn, &dir_str, c2).unwrap();
        assert_eq!(r2.added, 1);
        assert_eq!(r2.updated, 0);

        let kept_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM media_items WHERE status = 'kept'", [], |r| r.get(0))
            .unwrap();
        let unrev_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM media_items WHERE status = 'unreviewed'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(kept_count, 1);
        assert_eq!(unrev_count, 1);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_known_files_reuses_captured_at_when_size_matches() {
        let dir = std::env::temp_dir().join(format!("wd_known_test_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f1 = dir.join("photo.jpg");
        std::fs::write(&f1, b"img1").unwrap();

        let mut known = HashMap::new();
        known.insert(f1.to_string_lossy().to_string(), (4_i64, 1_700_000_000_i64));

        let collected =
            collect_folder_entries_with_known(&dir.to_string_lossy(), &known, |_| {}).unwrap();
        assert_eq!(collected.entries.len(), 1);
        assert_eq!(collected.entries[0].captured_at, 1_700_000_000);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
