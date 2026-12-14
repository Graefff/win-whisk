mod db;
mod dedupe;
mod error;
mod media;
mod move_ops;
mod path_guard;
mod scanner;
mod trash_ops;

use db::{AppState, FolderSummary, MediaItem, MonthBucket, QueueBucket};
use dedupe::{DedupeFilter, DuplicateScanResult};
use error::{AppError, AppResult};
use move_ops::MoveResult;
use scanner::ScanResult;
use std::fs;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager, State};
use trash_ops::TrashResult;

fn lock_conn<'a>(
    conn: &'a Arc<Mutex<rusqlite::Connection>>,
) -> AppResult<std::sync::MutexGuard<'a, rusqlite::Connection>> {
    conn.lock()
        .map_err(|_| AppError::OperationFailed("Database lock unavailable".into()))
}

#[tauri::command]
fn get_folders(state: State<'_, AppState>) -> AppResult<Vec<FolderSummary>> {
    let conn = lock_conn(&state.conn)?;
    Ok(db::get_folders(&conn)?)
}

#[tauri::command]
fn get_month_buckets(state: State<'_, AppState>) -> AppResult<Vec<MonthBucket>> {
    let conn = lock_conn(&state.conn)?;
    Ok(db::get_month_buckets(&conn)?)
}

#[tauri::command]
async fn scan_folder(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    folder_path: String,
) -> AppResult<ScanResult> {
    let known_files = {
        let conn = lock_conn(&state.conn)?;
        scanner::load_known_folder_files(&conn, &folder_path)?
    };
    let conn_arc = Arc::clone(&state.conn);
    let app_handle = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let collected =
            scanner::collect_folder_entries_with_known(&folder_path, &known_files, |progress| {
                let _ = app.emit("scan-progress", progress);
            })?;
        let mut conn = lock_conn(&conn_arc)?;
        let res = scanner::save_collected_scan(&mut conn, &folder_path, collected)?;
        let _ = app_handle
            .asset_protocol_scope()
            .allow_directory(std::path::Path::new(&folder_path), true);
        Ok::<ScanResult, AppError>(res)
    })
    .await
    .map_err(|_| AppError::OperationFailed("Background scan task failed".into()))??;
    Ok(result)
}

#[tauri::command]
fn remove_folder(state: State<'_, AppState>, folder_id: i64) -> AppResult<()> {
    let conn = lock_conn(&state.conn)?;
    Ok(db::remove_folder(&conn, folder_id)?)
}

#[tauri::command]
fn get_queue_buckets(
    state: State<'_, AppState>,
    group_by: String,
    sort_by: Option<String>,
    media_filter: Option<String>,
) -> AppResult<Vec<QueueBucket>> {
    let conn = lock_conn(&state.conn)?;
    db::get_queue_buckets(
        &conn,
        &group_by,
        sort_by.as_deref().unwrap_or("newest"),
        media_filter.as_deref().unwrap_or("all"),
    )
}

#[tauri::command]
fn get_queue(
    state: State<'_, AppState>,
    mode: String,
    bucket_key: Option<String>,
    folder_id: Option<i64>,
    sort_by: Option<String>,
    media_filter: Option<String>,
    include_reviewed: bool,
) -> AppResult<Vec<MediaItem>> {
    let conn = lock_conn(&state.conn)?;
    db::get_queue(
        &conn,
        &mode,
        bucket_key.as_deref(),
        folder_id,
        sort_by.as_deref().unwrap_or("newest"),
        media_filter.as_deref().unwrap_or("all"),
        include_reviewed,
    )
}

#[tauri::command]
fn get_staged_trash(state: State<'_, AppState>) -> AppResult<Vec<MediaItem>> {
    let conn = lock_conn(&state.conn)?;
    Ok(db::get_staged_trash(&conn)?)
}

#[tauri::command]
fn set_item_status(
    state: State<'_, AppState>,
    item_id: i64,
    status: String,
) -> AppResult<()> {
    let conn = lock_conn(&state.conn)?;
    db::set_item_status(&conn, item_id, &status)
}

#[tauri::command]
async fn commit_staged_trash(state: State<'_, AppState>) -> AppResult<TrashResult> {
    let conn_arc = Arc::clone(&state.conn);
    let cache_dir = state.cache_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        trash_ops::commit_staged_trash(&conn_arc, &cache_dir)
    })
    .await
    .map_err(|_| AppError::OperationFailed("Background trash task failed".into()))?
}

#[tauri::command]
async fn move_month_media(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    month_key: String,
    target_dir: String,
) -> AppResult<MoveResult> {
    let conn_arc = Arc::clone(&state.conn);
    tauri::async_runtime::spawn_blocking(move || {
        move_ops::move_month_media_with_progress(&conn_arc, &month_key, &target_dir, |progress| {
            let _ = app.emit("move-progress", progress);
        })
    })
    .await
    .map_err(|_| AppError::OperationFailed("Background move task failed".into()))?
}

#[tauri::command]
async fn move_finished_buckets_media(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    group_by: String,
    keys: Vec<String>,
    target_dir: String,
) -> AppResult<MoveResult> {
    let conn_arc = Arc::clone(&state.conn);
    tauri::async_runtime::spawn_blocking(move || {
        move_ops::move_buckets_media_with_progress(
            &conn_arc,
            &group_by,
            &keys,
            &target_dir,
            |progress| {
                let _ = app.emit("move-progress", progress);
            },
        )
    })
    .await
    .map_err(|_| AppError::OperationFailed("Background batch move task failed".into()))?
}

