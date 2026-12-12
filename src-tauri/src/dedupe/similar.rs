use super::cache::{load_image_candidates, upsert_dhash_cache};
use super::{file_mtime_secs, DedupeFilter, DedupeProgress, DuplicateGroup, DuplicateScanResult};
use crate::db::MediaItem;
use crate::error::{AppError, AppResult};
use crate::media::decode_media_image;
use image::imageops::FilterType;
use rayon::prelude::*;
use rusqlite::Connection;
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

fn compute_dhash(path: &Path) -> Option<i64> {
    let oriented = decode_media_image(path).ok()?;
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

pub fn find_similar_with_progress<F>(
    conn_arc: &Arc<Mutex<Connection>>,
    max_distance: u32,
    filter: &DedupeFilter,
    cancel_flag: &AtomicBool,
    on_progress: F,
) -> AppResult<DuplicateScanResult>
where
    F: Fn(DedupeProgress) + Sync,
{
    if filter.media_filter == "video" {
        return Ok(DuplicateScanResult {
            groups: Vec::new(),
            total_duplicate_files: 0,
            total_reclaimable_bytes: 0,
            candidates_hashed: 0,
        });
    }

    let candidates = {
        let conn = conn_arc
            .lock()
            .map_err(|_| AppError::OperationFailed("Database lock unavailable".into()))?;
        load_image_candidates(&conn, filter)?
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

    let checked_counter = AtomicUsize::new(0);
    let computed_counter = AtomicUsize::new(0);

    type DhashCacheEntry = (i64, i64, i64, i64);
    type DhashRow = (MediaItem, u64, Option<DhashCacheEntry>);

    let results: Vec<Option<DhashRow>> = candidates
        .into_par_iter()
        .map(|cand| {
            if cancel_flag.load(Ordering::Relaxed) {
                return None;
            }
            let computed: Option<(u64, Option<DhashCacheEntry>)> = {
                let path = Path::new(&cand.item.path);
                file_mtime_secs(path).and_then(|mtime| {
                    if let Some(dh) = cand.cached_dhash.filter(|_| {
                        cand.cached_size == Some(cand.item.size_bytes)
                            && cand.cached_mtime == Some(mtime)
                    }) {
                        Some((dh as u64, None))
                    } else {
                        computed_counter.fetch_add(1, Ordering::Relaxed);
                        compute_dhash(path).map(|dh| {
                            let cache_entry = (cand.item.id, cand.item.size_bytes, mtime, dh);
                            (dh as u64, Some(cache_entry))
                        })
                    }
                })
            };
            let out = computed.map(|(dh, cache_entry)| (cand.item, dh, cache_entry));

            let done = checked_counter.fetch_add(1, Ordering::Relaxed) + 1;
            if done.is_multiple_of(10) || done == total {
                on_progress(DedupeProgress {
                    checked: done,
                    total,
                    groups_found: 0,
                });
            }
            out
        })
        .collect();

    if cancel_flag.load(Ordering::Relaxed) {
        return Err(AppError::OperationFailed("Scan cancelled".into()));
    }

    let mut hashed_items: Vec<(MediaItem, u64)> = Vec::with_capacity(results.len());
    let mut new_dhash_entries = Vec::new();
    for entry in results.into_iter().flatten() {
        hashed_items.push((entry.0, entry.1));
        if let Some(cache_entry) = entry.2 {
            new_dhash_entries.push(cache_entry);
        }
    }
    let candidates_hashed = computed_counter.load(Ordering::Relaxed);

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
