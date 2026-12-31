mod commands;
mod chat_generation;
mod chat_history;
mod ai;
mod ai_node;
mod config;
mod secrets;
mod local_credentials;
mod storage;
mod project_canvas;
mod documents;
mod workspace_editing;
mod markdown_board;
mod markdown_bridge;
mod pocket;
mod text_relay;
mod workspace_ai;
mod portable_documents;
mod library_package;
#[cfg(test)]
mod library_package_tests;
mod sync;
mod knowledge;
mod model_catalog;
mod board_operations;
mod board_layout;
mod conversation_import;
mod share_reader;
#[cfg(test)]
mod native_acl_tests;
#[cfg(test)]
mod documents_tests;

/// 应用原生窗口材质（仅 macOS）：
/// - macOS 26+：Apple 原生 Liquid Glass（NSGlassEffectView）；
/// - 更旧的 macOS：回退到 Vibrancy（NSVisualEffectView 毛玻璃）。
///
/// Windows/Linux 刻意不使用原生材质：Win11 的 Mica 只会取桌面壁纸色、且聚焦/失焦
/// 变色，整窗观感不佳（详见 ADR-019）。这些平台走前端纯实色主题，稳定干净。
#[cfg(target_os = "macos")]
fn apply_native_material(window: &tauri::WebviewWindow) {
    use window_vibrancy::{
        apply_liquid_glass, apply_vibrancy, LiquidGlassOptions, NSGlassEffectViewStyle,
        NSVisualEffectMaterial,
    };
    // 圆角需与前端 .board-surface 的 border-radius 一致（10px），否则背后这层原生
    // 玻璃材质仍是方角，会从窗口圆角缺口露出直角。
    const CORNER_RADIUS: f64 = 10.0;
    let opts = LiquidGlassOptions::new(NSGlassEffectViewStyle::Regular).radius(CORNER_RADIUS);
    if apply_liquid_glass(window, opts).is_err() {
        let _ = apply_vibrancy(
            window,
            NSVisualEffectMaterial::UnderWindowBackground,
            None,
            Some(CORNER_RADIUS),
        );
    }
}

#[cfg(target_os = "macos")]
pub(crate) struct MacTitlebarHeight(pub f64);

#[cfg(target_os = "macos")]
fn configure_mac_titlebar(handle: &tauri::WebviewWindow) -> Option<MacTitlebarHeight> {
    use objc2_app_kit::{NSTitlebarSeparatorStyle, NSToolbar, NSWindow, NSWindowButton, NSWindowToolbarStyle};
    use objc2_foundation::{MainThreadMarker, NSPoint};

    let main = MainThreadMarker::new()?;
    let raw = handle.ns_window().ok()?;
    // The Tauri handle owns this NSWindow, and setup runs on the AppKit thread.
    let window = unsafe { raw.cast::<NSWindow>().as_ref() }?;
    // Let AppKit position the traffic lights and their hover area together.
    let toolbar = NSToolbar::new(main);
    window.setToolbar(Some(&toolbar));
    window.setToolbarStyle(NSWindowToolbarStyle::Unified);
    window.setTitlebarSeparatorStyle(NSTitlebarSeparatorStyle::None);

    let button = window.standardWindowButton(NSWindowButton::CloseButton)?;
    let bounds = button.bounds();
    let button_center = NSPoint::new(0.0, bounds.origin.y + bounds.size.height / 2.0);
    let center = button.convertPoint_toView(button_center, None);
    let height = 2.0 * (window.frame().size.height - center.y);
    (height.is_finite() && height > 0.0).then_some(MacTitlebarHeight(height))
}

#[cfg(target_os = "macos")]
fn update_mac_fullscreen_toolbar(handle: &tauri::Window) {
    use objc2_app_kit::{NSWindow, NSWindowStyleMask};

    let window = handle.clone();
    let _ = handle.run_on_main_thread(move || {
        let Ok(raw) = window.ns_window() else {
            return;
        };
        // Like setup, this uses the AppKit handle only on its main thread.
        let Some(window) = (unsafe { raw.cast::<NSWindow>().as_ref() }) else {
            return;
        };
        if let Some(toolbar) = window.toolbar() {
            let visible = !window.styleMask().contains(NSWindowStyleMask::FullScreen);
            if toolbar.isVisible() != visible {
                toolbar.setVisible(visible);
            }
        }
    });
}

