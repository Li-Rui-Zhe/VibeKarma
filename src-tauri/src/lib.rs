mod app_update;
#[cfg(test)]
mod bindings;
mod codex;
mod codex_window;
mod diary;
#[cfg(target_os = "macos")]
mod macos;
mod models;
mod storage;

use std::sync::{Arc, OnceLock};

use codex::CodexManager;
use codex_window::CodexWindowInfo;
use models::{
    AppSettings, AppSnapshot, CodexCliInfo, CodexCliUpdateInfo, CodexCliUpdateResult, DiaryUpdate,
    FeedbackDelivery, FeedbackReceipt, FeedbackRequest, SavedSettings,
};
use storage::Storage;
use tauri::{
    ipc::{Channel, JavaScriptChannelId},
    Manager, State, Webview,
};

#[derive(Default)]
struct CodexState {
    manager: OnceLock<Arc<CodexManager>>,
}

impl CodexState {
    fn get(&self) -> Result<Arc<CodexManager>, String> {
        self.manager
            .get()
            .cloned()
            .ok_or_else(|| "VibeKarma 正在初始化，请稍后重新检测。".to_owned())
    }
}

#[tauri::command]
async fn inspect_codex_window(
    state: State<'_, CodexState>,
    check_context: bool,
) -> Result<CodexWindowInfo, String> {
    if !check_context {
        return codex_window::inspect(false, None, false).await;
    }
    let settings = state.get()?.chat_settings();
    codex_window::inspect(settings.reads_chat(), None, settings.local_session).await
}

#[tauri::command]
async fn open_codex_context_permissions() -> Result<(), String> {
    codex_window::open_context_permissions().await
}

#[tauri::command]
fn current_app_bundle_name() -> Result<Option<String>, String> {
    #[cfg(target_os = "macos")]
    return macos::current_app_bundle_name();
    #[cfg(not(target_os = "macos"))]
    Ok(None)
}

#[tauri::command]
async fn reveal_current_app() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        macos::reveal_current_app().await
    }
    #[cfg(not(target_os = "macos"))]
    Err("仅 macOS 支持在访达中显示应用。".into())
}

#[tauri::command]
async fn arm_codex_overlay(
    app: tauri::AppHandle,
    kind: String,
    state: State<'_, CodexState>,
    target: CodexWindowInfo,
    local_only: bool,
) -> Result<CodexWindowInfo, String> {
    let settings = state.get()?.chat_settings();
    let match_session = !local_only && settings.reads_chat() && settings.local_session;
    codex_window::arm_overlay(&app, &kind, target, match_session).await
}

#[tauri::command]
async fn record_desktop_feedback(
    state: State<'_, CodexState>,
    feedback: FeedbackRequest,
    target: Option<CodexWindowInfo>,
) -> Result<FeedbackReceipt, String> {
    let manager = state.get()?;
    let save_local = || -> Result<FeedbackReceipt, String> {
        let diary = manager.record_local(&feedback)?;
        Ok(FeedbackReceipt {
            delivery: FeedbackDelivery::Local,
            thread_id: diary.id.clone(),
            diary: Some(diary),
            turn_id: None,
            diary_queued: false,
            context_warning: None,
        })
    };
    let settings = manager.chat_settings();
    if feedback.local_only || settings.local_only {
        return save_local();
    }
    let before = match codex_window::inspect(
        settings.reads_chat(),
        target.as_ref(),
        settings.local_session,
    )
    .await
    {
        Ok(info) if info.ok && info.found => info,
        _ => return save_local(),
    };
    let delivery = FeedbackDelivery::Silent;
    if !manager
        .try_queue_desktop_reflection(&feedback, delivery, before.context)
        .await?
    {
        return save_local();
    }
    Ok(FeedbackReceipt {
        delivery,
        thread_id: format!("desktop-window-{}", before.process_id),
        turn_id: None,
        diary_queued: true,
        diary: None,
        context_warning: before.context_warning,
    })
}

#[tauri::command]
fn set_main_window_mode(app: tauri::AppHandle, mode: String) -> Result<(), String> {
    codex_window::set_main_window_mode(&app, &mode)
}

#[tauri::command]
fn finish_codex_overlay(
    app: tauri::AppHandle,
    id: u32,
    action: Option<serde_json::Value>,
) -> Result<(), String> {
    let overlay = app
        .get_webview_window("overlay")
        .ok_or_else(|| "透明覆盖窗口不存在".to_owned())?;
    codex_window::finish_overlay(&overlay, id, action)
}

#[tauri::command]
async fn get_app_snapshot(
    state: State<'_, CodexState>,
    on_diary: Channel<DiaryUpdate>,
) -> Result<AppSnapshot, String> {
    state.get()?.app_snapshot(on_diary)
}

#[tauri::command]
async fn save_settings(
    state: State<'_, CodexState>,
    settings: AppSettings,
    webview: Webview,
    on_update: Option<JavaScriptChannelId>,
) -> Result<SavedSettings, String> {
    let on_update = on_update.map(|id| id.channel_on(webview));
    state.get()?.save_settings(settings, on_update).await
}

#[tauri::command]
async fn inspect_codex_cli(
    state: State<'_, CodexState>,
    on_update: Channel<CodexCliUpdateInfo>,
    force: bool,
) -> Result<CodexCliInfo, String> {
    Ok(state.get()?.codex_cli_info(Some(on_update), force).await)
}

#[tauri::command]
fn forget_diary_memory(state: State<'_, CodexState>) -> Result<(), String> {
    state.get()?.forget_diary_memory()
}

#[tauri::command]
async fn retry_failed_diaries(state: State<'_, CodexState>) -> Result<usize, String> {
    state.get()?.retry_failed_reflections()
}

#[tauri::command]
async fn update_codex_cli(
    state: State<'_, CodexState>,
    path: String,
    version: String,
) -> Result<CodexCliUpdateResult, String> {
    state.get()?.update_cli(&path, &version).await
}

pub fn run() {
    let context = tauri::generate_context!();
    #[cfg(target_os = "macos")]
    let context = {
        let mut context = context;
        macos::configure(&mut context);
        context
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(CodexState::default())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            macos::setup_menu(app)?;
            let storage = Arc::new(
                Storage::for_app(app.path().app_data_dir()?).map_err(std::io::Error::other)?,
            );
            let manager = Arc::new(CodexManager::new(app.handle().clone(), storage));
            app.state::<CodexState>()
                .manager
                .set(manager)
                .map_err(|_| std::io::Error::other("CodexManager 已经初始化"))?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // The hidden overlay would otherwise keep the app alive after closing the main window.
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                if let Some(overlay) = window.get_webview_window("overlay") {
                    let _ = overlay.destroy();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            app_update::check_app_update,
            app_update::install_app_update,
            get_app_snapshot,
            inspect_codex_window,
            open_codex_context_permissions,
            current_app_bundle_name,
            reveal_current_app,
            arm_codex_overlay,
            codex_window::overlay_ready,
            record_desktop_feedback,
            set_main_window_mode,
            finish_codex_overlay,
            save_settings,
            inspect_codex_cli,
            forget_diary_memory,
            retry_failed_diaries,
            update_codex_cli
        ])
        .run(context)
        .expect("error while running VibeKarma");
}
