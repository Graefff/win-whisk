use crate::error::{AppError, AppResult};
use crate::path_guard::is_supported_media_ext;
use image::imageops::FilterType;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};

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

    let mut hasher = Sha256::new();
    hasher.update(file_path.as_bytes());
    hasher.update(mtime.to_le_bytes());
    let key = hex::encode(hasher.finalize());

    let thumb_path: PathBuf = cache_dir.join(format!("{key}.jpg"));
    if thumb_path.exists() {
        return Ok(thumb_path.to_string_lossy().to_string());
    }

    fs::create_dir_all(cache_dir)?;
    let img = image::open(src)
        .map_err(|_| AppError::OperationFailed("Failed to decode image for thumbnail".into()))?;
    let thumb = img.resize(360, 360, FilterType::Triangle);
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
        let tmp = std::env::temp_dir().join("win_defenestrate_bad_ext.txt");
        fs::write(&tmp, b"hello").unwrap();
        let res = get_or_create_thumbnail(&tmp.to_string_lossy(), &std::env::temp_dir());
        let _ = fs::remove_file(&tmp);
        assert!(matches!(res, Err(AppError::InvalidInput(_))));
    }
}
