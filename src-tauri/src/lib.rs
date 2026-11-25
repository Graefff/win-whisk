mod db;
mod media;
mod scanner;
mod trash_ops;

use db::{AppState, FolderSummary, MediaItem, MonthBucket};
use scanner::ScanResult;
use std::fs;
use std::sync::Mutex;
use tauri::{Manager, State};
use trash_ops::TrashResult;

#[tauri::command]
fn get_folders(state: State<'_, AppState>) -> Result<Vec<FolderSummary>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    db::get_folders(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_month_buckets(state: State<'_, AppState>) -> Result<Vec<MonthBucket>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    db::get_month_buckets(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn scan_folder(state: State<'_, AppState>, folder_path: String) -> Result<ScanResult, String> {
    let mut conn = state.conn.lock().map_err(|e| e.to_string())?;
    scanner::scan_folder(&mut conn, &folder_path)
}

#[tauri::command]
fn remove_folder(state: State<'_, AppState>, folder_id: i64) -> Result<(), String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    db::remove_folder(&conn, folder_id).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_queue(
    state: State<'_, AppState>,
    mode: String,
    month_key: Option<String>,
    folder_id: Option<i64>,
    include_reviewed: bool,
) -> Result<Vec<MediaItem>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    db::get_queue(
        &conn,
        &mode,
        month_key.as_deref(),
        folder_id,
        include_reviewed,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn get_staged_trash(state: State<'_, AppState>) -> Result<Vec<MediaItem>, String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    db::get_staged_trash(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_item_status(
    state: State<'_, AppState>,
    item_id: i64,
    status: String,
) -> Result<(), String> {
    let conn = state.conn.lock().map_err(|e| e.to_string())?;
    db::set_item_status(&conn, item_id, &status).map_err(|e| e.to_string())
}

#[tauri::command]
fn commit_staged_trash(state: State<'_, AppState>) -> Result<TrashResult, String> {
    let mut conn = state.conn.lock().map_err(|e| e.to_string())?;
    trash_ops::commit_staged_trash(&mut conn)
}

#[tauri::command]
fn get_thumbnail(state: State<'_, AppState>, file_path: String) -> Result<String, String> {
    media::get_or_create_thumbnail(&file_path, &state.cache_dir)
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
                None => app
                    .path()
                    .app_local_data_dir()
                    .expect("failed to resolve local app data dir"),
            };
            fs::create_dir_all(&data_dir)?;

            let cache_dir = data_dir.join("cache");
            fs::create_dir_all(&cache_dir)?;

            let db_path = data_dir.join("win-defenestrate.db");
            let conn = db::init_db(&db_path)?;

            app.manage(AppState {
                conn: Mutex::new(conn),
                cache_dir,
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_folders,
            get_month_buckets,
            scan_folder,
            remove_folder,
            get_queue,
            get_staged_trash,
            set_item_status,
            commit_staged_trash,
            get_thumbnail
        ])
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
