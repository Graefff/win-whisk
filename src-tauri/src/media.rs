use crate::error::{AppError, AppResult};
use crate::path_guard::is_supported_media_ext;
use exif::{In, Reader, Tag, Value};
use image::imageops::FilterType;
use image::DynamicImage;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex};

pub struct ThumbnailSemaphore {
    state: Mutex<usize>,
    cvar: Condvar,
    max: usize,
}

impl ThumbnailSemaphore {
    pub fn new(max: usize) -> Self {
        Self {
            state: Mutex::new(0),
            cvar: Condvar::new(),
            max: max.max(1),
        }
    }

    pub fn acquire(&self) -> ThumbnailPermit<'_> {
        let mut active = self.state.lock().unwrap_or_else(|e| e.into_inner());
        while *active >= self.max {
            active = self.cvar.wait(active).unwrap_or_else(|e| e.into_inner());
        }
        *active += 1;
        ThumbnailPermit { sem: self }
    }
}

pub struct ThumbnailPermit<'a> {
    sem: &'a ThumbnailSemaphore,
}

impl Drop for ThumbnailPermit<'_> {
    fn drop(&mut self) {
        let mut active = self.sem.state.lock().unwrap_or_else(|e| e.into_inner());
        *active = active.saturating_sub(1);
        self.sem.cvar.notify_one();
    }
}

pub fn thumbnail_cache_path(file_path: &str, mtime: u64, cache_dir: &Path) -> PathBuf {
    let mut hasher = Sha256::new();
    hasher.update(file_path.as_bytes());
    hasher.update(mtime.to_le_bytes());
    let key = hex::encode(hasher.finalize());
    cache_dir.join(format!("{key}.jpg"))
}

pub fn prune_cached_thumbnails(items: &[(String, i64)], cache_dir: &Path) {
    for (path, mtime) in items {
        let thumb_path = thumbnail_cache_path(path, (*mtime).max(0) as u64, cache_dir);
        let _ = fs::remove_file(thumb_path);
    }
}

pub fn apply_exif_orientation(img: DynamicImage, src: &Path) -> DynamicImage {
    let Ok(file) = File::open(src) else {
        return img;
    };
    let mut reader = BufReader::new(file);
    let Ok(exif_data) = Reader::new().read_from_container(&mut reader) else {
        return img;
    };
    let Some(field) = exif_data.get_field(Tag::Orientation, In::PRIMARY) else {
        return img;
    };
    let orientation = match &field.value {
        Value::Short(vals) => vals.first().copied().unwrap_or(1),
        _ => 1,
    };

    match orientation {
        2 => img.fliph(),
        3 => img.rotate180(),
        4 => img.flipv(),
        5 => img.rotate90().fliph(),
        6 => img.rotate90(),
        7 => img.rotate270().fliph(),
        8 => img.rotate270(),
        _ => img,
    }
}

pub fn get_or_create_thumbnail_limited(
    file_path: &str,
    cache_dir: &Path,
    limiter: &ThumbnailSemaphore,
) -> AppResult<String> {
    let _permit = limiter.acquire();
    get_or_create_thumbnail(file_path, cache_dir)
}

pub fn get_or_create_thumbnail(file_path: &str, cache_dir: &Path) -> AppResult<String> {
    let src = Path::new(file_path);
    if !src.exists() || !src.is_file() {
        return Err(AppError::NotFound("Media file not found".into()));
    }

    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    if !is_supported_media_ext(&ext) {
        return Err(AppError::InvalidInput(
            "Unsupported media extension for thumbnailing".into(),
        ));
    }

    // Only generate resized thumbnails for formats supported natively by the `image` crate.
    if !matches!(ext.as_str(), "jpg" | "jpeg" | "png" | "webp" | "gif") {
        return Ok(file_path.to_string());
    }

    let mtime = fs::metadata(src)?
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let thumb_path = thumbnail_cache_path(file_path, mtime, cache_dir);
    if thumb_path.exists() {
        return Ok(thumb_path.to_string_lossy().to_string());
    }

    fs::create_dir_all(cache_dir)?;
    let img = image::open(src)
        .map_err(|_| AppError::OperationFailed("Failed to decode image for thumbnail".into()))?;
    let oriented = apply_exif_orientation(img, src);
    let thumb = oriented.resize(360, 360, FilterType::Triangle);
    thumb
        .to_rgb8()
        .save_with_format(&thumb_path, image::ImageFormat::Jpeg)
        .map_err(|_| AppError::OperationFailed("Failed to save thumbnail".into()))?;

    Ok(thumb_path.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_rejects_non_media_file() {
        let tmp = std::env::temp_dir().join("win_whisk_bad_ext.txt");
        fs::write(&tmp, b"hello").unwrap();
        let res = get_or_create_thumbnail(&tmp.to_string_lossy(), &std::env::temp_dir());
        let _ = fs::remove_file(&tmp);
        assert!(matches!(res, Err(AppError::InvalidInput(_))));
    }

    #[test]
    fn test_prune_cached_thumbnails_removes_existing_file() {
        let dir = std::env::temp_dir().join("win_whisk_thumb_prune_test");
        let _ = fs::create_dir_all(&dir);
        let path = r"C:\Pictures\sample.jpg";
        let mtime = 1_700_000_000i64;
        let thumb = thumbnail_cache_path(path, mtime as u64, &dir);
        fs::write(&thumb, b"thumb").unwrap();
        assert!(thumb.exists());

        prune_cached_thumbnails(&[(path.to_string(), mtime)], &dir);
        assert!(!thumb.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_thumbnail_semaphore_acquire_and_release() {
        let sem = ThumbnailSemaphore::new(2);
        let p1 = sem.acquire();
        let p2 = sem.acquire();
        assert_eq!(*sem.state.lock().unwrap(), 2);
        drop(p1);
        assert_eq!(*sem.state.lock().unwrap(), 1);
        drop(p2);
        assert_eq!(*sem.state.lock().unwrap(), 0);
    }
}
