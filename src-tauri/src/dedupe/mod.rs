mod cache;
mod exact;
mod similar;

pub use exact::find_duplicates_with_progress;
pub use similar::find_similar_with_progress;

use crate::db::MediaItem;
use serde::Serialize;
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Default)]
pub struct DedupeFilter {
    pub folder_id: Option<i64>,
    pub media_filter: String,
    pub search_query: String,
}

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

pub(super) fn file_mtime_secs(path: &Path) -> Option<i64> {
    fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageBuffer, Rgb};
    use rusqlite::params;
    use std::sync::atomic::AtomicBool;
    use std::sync::{Arc, Mutex};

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
        let filter = DedupeFilter::default();

        let res1 = find_duplicates_with_progress(&conn_arc, &filter, &cancel, |_| {}).unwrap();
        assert_eq!(res1.groups.len(), 1);
        assert_eq!(res1.total_duplicate_files, 1);
        assert_eq!(res1.candidates_hashed, 2);
        assert_eq!(res1.groups[0].items[0].file_name, "b.jpg");

        // Second run: a.jpg and b.jpg hit cache; c_same_size_diff.jpg is hashed & cached once
        let res2 = find_duplicates_with_progress(&conn_arc, &filter, &cancel, |_| {}).unwrap();
        assert_eq!(res2.groups.len(), 1);
        assert_eq!(res2.candidates_hashed, 1);

        // Third run: all candidates hit SQLite file_hashes cache
        let res3 = find_duplicates_with_progress(&conn_arc, &filter, &cancel, |_| {}).unwrap();
        assert_eq!(res3.groups.len(), 1);
        assert_eq!(res3.candidates_hashed, 0);

        // Video filter should exclude all .jpg candidates before hashing
        let video_filter = DedupeFilter {
            folder_id: None,
            media_filter: "video".into(),
            search_query: String::new(),
        };
        let res_video =
            find_duplicates_with_progress(&conn_arc, &video_filter, &cancel, |_| {}).unwrap();
        assert!(res_video.groups.is_empty());
        assert_eq!(res_video.candidates_hashed, 0);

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
        let filter = DedupeFilter::default();
        let res = find_similar_with_progress(&conn_arc, 6, &filter, &cancel, |_| {}).unwrap();
        assert_eq!(res.groups.len(), 1);
        assert_eq!(res.groups[0].items[0].file_name, "large.png");
        assert_eq!(res.groups[0].items[1].file_name, "small.png");

        let _ = fs::remove_dir_all(&dir);
    }
}
