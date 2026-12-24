use std::path::{Path, PathBuf};
use tauri::{Manager, WebviewWindow};

pub fn configure(context: &mut tauri::Context<tauri::Wry>) {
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
}

pub fn setup_menu(app: &tauri::App) -> tauri::Result<()> {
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

pub fn set_title_bar(window: &WebviewWindow, mode: &str) -> Result<(), String> {
    let style = if mode == "diary" {
        tauri::TitleBarStyle::Transparent
    } else {
        tauri::TitleBarStyle::Overlay
    };
    window
        .set_title_bar_style(style)
        .map_err(|error| format!("无法调整标题栏：{error}"))
}

fn app_bundle(executable: &Path) -> Option<&Path> {
    let directory = executable.parent()?;
    let bundle = directory.parent()?.parent()?;
    (directory.ends_with("Contents/MacOS") && bundle.extension()?.eq_ignore_ascii_case("app"))
        .then_some(bundle)
}

fn current_app_bundle() -> Result<Option<PathBuf>, String> {
    let executable = std::env::current_exe().map_err(|error| error.to_string())?;
    Ok(app_bundle(&executable).map(Path::to_owned))
}

pub fn current_app_bundle_name() -> Result<Option<String>, String> {
    let bundle = current_app_bundle()?;
    Ok(bundle
        .as_deref()
        .and_then(Path::file_stem)
        .map(|name| name.to_string_lossy().into_owned()))
}

pub async fn reveal_current_app() -> Result<(), String> {
    let bundle = current_app_bundle()?.ok_or("请从打包好的 .app 启动，再定位当前应用。")?;
    let status = tokio::process::Command::new("/usr/bin/open")
        .arg("-R")
        .arg(&bundle)
        .status()
        .await
        .map_err(|error| format!("无法打开访达：{error}"))?;
    if !status.success() {
        return Err(format!("请在访达中找到 {}", bundle.display()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn distinguishes_app_bundles_from_standalone_dev_processes() {
        let bundle = Path::new("/tmp/VibeKarma Test.app");
        let executable = bundle.join("Contents/MacOS/vibekarma");
        assert_eq!(app_bundle(&executable), Some(bundle));
        assert_eq!(app_bundle(Path::new("/tmp/target/debug/vibekarma")), None);
    }
}