#[tauri::command]
async fn find_duplicates(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    folder_id: Option<i64>,
    media_filter: Option<String>,
    search_query: Option<String>,
) -> AppResult<DuplicateScanResult> {
    let conn_arc = Arc::clone(&state.conn);
    let cancel = Arc::clone(&state.dedupe_cancel);
    cancel.store(false, Ordering::Relaxed);
    let filter = DedupeFilter {
        folder_id,
        media_filter: media_filter.unwrap_or_else(|| "all".into()),
        search_query: search_query.unwrap_or_default(),
    };
    tauri::async_runtime::spawn_blocking(move || {
        dedupe::find_duplicates_with_progress(&conn_arc, &filter, &cancel, |progress| {
            let _ = app.emit("dedupe-progress", progress);
        })
    })
    .await
    .map_err(|_| AppError::OperationFailed("Background deduplication task failed".into()))?
}

#[tauri::command]
async fn find_similar_photos(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    max_distance: u32,
    folder_id: Option<i64>,
    media_filter: Option<String>,
    search_query: Option<String>,
) -> AppResult<DuplicateScanResult> {
    let conn_arc = Arc::clone(&state.conn);
    let cancel = Arc::clone(&state.dedupe_cancel);
    cancel.store(false, Ordering::Relaxed);
    let filter = DedupeFilter {
        folder_id,
        media_filter: media_filter.unwrap_or_else(|| "all".into()),
        search_query: search_query.unwrap_or_default(),
    };
    tauri::async_runtime::spawn_blocking(move || {
        dedupe::find_similar_with_progress(
            &conn_arc,
            max_distance,
            &filter,
            &cancel,
            |progress| {
                let _ = app.emit("dedupe-progress", progress);
            },
        )
    })
    .await
    .map_err(|_| AppError::OperationFailed("Background similarity scan failed".into()))?
}

#[tauri::command]
fn cancel_dedupe(state: State<'_, AppState>) {
    state.dedupe_cancel.store(true, Ordering::Relaxed);
}

#[tauri::command]
fn reveal_in_explorer(file_path: String) -> AppResult<()> {
    let trimmed = file_path.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidPath("File path cannot be empty".into()));
    }
    let path = std::path::Path::new(trimmed);
    if !path.exists() || path_guard::is_protected_windows_path(path) {
        return Err(AppError::NotFound("File not found".into()));
    }
    std::process::Command::new("explorer.exe")
        .arg(format!("/select,{}", path.display()))
        .spawn()
        .map_err(|_| AppError::OperationFailed("Failed to launch Windows Explorer".into()))?;
    Ok(())
}

#[tauri::command]
fn stage_items_trash(state: State<'_, AppState>, item_ids: Vec<i64>) -> AppResult<usize> {
    let mut conn = lock_conn(&state.conn)?;
    db::stage_items_trash(&mut conn, &item_ids)
}

#[tauri::command]
async fn get_thumbnail(state: State<'_, AppState>, file_path: String) -> AppResult<String> {
    let cache_dir = state.cache_dir.clone();
    let limiter = Arc::clone(&state.thumb_limiter);
    tauri::async_runtime::spawn_blocking(move || {
        media::get_or_create_thumbnail_limited(&file_path, &cache_dir, &limiter)
    })
    .await
    .map_err(|_| AppError::OperationFailed("Background thumbnail task failed".into()))?
}

#[tauri::command]
async fn get_media_preview(state: State<'_, AppState>, file_path: String) -> AppResult<String> {
    let cache_dir = state.cache_dir.clone();
    let limiter = Arc::clone(&state.thumb_limiter);
    tauri::async_runtime::spawn_blocking(move || {
        media::get_or_create_preview(&file_path, &cache_dir, &limiter)
    })
    .await
    .map_err(|_| AppError::OperationFailed("Background preview task failed".into()))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            let portable_dir = std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(|d| d.to_path_buf()))
                .filter(|dir| dir.join(".portable").exists())
                .map(|dir| dir.join("data"));

            let data_dir = match portable_dir {
                Some(dir) => dir,
                None => app.path().app_local_data_dir()?,
            };
            fs::create_dir_all(&data_dir)?;

            let cache_dir = data_dir.join("cache");
            fs::create_dir_all(&cache_dir)?;

            let db_path = data_dir.join("win-whisk.db");
            let conn = db::init_db(&db_path)?;

            let scope = app.asset_protocol_scope();
            let _ = scope.allow_directory(&cache_dir, true);
            if let Ok(folders) = db::get_folders(&conn) {
                for folder in folders {
                    let _ = scope.allow_directory(std::path::Path::new(&folder.path), true);
                }
            }

            app.manage(AppState {
                conn: Arc::new(Mutex::new(conn)),
                cache_dir,
                thumb_limiter: Arc::new(media::ThumbnailSemaphore::new(4)),
                dedupe_cancel: Arc::new(AtomicBool::new(false)),
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_folders,
            get_month_buckets,
            get_queue_buckets,
            scan_folder,
            remove_folder,
            get_queue,
            get_staged_trash,
            set_item_status,
            commit_staged_trash,
            move_month_media,
            move_finished_buckets_media,
            find_duplicates,
            find_similar_photos,
            cancel_dedupe,
            reveal_in_explorer,
            stage_items_trash,
            get_thumbnail,
            get_media_preview
        ])
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
