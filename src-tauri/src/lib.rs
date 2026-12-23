mod codex;
mod codex_window;
mod diary;
mod models;
mod storage;

use std::sync::{Arc, OnceLock};

use codex::CodexManager;
use codex_window::CodexWindowInfo;
use models::{
    AppSettings, AppSnapshot, CodexCliInfo, CodexCliUpdateInfo, CodexCliUpdateResult, DiaryEntry,
    FeedbackReceipt, FeedbackRequest,
};
use storage::Storage;
use tauri::{Manager, State};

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
async fn inspect_codex_window(state: State<'_, CodexState>) -> Result<CodexWindowInfo, String> {
    let settings = state.get()?.chat_settings();
    codex_window::inspect(!settings.local_only, None, settings.local_session).await
}

#[tauri::command]
async fn open_codex_context_permissions() -> Result<(), String> {
    codex_window::open_context_permissions().await
}

#[tauri::command]
async fn reveal_current_app() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let executable = std::env::current_exe().map_err(|error| error.to_string())?;
        let bundle = executable
            .ancestors()
            .find(|path| path.extension().is_some_and(|ext| ext == "app"))
            .ok_or("当前运行的是开发程序，请在系统设置中允许系统提示的启动程序。")?;
        let status = tokio::process::Command::new("/usr/bin/open")
            .arg("-R")
            .arg(bundle)
            .status()
            .await
            .map_err(|error| format!("无法打开访达：{error}"))?;
        if !status.success() {
            return Err(format!("请在访达中找到 {}", bundle.display()));
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    Err("仅 macOS 支持在访达中显示应用。".into())
}

#[tauri::command]
async fn arm_codex_overlay(
    app: tauri::AppHandle,
    kind: String,
    target: CodexWindowInfo,
) -> Result<CodexWindowInfo, String> {
    codex_window::arm_overlay(&app, &kind, &target)
}

#[tauri::command]
async fn record_desktop_feedback(
    state: State<'_, CodexState>,
    feedback: FeedbackRequest,
    target: Option<CodexWindowInfo>,
) -> Result<FeedbackReceipt, String> {
    let manager = state.get()?;
    let save_local = || -> Result<FeedbackReceipt, String> {
        Ok(FeedbackReceipt {
            delivery: "local".into(),
            thread_id: manager.record_local(&feedback)?,
            turn_id: None,
            diary_queued: false,
            context_warning: None,
        })
    };
    let settings = manager.chat_settings();
    if feedback.local_only || settings.local_only {
        return save_local();
    }
    let before = match codex_window::inspect(true, target.as_ref(), settings.local_session).await {
        Ok(info) if info.ok && info.found => info,
        _ => return save_local(),
    };
    let delivery = "silent";
    manager.queue_desktop_reflection(&feedback, delivery, before.context)?;
    Ok(FeedbackReceipt {
        delivery: delivery.to_owned(),
        thread_id: format!("desktop-window-{}", before.process_id),
        turn_id: None,
        diary_queued: true,
        context_warning: before.context_warning,
    })
}

#[tauri::command]
fn set_main_window_mode(app: tauri::AppHandle, mode: String) -> Result<(), String> {
    codex_window::set_main_window_mode(&app, &mode)
}

#[tauri::command]
fn hide_codex_overlay(app: tauri::AppHandle) -> Result<(), String> {
    let overlay = app
        .get_webview_window("overlay")
        .ok_or_else(|| "透明覆盖窗口不存在".to_owned())?;
    overlay
        .hide()
        .map_err(|error| format!("无法关闭透明覆盖窗口：{error}"))
}

#[tauri::command]
async fn get_app_snapshot(state: State<'_, CodexState>) -> Result<AppSnapshot, String> {
    let manager = state.get()?;
    manager.app_snapshot().await
}

#[tauri::command]
async fn save_settings(
    state: State<'_, CodexState>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    let manager = state.get()?;
    manager.save_settings(settings).await
}

#[tauri::command]
async fn inspect_codex_cli(state: State<'_, CodexState>) -> Result<CodexCliInfo, String> {
    let manager = state.get()?;
    Ok(manager.codex_cli_info().await)
}

#[tauri::command]
fn forget_diary_memory(state: State<'_, CodexState>) -> Result<(), String> {
    state.get()?.forget_diary_memory()
}

#[tauri::command]
fn list_diaries(state: State<'_, CodexState>) -> Result<Vec<DiaryEntry>, String> {
    Ok(state.get()?.list_diaries())
}

#[tauri::command]
async fn retry_failed_diaries(state: State<'_, CodexState>) -> Result<usize, String> {
    state.get()?.retry_failed_reflections()
}

#[tauri::command]
async fn check_codex_cli_update(
    state: State<'_, CodexState>,
    force: bool,
) -> Result<CodexCliUpdateInfo, String> {
    Ok(state.get()?.check_cli_update(force).await)
}

#[tauri::command]
async fn update_codex_cli(
    state: State<'_, CodexState>,
    path: String,
    version: String,
) -> Result<CodexCliUpdateResult, String> {
    state.get()?.update_cli(&path, &version).await
}

#[cfg(target_os = "macos")]
fn setup_macos_menu(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{MenuItem, MenuItemKind, PredefinedMenuItem};
    use tauri::Emitter;

    if let Some(menu) = app.menu() {
        if let Some(MenuItemKind::Submenu(app_menu)) = menu.items()?.first() {
            let settings = MenuItem::with_id(app, "settings", "设置…", true, Some("Cmd+,"))?;
            app_menu.insert_items(&[&settings, &PredefinedMenuItem::separator(app)?], 2)?;
        }
    }
    app.on_menu_event(|app, event| {
        if event.id() == "settings" {
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.unminimize();
                let _ = main.set_focus();
                let _ = main.emit("open-settings", ());
            }
        }
    });
    Ok(())
}

pub fn run() {
    let context = tauri::generate_context!();
    #[cfg(target_os = "macos")]
    let context = {
        let mut context = context;
        let main = context
            .config_mut()
            .app
            .windows
            .iter_mut()
            .find(|window| window.label == "main")
            .expect("缺少主窗口配置");
        main.decorations = true;
        main.title_bar_style = tauri::TitleBarStyle::Overlay;
        main.hidden_title = true;
        main.background_color = Some(tauri::utils::config::Color(23, 61, 51, 255));
        main.height = 360.0;
        context
    };

    tauri::Builder::default()
        .manage(CodexState::default())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            setup_macos_menu(app)?;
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
            get_app_snapshot,
            inspect_codex_window,
            open_codex_context_permissions,
            reveal_current_app,
            arm_codex_overlay,
            record_desktop_feedback,
            set_main_window_mode,
            hide_codex_overlay,
            save_settings,
            inspect_codex_cli,
            list_diaries,
            forget_diary_memory,
            retry_failed_diaries,
            check_codex_cli_update,
            update_codex_cli
        ])
        .run(context)
        .expect("error while running VibeKarma");
}
