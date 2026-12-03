use crate::db::{map_media_item, MediaItem};
use crate::error::{AppError, AppResult};
use crate::media::apply_exif_orientation;
use image::imageops::FilterType;
use rusqlite::{params, Connection};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

const PARTIAL_CHUNK_BYTES: usize = 32 * 1024;
const FULL_CHUNK_BYTES: usize = 64 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DedupeProgress {
    pub checked: usize,
    pub total: usize,
    pub groups_found: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    pub hash: String,
    pub size_bytes: i64,
    pub reclaimable_bytes: i64,
    pub items: Vec<MediaItem>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateScanResult {
    pub groups: Vec<DuplicateGroup>,
    pub total_duplicate_files: usize,
    pub total_reclaimable_bytes: i64,
    pub candidates_hashed: usize,
}

struct CachedCandidate {
    item: MediaItem,
    cached_size: Option<i64>,
    cached_mtime: Option<i64>,
    cached_sha256: Option<String>,
    cached_dhash: Option<i64>,
}

fn file_mtime_secs(path: &Path) -> Option<i64> {
    fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
}

/// Fast 64 KB head+tail fingerprint to reject coincidental same-size collisions
/// before streaming entire files (especially important for large videos over NAS/SMB).
fn quick_fingerprint(path: &Path, size_bytes: u64) -> Option<String> {
    let mut file = File::open(path).ok()?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; PARTIAL_CHUNK_BYTES];

    if size_bytes <= (PARTIAL_CHUNK_BYTES * 2) as u64 {
        loop {
            let n = file.read(&mut buf).ok()?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
        }
    } else {
        file.read_exact(&mut buf).ok()?;
        hasher.update(&buf);

        file.seek(SeekFrom::End(-(PARTIAL_CHUNK_BYTES as i64))).ok()?;
        file.read_exact(&mut buf).ok()?;
        hasher.update(&buf);
    }

    Some(hex::encode(hasher.finalize()))
}

fn full_sha256(path: &Path) -> Option<String> {
    let mut file = File::open(path).ok()?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; FULL_CHUNK_BYTES];
    loop {
        let n = file.read(&mut buf).ok()?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Some(hex::encode(hasher.finalize()))
}

fn compute_dhash(path: &Path) -> Option<i64> {
    let img = image::open(path).ok()?;
    let oriented = apply_exif_orientation(img, path);
    let gray = oriented
        .resize_exact(9, 8, FilterType::Triangle)
        .to_luma8();
    let raw = gray.as_raw();
    let mut hash = 0u64;
    let mut bit = 0u32;
    for row in 0..8usize {
        let base = row * 9;
        for col in 0..8usize {
            if raw[base + col] > raw[base + col + 1] {
                hash |= 1u64 << bit;
            }
            bit += 1;
        }
    }
    Some(hash as i64)
}

