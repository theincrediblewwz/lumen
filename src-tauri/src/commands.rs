//! Tauri 命令层：前端唯一入口，所有路径参数在此校验（DESIGN §5.7）

use crate::config::{self, AppConfig};
use crate::secrets;
use crate::storage;
use serde::Serialize;
use std::path::PathBuf;

#[derive(Serialize)]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub platform: String,
    pub preview_data_dir: Option<String>,
    #[cfg(target_os = "macos")]
    pub mac_titlebar_height: Option<f64>,
}

#[tauri::command]
pub fn get_app_info(_app: tauri::AppHandle) -> AppInfo {
    AppInfo {
        name: env!("CARGO_PKG_NAME").to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        platform: std::env::consts::OS.to_string(),
        preview_data_dir: if cfg!(feature="isolated-preview") {std::env::current_exe().ok().and_then(|p|p.parent().map(|p|p.join(".preview").join("webview").to_string_lossy().into_owned()))} else {None},
        #[cfg(target_os = "macos")]
        mac_titlebar_height: {
            use tauri::Manager;
            _app.try_state::<crate::MacTitlebarHeight>().map(|height| height.0)
        },
    }
}

/// 取当前存储根目录；未设置或不存存在则报错，由前端引导用户重新选择
pub(crate) fn root() -> Result<PathBuf, String> {
    let cfg = config::load()?;
    let root = cfg.storage_root.ok_or_else(|| "尚未设置存储目录".to_string())?;
    let root = PathBuf::from(root);
    if !root.exists() {
        return Err(format!("存储目录不存在：{}", root.display()));
    }
    crate::sync::recover(&root)?;
    Ok(root)
}

// ───────────────── 配置与存储根目录（M1-4） ─────────────────

#[tauri::command]
pub fn config_get() -> Result<AppConfig, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    config::load()
}

#[tauri::command]
pub fn config_set_storage_root(root: String) -> Result<AppConfig, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    // 顺便把目录结构与 index.json 建好，后续操作无需再判断
    storage::ensure_storage(std::path::Path::new(&root))?;
    let cfg = AppConfig { storage_root: Some(root) };
    config::save(&cfg)?;
    Ok(cfg)
}

// ───────────────── 项目（M1-5） ─────────────────

#[tauri::command]
pub fn projects_list() -> Result<Vec<storage::ProjectMeta>, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    let index = storage::read_index(&root()?)?;
    Ok(index.projects)
}

#[tauri::command]
pub fn project_create(name: String, parent_id: Option<String>, expected_scope: Option<String>) -> Result<storage::ProjectMeta, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    let root = root()?;
    if let Some(expected) = expected_scope.as_deref() {
        crate::board_operations::ensure_scope(&root, expected)?;
    }
    match parent_id {
        Some(parent) => crate::project_canvas::create_child(&root, &name, &parent),
        None => storage::create_project(&root, &name),
    }
}

#[tauri::command]
pub fn project_delete(id: String) -> Result<(), String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    let root = root()?;
    crate::project_canvas::require_no_children(&root, &id)?;
    storage::delete_project(&root, &id)
}

#[tauri::command]
pub fn project_rename(id: String, name: String) -> Result<storage::ProjectMeta, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    storage::rename_project(&root()?, &id, &name)
}

// ───────────────── 白板（M1-5） ─────────────────

#[tauri::command]
pub fn boards_list(project_id: String) -> Result<Vec<storage::BoardMeta>, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    Ok(storage::read_project(&root()?, &project_id)?.boards)
}

#[tauri::command]
pub fn board_create(project_id: String, name: String) -> Result<storage::BoardMeta, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    storage::create_board(&root()?, &project_id, &name)
}

#[tauri::command]
pub fn board_load(project_id: String, board_id: String, expected_scope: Option<String>) -> Result<serde_json::Value, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    let root = root()?;
    if let Some(scope) = expected_scope {
        crate::board_operations::ensure_scope(&root, &scope)?;
    }
    board_snapshot(&root, &project_id, &board_id)
}

pub(crate) fn board_snapshot(root: &std::path::Path, project_id: &str, board_id: &str) -> Result<serde_json::Value, String> {
    let board = storage::load_board(root, project_id, board_id)?;
    crate::markdown_board::validate(&board)?;
    let mut value = serde_json::to_value(board).map_err(|e| e.to_string())?;
    value["_disk_revision"] = serde_json::Value::String(crate::sync::board_revision(root, project_id, board_id)?);
    Ok(value)
}