/// 供前端调用：给「当前调用的窗口」应用 macOS 原生材质 + 圆角。
/// AI 窗 / 阅读窗在运行时由 JS 动态创建（decorations:false），需要它们创建后
/// 自行调用本命令，才能和主窗一样获得圆角与原生窗口阴影。非 macOS 为空操作。
#[tauri::command]
fn apply_window_corners(window: tauri::WebviewWindow) {
    #[cfg(target_os = "macos")]
    apply_native_material(&window);
    #[cfg(not(target_os = "macos"))]
    let _ = window;
}

/// The preview must set the native builder field directly. Config/JS window
/// options do not reliably carry an absolute data directory through Tauri.
#[cfg(feature = "isolated-preview")]
fn preview_webview_directory() -> Result<std::path::PathBuf, std::io::Error> {
    let exe = std::env::current_exe()?;
    let parent = exe.parent().ok_or_else(|| std::io::Error::other("预览程序目录无效"))?;
    let directory = parent.join(".preview").join("webview");
    std::fs::create_dir_all(&directory)?;
    Ok(directory)
}

#[tauri::command]
async fn preview_window_open(app: tauri::AppHandle, options: tauri::utils::config::WindowConfig) -> Result<(), String> {
    #[cfg(feature = "isolated-preview")]
    {
        let valid_url = match &options.url {
            tauri::WebviewUrl::App(path) => {
                let url = path.to_string_lossy();
                (options.label.starts_with("ai-") && url.starts_with("index.html?ai=1&"))
                    || (options.label.starts_with("reader-") && url.starts_with("index.html?reader=1&"))
            }
            _ => false,
        };
        if !valid_url { return Err("预览窗口仅允许本地阅读和对话页面".into()); }
        tauri::WebviewWindowBuilder::from_config(&app, &options)
            .map_err(|e| e.to_string())?
            .data_directory(preview_webview_directory().map_err(|e| e.to_string())?)
            .build().map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(feature = "isolated-preview"))]
    { let _ = (app, options); Err("仅隔离预览支持此命令".into()) }
}