fn load_size_candidates(conn: &Connection) -> AppResult<Vec<CachedCandidate>> {
    let mut stmt = conn.prepare(
        "
        SELECT m.id, m.folder_id, m.path, m.file_name, m.ext, m.media_type, m.size_bytes, m.captured_at, m.month_key, m.status,
               h.size_bytes, h.mtime, h.sha256, h.dhash
        FROM media_items m
        LEFT JOIN file_hashes h ON h.item_id = m.id
        WHERE m.status != 'trashed'
          AND m.size_bytes > 0
          AND m.size_bytes IN (
              SELECT size_bytes
              FROM media_items
              WHERE status != 'trashed' AND size_bytes > 0
              GROUP BY size_bytes
              HAVING COUNT(*) > 1
          )
        ORDER BY m.size_bytes DESC, m.captured_at ASC, m.id ASC
        ",
    )?;
    let rows = stmt.query_map([], |row| {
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

fn load_image_candidates(conn: &Connection) -> AppResult<Vec<CachedCandidate>> {
    let mut stmt = conn.prepare(
        "
        SELECT m.id, m.folder_id, m.path, m.file_name, m.ext, m.media_type, m.size_bytes, m.captured_at, m.month_key, m.status,
               h.size_bytes, h.mtime, h.sha256, h.dhash
        FROM media_items m
        LEFT JOIN file_hashes h ON h.item_id = m.id
        WHERE m.status != 'trashed'
          AND m.media_type = 'image'
          AND LOWER(m.ext) IN ('jpg', 'jpeg', 'png', 'webp', 'gif')
        ORDER BY m.size_bytes DESC, m.id ASC
        ",
    )?;
    let rows = stmt.query_map([], |row| {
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

fn upsert_sha256_cache(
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

fn upsert_dhash_cache(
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

fn sort_exact_group_items(items: &mut [MediaItem]) {
    items.sort_by(|a, b| {
        let a_kept = a.status == "kept";
        let b_kept = b.status == "kept";
        b_kept
            .cmp(&a_kept)
            .then_with(|| a.captured_at.cmp(&b.captured_at))
            .then_with(|| a.path.len().cmp(&b.path.len()))
            .then_with(|| a.id.cmp(&b.id))
    });
}

fn sort_similar_group_items(items: &mut [MediaItem]) {
    items.sort_by(|a, b| {
        b.size_bytes
            .cmp(&a.size_bytes)
            .then_with(|| (b.status == "kept").cmp(&(a.status == "kept")))
            .then_with(|| a.captured_at.cmp(&b.captured_at))
            .then_with(|| a.path.len().cmp(&b.path.len()))
            .then_with(|| a.id.cmp(&b.id))
    });
}

pub fn find_duplicates_with_progress<F>(
    conn_arc: &Arc<Mutex<Connection>>,
    cancel_flag: &AtomicBool,
    on_progress: F,
) -> AppResult<DuplicateScanResult>
where
    F: Fn(DedupeProgress),
{
    let candidates = {
        let conn = conn_arc
            .lock()
            .map_err(|_| AppError::OperationFailed("Database lock unavailable".into()))?;
        load_size_candidates(&conn)?
    };

    let total = candidates.len();
    if total == 0 {
        return Ok(DuplicateScanResult {
            groups: Vec::new(),
            total_duplicate_files: 0,
            total_reclaimable_bytes: 0,
            candidates_hashed: 0,
        });
    }

    let mut full_buckets: HashMap<(i64, String), Vec<MediaItem>> = HashMap::new();
    let mut uncached_by_fp: HashMap<(i64, String), Vec<(MediaItem, i64)>> = HashMap::new();

    for (idx, cand) in candidates.into_iter().enumerate() {
        if cancel_flag.load(Ordering::Relaxed) {
            return Err(AppError::OperationFailed("Scan cancelled".into()));
        }
        let path = Path::new(&cand.item.path);
        if let Some(mtime) = file_mtime_secs(path) {
            if let Some(sha) = cand.cached_sha256.filter(|_| {
                cand.cached_size == Some(cand.item.size_bytes) && cand.cached_mtime == Some(mtime)
            }) {
                full_buckets
                    .entry((cand.item.size_bytes, sha))
                    .or_default()
                    .push(cand.item);
            } else if let Some(fp) = quick_fingerprint(path, cand.item.size_bytes.max(0) as u64) {
                uncached_by_fp
                    .entry((cand.item.size_bytes, fp))
                    .or_default()
                    .push((cand.item, mtime));
            }
        }
        if idx % 20 == 0 || idx + 1 == total {
            on_progress(DedupeProgress {
                checked: idx + 1,
                total,
                groups_found: 0,
            });
        }
    }

    // If a cached item shares its size with uncached items, we can't skip hashing uncached buckets
    // that have only 1 uncached item unless no cached item had the same size; to be 100% exact,
    // hash any uncached item whose size appears in uncached_by_fp >= 2 OR alongside cached items of same size.
    let cached_sizes: HashMap<i64, usize> =
        full_buckets
            .iter()
            .fold(HashMap::new(), |mut acc, ((sz, _), v)| {
                *acc.entry(*sz).or_default() += v.len();
                acc
            });

    let mut new_cache_entries = Vec::new();
    let mut candidates_hashed = 0usize;

    for ((size_bytes, _), bucket) in uncached_by_fp {
        let has_cached_same_size = cached_sizes.get(&size_bytes).copied().unwrap_or(0) > 0;
        if bucket.len() < 2 && !has_cached_same_size {
            continue;
        }
        for (item, mtime) in bucket {
            if cancel_flag.load(Ordering::Relaxed) {
                return Err(AppError::OperationFailed("Scan cancelled".into()));
            }
            candidates_hashed += 1;
            if let Some(hash) = full_sha256(Path::new(&item.path)) {
                new_cache_entries.push((item.id, size_bytes, mtime, hash.clone()));
                full_buckets.entry((size_bytes, hash)).or_default().push(item);
            }
        }
    }

    upsert_sha256_cache(conn_arc, &new_cache_entries)?;

    let mut groups: Vec<DuplicateGroup> = full_buckets
        .into_iter()
        .filter_map(|((size_bytes, hash), mut items)| {
            if items.len() < 2 {
                return None;
            }
            sort_exact_group_items(&mut items);
            let reclaimable_bytes = size_bytes * (items.len() as i64 - 1);
            Some(DuplicateGroup {
                hash,
                size_bytes,
                reclaimable_bytes,
                items,
            })
        })
        .collect();

    groups.sort_by_key(|a| std::cmp::Reverse(a.reclaimable_bytes));

    let total_duplicate_files: usize = groups.iter().map(|g| g.items.len().saturating_sub(1)).sum();
    let total_reclaimable_bytes: i64 = groups.iter().map(|g| g.reclaimable_bytes).sum();

    on_progress(DedupeProgress {
        checked: total,
        total,
        groups_found: groups.len(),
    });

    Ok(DuplicateScanResult {
        groups,
        total_duplicate_files,
        total_reclaimable_bytes,
        candidates_hashed,
    })
}

pub fn find_similar_with_progress<F>(
    conn_arc: &Arc<Mutex<Connection>>,
    max_distance: u32,
    cancel_flag: &AtomicBool,
    on_progress: F,
) -> AppResult<DuplicateScanResult>
where
    F: Fn(DedupeProgress),
{
    let candidates = {
        let conn = conn_arc
            .lock()
            .map_err(|_| AppError::OperationFailed("Database lock unavailable".into()))?;
        load_image_candidates(&conn)?
    };

    let total = candidates.len();
    if total < 2 {
        return Ok(DuplicateScanResult {
            groups: Vec::new(),
            total_duplicate_files: 0,
            total_reclaimable_bytes: 0,
            candidates_hashed: 0,
        });
    }

    let mut hashed_items: Vec<(MediaItem, u64)> = Vec::with_capacity(total);
    let mut new_dhash_entries = Vec::new();
    let mut candidates_hashed = 0usize;

    for (idx, cand) in candidates.into_iter().enumerate() {
        if cancel_flag.load(Ordering::Relaxed) {
            return Err(AppError::OperationFailed("Scan cancelled".into()));
        }
        let path = Path::new(&cand.item.path);
        if let Some(mtime) = file_mtime_secs(path) {
            if let Some(dh) = cand.cached_dhash.filter(|_| {
                cand.cached_size == Some(cand.item.size_bytes) && cand.cached_mtime == Some(mtime)
            }) {
                hashed_items.push((cand.item, dh as u64));
            } else {
                candidates_hashed += 1;
                if let Some(dh) = compute_dhash(path) {
                    new_dhash_entries.push((cand.item.id, cand.item.size_bytes, mtime, dh));
                    hashed_items.push((cand.item, dh as u64));
                }
            }
        }
        if idx % 10 == 0 || idx + 1 == total {
            on_progress(DedupeProgress {
                checked: idx + 1,
                total,
                groups_found: 0,
            });
        }
    }

    upsert_dhash_cache(conn_arc, &new_dhash_entries)?;

    // Union-Find clustering by Hamming distance <= max_distance
    let n = hashed_items.len();
    let mut parent: Vec<usize> = (0..n).collect();
    fn find_root(parent: &mut [usize], mut x: usize) -> usize {
        while parent[x] != x {
            parent[x] = parent[parent[x]];
            x = parent[x];
        }
        x
    }

    for i in 0..n {
        if cancel_flag.load(Ordering::Relaxed) {
            return Err(AppError::OperationFailed("Scan cancelled".into()));
        }
        let h1 = hashed_items[i].1;
        for (j, (_, h2)) in hashed_items.iter().enumerate().skip(i + 1) {
            if (h1 ^ *h2).count_ones() <= max_distance {
                let r1 = find_root(&mut parent, i);
                let r2 = find_root(&mut parent, j);
                if r1 != r2 {
                    parent[r2] = r1;
                }
            }
        }
    }

    let mut clusters: HashMap<usize, Vec<(MediaItem, u64)>> = HashMap::new();
    for (idx, entry) in hashed_items.into_iter().enumerate() {
        let root = find_root(&mut parent, idx);
        clusters.entry(root).or_default().push(entry);
    }

    let mut groups: Vec<DuplicateGroup> = clusters
        .into_values()
        .filter_map(|cluster| {
            if cluster.len() < 2 {
                return None;
            }
            let representative_hash = format!("dhash:{:016x}", cluster[0].1);
            let mut items: Vec<MediaItem> = cluster.into_iter().map(|(item, _)| item).collect();
            sort_similar_group_items(&mut items);
            let keep_size = items.first().map(|i| i.size_bytes).unwrap_or(0);
            let total_size: i64 = items.iter().map(|i| i.size_bytes).sum();
            let reclaimable_bytes = (total_size - keep_size).max(0);
            Some(DuplicateGroup {
                hash: representative_hash,
                size_bytes: keep_size,
                reclaimable_bytes,
                items,
            })
        })
        .collect();

    groups.sort_by_key(|a| std::cmp::Reverse(a.reclaimable_bytes));

    let total_duplicate_files: usize = groups.iter().map(|g| g.items.len().saturating_sub(1)).sum();
    let total_reclaimable_bytes: i64 = groups.iter().map(|g| g.reclaimable_bytes).sum();

    on_progress(DedupeProgress {
        checked: total,
        total,
        groups_found: groups.len(),
    });

    Ok(DuplicateScanResult {
        groups,
        total_duplicate_files,
        total_reclaimable_bytes,
        candidates_hashed,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageBuffer, Rgb};
    use rusqlite::params;

    #[test]
    fn test_find_duplicates_uses_persistent_cache_and_detects_exact() {
        let dir = std::env::temp_dir().join("win_whisk_dedupe_cache_test");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let f1 = dir.join("a.jpg");
        let f2 = dir.join("b.jpg");
        let f3 = dir.join("c_same_size_diff.jpg");
        let f4_trashed = dir.join("d_trashed.jpg");

        fs::write(&f1, b"identical-image-payload-12345").unwrap();
        fs::write(&f2, b"identical-image-payload-12345").unwrap();
        fs::write(&f3, b"different-image-payload-99999").unwrap();
        fs::write(&f4_trashed, b"identical-image-payload-12345").unwrap();

        let db_path = dir.join("test.db");
        let conn = crate::db::init_db(&db_path).unwrap();
        conn.execute(
            "INSERT INTO folders (path, name, last_scanned_at) VALUES (?1, 'Test', 1)",
            params![dir.to_string_lossy().to_string()],
        )
        .unwrap();
        let fid = conn.last_insert_rowid();

        let size = b"identical-image-payload-12345".len() as i64;
        for (p, name, cap, status) in [
            (&f1, "a.jpg", 2000i64, "unreviewed"),
            (&f2, "b.jpg", 1000i64, "kept"),
            (&f3, "c_same_size_diff.jpg", 3000i64, "unreviewed"),
            (&f4_trashed, "d_trashed.jpg", 500i64, "trashed"),
        ] {
            conn.execute(
                "INSERT INTO media_items (folder_id, path, file_name, ext, media_type, size_bytes, captured_at, month_key, status)
                 VALUES (?1, ?2, ?3, 'jpg', 'image', ?4, ?5, '1970-01', ?6)",
                params![fid, p.to_string_lossy().to_string(), name, size, cap, status],
            )
            .unwrap();
        }

        let conn_arc = Arc::new(Mutex::new(conn));
        let cancel = AtomicBool::new(false);

        let res1 = find_duplicates_with_progress(&conn_arc, &cancel, |_| {}).unwrap();
        assert_eq!(res1.groups.len(), 1);
        assert_eq!(res1.total_duplicate_files, 1);
        assert_eq!(res1.candidates_hashed, 2);
        assert_eq!(res1.groups[0].items[0].file_name, "b.jpg");

        // Second run: a.jpg and b.jpg hit cache; c_same_size_diff.jpg is hashed & cached once
        let res2 = find_duplicates_with_progress(&conn_arc, &cancel, |_| {}).unwrap();
        assert_eq!(res2.groups.len(), 1);
        assert_eq!(res2.candidates_hashed, 1);

        // Third run: all candidates hit SQLite file_hashes cache
        let res3 = find_duplicates_with_progress(&conn_arc, &cancel, |_| {}).unwrap();
        assert_eq!(res3.groups.len(), 1);
        assert_eq!(res3.candidates_hashed, 0);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_find_similar_clusters_dhash_and_prefers_largest() {
        let dir = std::env::temp_dir().join("win_whisk_similar_test");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let make_gradient_png = |path: &Path, w: u32, h: u32, offset: u8| {
            let img = ImageBuffer::from_fn(w, h, |x, _y| {
                let v = ((x * 255 / w.max(1)) as u8).saturating_add(offset);
                Rgb([v, v, v])
            });
            img.save(path).unwrap();
        };

        let p_large = dir.join("large.png");
        let p_small = dir.join("small.png");
        make_gradient_png(&p_large, 160, 120, 0);
        make_gradient_png(&p_small, 40, 30, 2);

        let s_large = fs::metadata(&p_large).unwrap().len() as i64;
        let s_small = fs::metadata(&p_small).unwrap().len() as i64;

        let db_path = dir.join("test.db");
        let conn = crate::db::init_db(&db_path).unwrap();
        conn.execute(
            "INSERT INTO folders (path, name, last_scanned_at) VALUES (?1, 'Test', 1)",
            params![dir.to_string_lossy().to_string()],
        )
        .unwrap();
        let fid = conn.last_insert_rowid();

        for (p, name, sz) in [(&p_small, "small.png", s_small), (&p_large, "large.png", s_large)] {
            conn.execute(
                "INSERT INTO media_items (folder_id, path, file_name, ext, media_type, size_bytes, captured_at, month_key, status)
                 VALUES (?1, ?2, ?3, 'png', 'image', ?4, 1000, '1970-01', 'unreviewed')",
                params![fid, p.to_string_lossy().to_string(), name, sz],
            )
            .unwrap();
        }

        let conn_arc = Arc::new(Mutex::new(conn));
        let cancel = AtomicBool::new(false);
        let res = find_similar_with_progress(&conn_arc, 6, &cancel, |_| {}).unwrap();
        assert_eq!(res.groups.len(), 1);
        assert_eq!(res.groups[0].items[0].file_name, "large.png");
        assert_eq!(res.groups[0].items[1].file_name, "small.png");

        let _ = fs::remove_dir_all(&dir);
    }
}