#[tauri::command]
pub fn board_save(board: storage::BoardFile, expected_revision: String) -> Result<String, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    let root = root()?;
    if crate::sync::board_revision(&root, &board.project_id, &board.id)? != expected_revision {
        return Err("白板已由另一个窗口或同步更新；当前编辑未覆盖磁盘，请先保留内容再重新打开白板".into());
    }
    crate::workspace_editing::save_board(&root, &board)?;
    crate::sync::board_revision(&root, &board.project_id, &board.id)
}

#[tauri::command]
pub fn board_delete(project_id: String, board_id: String) -> Result<(), String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    storage::delete_board(&root()?, &project_id, &board_id)
}

#[tauri::command]
pub fn board_rename(
    project_id: String,
    board_id: String,
    name: String,
) -> Result<serde_json::Value, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    let root = root()?;
    storage::rename_board(&root, &project_id, &board_id, &name)?;
    // Return content and its revision together while still holding the IO lock.
    board_snapshot(&root, &project_id, &board_id)
}


// ───────────────── 文档（M4） ─────────────────

#[tauri::command]
pub fn docs_list(project_id: String, board_id: String) -> Result<Vec<storage::DocRef>, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    storage::list_docs(&root()?, &project_id, &board_id)
}

#[tauri::command]
pub fn doc_import(
    project_id: String,
    board_id: String,
    src_path: String,
) -> Result<storage::DocRef, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    storage::import_doc(&root()?, &project_id, &board_id, &src_path)
}

#[tauri::command]
pub fn doc_write(
    project_id: String,
    board_id: String,
    title: String,
    content: String,
) -> Result<storage::DocRef, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    storage::write_doc(&root()?, &project_id, &board_id, &title, &content)
}

#[tauri::command]
pub fn doc_read(project_id: String, board_id: String, path: String, expected_scope: Option<String>) -> Result<String, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    let root=root()?;
    if let Some(expected)=expected_scope { crate::board_operations::ensure_scope(&root,&expected)?; }
    Ok(crate::documents::read_payload(&root, &project_id, &board_id, &path)?.markdown)
}

#[tauri::command]
pub fn doc_delete(project_id: String, board_id: String, path: String) -> Result<(), String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    storage::delete_doc(&root()?, &project_id, &board_id, &path)
}

// ───────────────── AI 对话历史持久化（M5） ─────────────────

#[tauri::command]
pub fn chats_read(project_id: String, board_id: String, expected_scope:Option<String>) -> Result<serde_json::Value, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    let root=root()?;
    if let Some(expected)=expected_scope { crate::board_operations::ensure_scope(&root,&expected)?; }
    Ok(serde_json::json!({"content":storage::read_chats(&root,&project_id,&board_id)?,"revision":crate::sync::chats_revision(&root,&project_id,&board_id)?,"scope":crate::board_operations::scope(&root)?}))
}

#[tauri::command]
pub fn chats_write(project_id: String, board_id: String, content: String, expected_revision:String) -> Result<String, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    let root=root()?;
    crate::chat_history::ensure_content_live(&root,&project_id,&board_id,&content)?;
    if crate::sync::chats_revision(&root,&project_id,&board_id)?!=expected_revision{return Err("对话已由另一设备更新，当前消息仍保留在窗口中，请保存为文档后重新打开对话".into());}
    storage::write_chats(&root,&project_id,&board_id,&content)?;
    crate::sync::chats_revision(&root,&project_id,&board_id)
}

// ───────────────── API Key 安全存储（M5-7，OS 凭据库加密） ─────────────────

#[tauri::command]
pub async fn secret_set(account: String, secret: String, storage: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || secrets::set_stored(&account, &secret, storage.as_deref()))
        .await.map_err(|_| "凭据操作未完成".to_string())?
}

#[tauri::command]
pub async fn secret_get(account: String, storage: Option<String>) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || secrets::get_stored(&account, storage.as_deref()))
        .await.map_err(|_| "凭据操作未完成".to_string())?
}