// Keep one macro expansion: on macOS each expansion embeds the Info.plist symbol.
// Native ACL tests must use the same generated context as the shipping app.
pub(crate) fn application_context() -> tauri::Context<tauri::Wry> {
    tauri::generate_context!()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    use tauri::Manager;
    let context = application_context();
    #[cfg(feature = "isolated-preview")]
    let context = {
        let mut context = context;
        // Prevent even a transient default-profile WebView before setup runs.
        for window in &mut context.config_mut().app.windows { window.create = false; }
        context
    };
    let application=tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                chat_generation::release_owner(window.label());
            }
            #[cfg(target_os = "macos")]
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Resized(_)) {
                update_mac_fullscreen_toolbar(window);
            }

        })
        .setup(|_app| {
            #[cfg(feature = "isolated-preview")]
            {
                let options = _app.config().app.windows.iter().find(|w| w.label == "main")
                    .ok_or_else(|| std::io::Error::other("缺少预览主窗口配置"))?.clone();
                tauri::WebviewWindowBuilder::from_config(_app, &options)?
                    .data_directory(preview_webview_directory()?)
                    .build()?;
            }
            #[cfg(target_os = "macos")]
            {
                use tauri::Manager;
                if let Some(window) = _app.get_webview_window("main") {
                    apply_native_material(&window);
                    if let Some(height) = configure_mac_titlebar(&window) {
                        _app.manage(height);
                    }
                }
            }
            _app.manage(markdown_bridge::Bridge::start(_app.handle().clone()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            text_relay::relay_bootstrap,
            text_relay::relay_session,
            text_relay::relay_save,
            text_relay::relay_call,
            text_relay::relay_copy,
            documents::attachment_source,
            documents::attachment_attach,
            workspace_editing::document_update,
            markdown_board::markdown_board_import,
            markdown_board::markdown_board_edit,
            markdown_board::markdown_board_export,
            markdown_bridge::markdown_bridge_check,
            pocket::link::center::device_center,
            pocket::pocket_start,pocket::pocket_stop,pocket::pocket_status,
            markdown_bridge::markdown_bridge_inbox,
            markdown_bridge::markdown_bridge_status,
            markdown_bridge::markdown_bridge_send,
            markdown_bridge::review::markdown_bridge_review,
            markdown_bridge::review::markdown_bridge_apply_review,
            markdown_bridge::review::markdown_bridge_ignore_review,
            markdown_bridge::markdown_bridge_return,
            markdown_bridge::markdown_bridge_open_comparison,
            workspace_editing::document_import,
            workspace_editing::image_document,
            documents::document_payload,
            documents::document_asset_read,
            documents::document_export,
            portable_documents::board_package_export,
            portable_documents::board_package_import,
            library_package::library_package_export,
            library_package::library_package_restore,
            chat_generation::chat_generation_claim,
            chat_generation::chat_generation_release,
            chat_generation::chat_generation_validate,
            chat_history::chat_history_delete,
            chat_history::chat_history_restore,
            share_reader::conversation_share_html,
            share_reader::conversation_share_read,
            share_reader::conversation_share_cancel,
            conversation_import::conversation_import_context,
            conversation_import::conversation_import_apply,
            board_operations::board_write_policy_get,
            board_operations::board_write_policy_set,
            board_operations::board_operations_apply,
            board_operations::chat_document_attach,
            board_operations::chat_conversation_upsert,
            workspace_ai::workspace_ai_prepare,
            workspace_ai::workspace_ai_place_layout,
            workspace_ai::workspace_ai_apply,
            workspace_ai::workspace_ai_discard,
            workspace_ai::workspace_ai_latest,
            workspace_ai::workspace_ai_undo,
            workspace_ai::read::workspace_ai_read,
            board_operations::board_backups_list,
            board_operations::board_backup_restore,
            board_operations::doc_export_markdown,
            board_operations::chat_transcript_export,
            model_catalog::model_catalog_load,
            model_catalog::model_catalog_apply,
            model_catalog::model_catalog_rollback,
            model_catalog::model_catalog_web_read,
            model_catalog::model_catalog_search,
            model_catalog::ai_connection_test,
            sync::sync_settings_get,
            sync::sync_settings_set,
            sync::sync_snapshot,
            knowledge::knowledge_load,
            knowledge::knowledge_save,
            knowledge::knowledge_export,
            knowledge::knowledge_import_read,
            sync::reading_position_get,
            sync::reading_position_set,
            sync::sync_apply,
            sync::sync_http,
            sync::chat_capture,
            commands::get_app_info,
            commands::config_get,
            commands::config_set_storage_root,
            commands::projects_list,
            commands::project_create,
            commands::project_delete,
            commands::project_rename,
            project_canvas::project_canvas_read,
            project_canvas::project_canvas_place,
            project_canvas::project_canvas_move,
            project_canvas::project_canvas_relate,
            project_canvas::project_canvas_label,
            project_canvas::project_canvas_bend,
            project_canvas::project_canvas_pin,
            project_canvas::tags::project_canvas_tags,
            project_canvas::covers::project_canvas_cover,
            commands::boards_list,
            commands::board_create,
            commands::board_load,
            commands::board_save,
            commands::board_delete,
            commands::board_rename,
            commands::docs_list,
            commands::doc_import,
            commands::doc_write,
            commands::doc_read,
            commands::doc_delete,
            commands::open_doc_external,
            commands::chats_read,
            commands::chats_write,
            commands::secret_set,
            commands::secret_get,
            commands::secret_delete,
            commands::secret_has,
            commands::search_all,
            commands::export_text,
            commands::export_binary,
            commands::snapshot_list,
            commands::snapshot_create,
            commands::snapshot_restore,
            commands::snapshot_delete,
            ai::ai_chat_stream,
            ai::ai_cancel,
            apply_window_corners,
            preview_window_open,
        ])
        .build(context)
        .expect("failed to launch Lumen");
    let mut quitting=false;
    application.run(move |app,event|match event {
        // Cmd+Q must use the same async save/close guards as the window's close button.
        tauri::RunEvent::ExitRequested{api,code,..} if code.is_none()||code==Some(0) => {
            let windows=app.webview_windows();
            if !windows.is_empty(){api.prevent_exit();quitting=true;for window in windows.values(){let _=window.close();}}
        }
        tauri::RunEvent::WindowEvent{event:tauri::WindowEvent::Destroyed,..} if quitting&&app.webview_windows().is_empty()=>app.exit(0),
        _=>{}
    });
}
