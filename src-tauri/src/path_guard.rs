use crate::error::{AppError, AppResult};
use std::path::{Component, Path, PathBuf};

const PROTECTED_TOP_DIRS: &[&str] = &[
    "windows",
    "program files",
    "program files (x86)",
    "programdata",
    "$recycle.bin",
    "system volume information",
    "recovery",
];

pub fn is_supported_media_ext(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "jpg" | "jpeg" | "png" | "webp" | "gif" | "heic" | "heif" | "mp4" | "mov"
    )
}

/// Validates that a user-selected directory exists, is not a bare drive root,
/// and does not target protected Windows system folders.
pub fn validate_user_directory(raw_path: &str) -> AppResult<PathBuf> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidPath("Folder path cannot be empty".into()));
    }

    let path = Path::new(trimmed);
    if !path.exists() || !path.is_dir() {
        return Err(AppError::InvalidPath(
            "Selected path does not exist or is not a folder".into(),
        ));
    }

    if is_protected_windows_path(path) {
        return Err(AppError::InvalidPath(
            "Drive roots and Windows system folders cannot be scanned or targeted".into(),
        ));
    }

    Ok(path.to_path_buf())
}

pub fn is_protected_windows_path(path: &Path) -> bool {
    let non_prefix: Vec<String> = path
        .components()
        .filter_map(|c| match c {
            Component::Normal(os) => Some(os.to_string_lossy().to_ascii_lowercase()),
            _ => None,
        })
        .collect();

    // Bare drive root (e.g., C:\) or UNC share root (\\server\share) has 0 normal components
    if non_prefix.is_empty() {
        return true;
    }

    PROTECTED_TOP_DIRS.contains(&non_prefix[0].as_str())
}

pub fn is_network_path(path: &Path) -> bool {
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

/// Case-insensitive path prefix check on Windows without SQL LIKE wildcards.
pub fn path_is_within_folder(target: &Path, folder: &Path) -> bool {
    let t_comps: Vec<String> = target
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_ascii_lowercase())
        .collect();
    let f_comps: Vec<String> = folder
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_ascii_lowercase())
        .collect();

    !f_comps.is_empty() && t_comps.len() >= f_comps.len() && t_comps[..f_comps.len()] == f_comps[..]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_protected_windows_paths() {
        assert!(is_protected_windows_path(Path::new(r"C:\")));
        assert!(is_protected_windows_path(Path::new(r"C:\Windows")));
        assert!(is_protected_windows_path(Path::new(
            r"C:\Windows\System32"
        )));
        assert!(is_protected_windows_path(Path::new(
            r"C:\Program Files\App"
        )));
        assert!(is_protected_windows_path(Path::new(r"D:\$Recycle.Bin")));
        assert!(!is_protected_windows_path(Path::new(
            r"C:\Users\Example\Pictures"
        )));
    }

    #[test]
    fn test_path_is_within_folder_ignores_like_wildcards() {
        assert!(path_is_within_folder(
            Path::new(r"C:\Pics_100%\2026\Sub"),
            Path::new(r"C:\Pics_100%")
        ));
        assert!(!path_is_within_folder(
            Path::new(r"C:\PicsA100X\2026"),
            Path::new(r"C:\Pics_100%")
        ));
    }

    #[test]
    fn test_supported_extensions() {
        assert!(is_supported_media_ext("JPG"));
        assert!(is_supported_media_ext("heic"));
        assert!(is_supported_media_ext("mov"));
        assert!(!is_supported_media_ext("exe"));
        assert!(!is_supported_media_ext("db"));
    }
}