#[tauri::command]
pub async fn secret_delete(account: String, storage: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || secrets::delete_stored(&account, storage.as_deref()))
        .await.map_err(|_| "凭据操作未完成".to_string())?
}

/// Does not return plaintext, but may require OS authorization on first access.
/// Opening the UI uses profile metadata, never this credential-reading command.
#[tauri::command]
pub async fn secret_has(account: String, storage: Option<String>) -> Result<bool, String> {
    Ok(secret_get(account, storage).await?.is_some())
}

// ───────────────── 全局搜索（M6-6，跨白板全文检索） ─────────────────

#[tauri::command]
pub fn search_all(query: String) -> Result<Vec<storage::SearchHit>, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    storage::search_all(&root()?, &query)
}

// ───────────────── 导出（M6-7，写入白板 exports/ 目录） ─────────────────

#[tauri::command]
pub fn export_text(
    project_id: String,
    board_id: String,
    filename: String,
    content: String,
) -> Result<String, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    storage::export_text(&root()?, &project_id, &board_id, &filename, &content)
}

#[tauri::command]
pub fn export_binary(
    project_id: String,
    board_id: String,
    filename: String,
    b64: String,
) -> Result<String, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    storage::export_binary_b64(&root()?, &project_id, &board_id, &filename, &b64)
}


// ───────────────── 快照与恢复（M6-8，白板 .snapshots/） ─────────────────

#[tauri::command]
pub fn snapshot_list(
    project_id: String,
    board_id: String,
) -> Result<Vec<storage::SnapshotMeta>, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    storage::list_snapshots(&root()?, &project_id, &board_id)
}

/// 手动/自动为当前白板存快照。backup=true 标记为「恢复前保险」。
#[tauri::command]
pub fn snapshot_create(
    project_id: String,
    board_id: String,
    backup: Option<bool>,
) -> Result<Option<String>, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    storage::snapshot_board(&root()?, &project_id, &board_id, backup.unwrap_or(false))
}

#[tauri::command]
pub fn snapshot_restore(
    project_id: String,
    board_id: String,
    file: String,
) -> Result<storage::BoardFile, String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    storage::restore_snapshot(&root()?, &project_id, &board_id, &file)
}

#[tauri::command]
pub fn snapshot_delete(
    project_id: String,
    board_id: String,
    file: String,
) -> Result<(), String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    storage::delete_snapshot(&root()?, &project_id, &board_id, &file)
}

// ───────────────── 用系统默认程序打开文档（O-4，M5/M6） ─────────────────

/// 用操作系统默认程序打开白板 docs/ 下的某个文件（如 PDF）。
/// 路径先经 storage 校验，避免任意路径穿越；不依赖额外插件，用系统命令拉起。
#[tauri::command]
pub fn open_doc_external(
    project_id: String,
    board_id: String,
    path: String,
    expected_scope:Option<String>,
) -> Result<(), String> {
    let _io_guard = crate::sync::IO_LOCK.lock().map_err(|e| e.to_string())?;
    let root=root()?;if let Some(scope)=expected_scope{crate::board_operations::ensure_scope(&root,&scope)?;}
    let p = crate::documents::doc_path(&root, &project_id, &board_id, &path)?;
    if !p.is_file(){return Err("原始文档不存在".into());}
    if !p.extension().and_then(|s|s.to_str()).is_some_and(|s|matches!(s.to_lowercase().as_str(),"pdf"|"md"|"markdown")){return Err("只能用系统阅读器打开 PDF 或 Markdown".into());}
    open_path_os(&p)
}

#[cfg(target_os = "windows")]
pub(crate) fn open_path_os(p: &std::path::Path) -> Result<(), String> {
    // 用 explorer 打开，避免 cmd start 的引号/转义问题
    std::process::Command::new("explorer")
        .arg(p)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("打开失败: {e}"))
}

#[cfg(target_os = "macos")]
pub(crate) fn open_path_os(p: &std::path::Path) -> Result<(), String> {
    std::process::Command::new("open")
        .arg(p)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("打开失败: {e}"))
}

#[cfg(all(unix, not(target_os = "macos")))]
pub(crate) fn open_path_os(p: &std::path::Path) -> Result<(), String> {
    std::process::Command::new("xdg-open")
        .arg(p)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("打开失败: {e}"))
}
