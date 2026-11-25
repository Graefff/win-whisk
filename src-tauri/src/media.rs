use image::imageops::FilterType;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};

pub fn get_or_create_thumbnail(file_path: &str, cache_dir: &Path) -> Result<String, String> {
    let src = Path::new(file_path);
    if !src.exists() {
        return Err("File not found".to_string());
    }

    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    // Only generate resized thumbnails for formats supported natively by the `image` crate.
    // For HEIC/HEIF or videos, return the original path so the frontend handles them directly.
    if !matches!(ext.as_str(), "jpg" | "jpeg" | "png" | "webp" | "gif") {
        return Ok(file_path.to_string());
    }

    let mtime = fs::metadata(src)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let mut hasher = Sha256::new();
    hasher.update(file_path.as_bytes());
    hasher.update(mtime.to_le_bytes());
    let key = hex::encode(hasher.finalize());

    let thumb_path: PathBuf = cache_dir.join(format!("{key}.jpg"));
    if thumb_path.exists() {
        return Ok(thumb_path.to_string_lossy().to_string());
    }

    fs::create_dir_all(cache_dir).map_err(|e| e.to_string())?;
    let img = image::open(src).map_err(|e| e.to_string())?;
    let thumb = img.resize(360, 360, FilterType::Triangle);
    thumb
        .to_rgb8()
        .save_with_format(&thumb_path, image::ImageFormat::Jpeg)
        .map_err(|e| e.to_string())?;

    Ok(thumb_path.to_string_lossy().to_string())
}
