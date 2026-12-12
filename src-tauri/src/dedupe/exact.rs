use super::cache::{load_size_candidates, upsert_sha256_cache};
use super::{file_mtime_secs, DedupeFilter, DedupeProgress, DuplicateGroup, DuplicateScanResult};
use crate::db::MediaItem;
use crate::error::{AppError, AppResult};
use rusqlite::Connection;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

const PARTIAL_CHUNK_BYTES: usize = 32 * 1024;
const FULL_CHUNK_BYTES: usize = 64 * 1024;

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

pub fn find_duplicates_with_progress<F>(
    conn_arc: &Arc<Mutex<Connection>>,
    filter: &DedupeFilter,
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
        load_size_candidates(&conn, filter)?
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
