use serde::{Deserialize, Serialize};
use std::sync::Mutex;
#[cfg(any(target_os = "windows", target_os = "macos"))]
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Position, Size, WebviewWindow};
#[cfg(target_os = "macos")]
use tauri::{LogicalPosition, LogicalSize};
#[cfg(not(target_os = "macos"))]
use tauri::{PhysicalPosition, PhysicalSize};

#[cfg(any(target_os = "windows", target_os = "macos", test))]
mod context_reader;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(any(target_os = "windows", target_os = "macos"))]
mod session;
#[cfg(target_os = "macos")]
use macos as platform;
#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use self::windows as platform;

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "NativeCodexWindowInfo"))]
#[serde(rename_all = "camelCase")]
pub struct CodexWindowInfo {
    pub ok: bool,
    pub found: bool,
    #[serde(default)]
    pub handle: i64,
    #[serde(default)]
    pub process_id: u32,
    #[serde(default)]
    pub left: i32,
    #[serde(default)]
    pub top: i32,
    #[serde(default)]
    pub width: u32,
    #[serde(default)]
    pub height: u32,
    #[serde(skip)]
    pub context: String,
    #[serde(default)]
    pub context_warning: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_token: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub accessibility_granted: Option<bool>,
    pub error: Option<String>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct WindowBounds {
    left: i32,
    top: i32,
    width: u32,
    height: u32,
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
#[derive(Clone, Copy)]
struct WindowTarget {
    handle: i64,
    process_id: u32,
    bounds: WindowBounds,
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn accessibility_status() -> Option<bool> {
    #[cfg(target_os = "macos")]
    return Some(macos::accessibility_granted());
    #[cfg(target_os = "windows")]
    None
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
async fn find_window() -> Result<Option<WindowTarget>, String> {
    tauri::async_runtime::spawn_blocking(platform::find_window)
        .await
        .map_err(|error| format!("窗口检测异常：{error}"))?
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
enum SessionRequest {
    WindowOnly,
    Detect,
    Identify,
    Verify(String),
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
pub async fn inspect(
    read_context: bool,
    expected: Option<&CodexWindowInfo>,
    local_session: bool,
) -> Result<CodexWindowInfo, String> {
    let target = find_window().await?;
    let mut info = CodexWindowInfo {
        ok: true,
        accessibility_granted: accessibility_status(),
        ..Default::default()
    };
    let Some(target) = target else {
        info.error = Some("没有找到正在显示的 Codex 窗口".into());
        return Ok(info);
    };
    info.found = true;
    info.handle = target.handle;
    info.process_id = target.process_id;
    info.left = target.bounds.left;
    info.top = target.bounds.top;
    info.width = target.bounds.width;
    info.height = target.bounds.height;
    if expected.is_some_and(|old| old.handle != info.handle || old.process_id != info.process_id) {
        info.context_warning = Some("互动期间已切换 Codex 窗口，本次日记跳过聊天内容。".into());
    } else if read_context {
        let request = match (local_session, expected) {
            (true, None) => SessionRequest::Detect,
            (true, Some(old)) => old
                .session_token
                .clone()
                .map_or(SessionRequest::WindowOnly, SessionRequest::Verify),
            _ => SessionRequest::WindowOnly,
        };
        match read_window(target, info.accessibility_granted, request).await {
            Ok((text, token)) => {
                info.session_token = token;
                info.context = text;
            }
            Err(warning) => info.context_warning = Some(warning),
        }
    }
    Ok(info)
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
async fn read_window(
    target: WindowTarget,
    permission: Option<bool>,
    session_request: SessionRequest,
) -> Result<(String, Option<String>), String> {
    // Native accessibility calls can outlive the caller's timeout. Bound the
    // number of outstanding workers even for a non-responding provider.
    static READERS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    let permit = READERS
        .try_acquire()
        .map_err(|_| "正在读取 Codex 窗口，请稍后重新检测。")?;
    let task = tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let result = platform::read_context(target, permission, session_request)?;
        if platform::window_bounds(target.handle, target.process_id).is_none() {
            return Err("读取期间 Codex 窗口已变化，请重新检测。".to_owned());
        }
        Ok(result)
    });
    tokio::time::timeout(Duration::from_secs(5), task)
        .await
        .map_err(|_| "读取 Codex 聊天超时，请在界面加载完成后重新检测。")?
        .map_err(|error| format!("读取 Codex 聊天异常：{error}"))?
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub async fn inspect(
    _read_context: bool,
    _expected: Option<&CodexWindowInfo>,
    _local_session: bool,
) -> Result<CodexWindowInfo, String> {
    Ok(CodexWindowInfo {
        error: Some("当前系统暂不支持 Codex 窗口检测".to_owned()),
        ..Default::default()
    })
}

// A delayed callback from a previous gesture must never hide a newer one.
#[derive(Default)]
struct OverlayGeneration {
    id: u32,
    active: bool,
    ready: bool,
}

impl OverlayGeneration {
    fn begin(&mut self) -> Result<u32, String> {
        if self.active {
            return Err("互动正在进行中".to_owned());
        }
        self.id = self.id.wrapping_add(1);
        self.active = true;
        self.ready = false;
        Ok(self.id)
    }

    fn active(&self, id: u32) -> bool {
        self.active && self.id == id
    }

    fn acknowledge(&mut self, id: u32) {
        if self.active(id) {
            self.ready = true;
        }
    }

    fn finish(&mut self, id: u32) -> bool {
        if !self.active(id) {
            return false;
        }
        self.active = false;
        true
    }
}

static GENERATION: Mutex<OverlayGeneration> = Mutex::new(OverlayGeneration {
    id: 0,
    active: false,
    ready: false,
});

#[tauri::command]
pub fn overlay_ready(id: u32) {
    GENERATION.lock().unwrap().acknowledge(id);
}

pub fn finish_overlay(
    overlay: &WebviewWindow,
    id: u32,
    action: Option<serde_json::Value>,
) -> Result<(), String> {
    if !GENERATION.lock().unwrap().finish(id) {
        return Ok(());
    }
    // Hide before releasing the main window to start another gesture.
    let hidden = overlay.hide();
    if action.is_none() {
        let _ = overlay.emit_to("overlay", "overlay-reset", id);
    }
    overlay
        .emit_to("main", "overlay-finished", action)
        .map_err(|error| format!("无法通知主窗口：{error}"))?;
    hidden.map_err(|error| format!("无法关闭透明覆盖窗口：{error}"))
}

pub async fn arm_overlay(
    app: &AppHandle,
    kind: &str,
    mut target: CodexWindowInfo,
    match_session: bool,
) -> Result<CodexWindowInfo, String> {
    if !matches!(kind, "correction" | "reward") {
        return Err("未知的反馈方式".to_owned());
    }
    ensure_visible_window(&target)?;
    // A status check can be minutes old. Bind the gesture to the current
    // session before showing the overlay, without reading conversation text.
    target.session_token = None;
    target.context_warning = None;
    #[cfg(any(target_os = "windows", target_os = "macos"))]
    if match_session {
        let window = find_window()
            .await?
            .filter(|window| {
                window.handle == target.handle && window.process_id == target.process_id
            })
            .ok_or("Codex 窗口已切换，请重新操作。")?;
        match read_window(window, accessibility_status(), SessionRequest::Identify).await {
            Ok((_, token)) => target.session_token = token,
            Err(warning) => target.context_warning = Some(warning),
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let _ = match_session;
    let overlay = app
        .get_webview_window("overlay")
        .ok_or_else(|| "透明覆盖窗口不存在".to_owned())?;
    let bounds = current_window_bounds(&target)?;
    let id = GENERATION.lock().unwrap().begin()?;
    if let Err(error) = apply_overlay_bounds(&overlay, bounds) {
        GENERATION.lock().unwrap().finish(id);
        return Err(error);
    }
    target.left = bounds.left;
    target.top = bounds.top;
    target.width = bounds.width;
    target.height = bounds.height;
    let activate = || -> tauri::Result<()> {
        overlay.show()?;
        overlay.set_focus()?;
        // WebView2's keyboard focus is separate from its host HWND.
        #[cfg(target_os = "windows")]
        overlay.as_ref().set_focus()?;
        app.emit_to("overlay", "overlay-arm", (id, kind))
    };
    if let Err(error) = activate() {
        GENERATION.lock().unwrap().finish(id);
        let _ = overlay.hide();
        return Err(format!("无法启动互动效果：{error}"));
    }
    track_window_bounds(overlay, id, target.handle, target.process_id, bounds);
    Ok(target)
}

fn apply_overlay_bounds(overlay: &WebviewWindow, bounds: WindowBounds) -> Result<(), String> {
    // Core Graphics supplies logical points, Win32 supplies physical pixels.
    #[cfg(target_os = "macos")]
    let (position, size) = (
        Position::Logical(LogicalPosition::new(bounds.left.into(), bounds.top.into())),
        Size::Logical(LogicalSize::new(bounds.width.into(), bounds.height.into())),
    );
    #[cfg(not(target_os = "macos"))]
    let (position, size) = (
        Position::Physical(PhysicalPosition::new(bounds.left, bounds.top)),
        Size::Physical(PhysicalSize::new(bounds.width, bounds.height)),
    );
    // AppKit may move a window while resizing it to fit the screen.
    // Apply the target's top-left corner last, including when reusing an overlay.
    overlay
        .set_size(size)
        .map_err(|error| format!("无法调整覆盖窗口：{error}"))?;
    overlay
        .set_position(position)
        .map_err(|error| format!("无法对齐 Codex 窗口：{error}"))
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn overlay_bounds(overlay: &WebviewWindow) -> Option<WindowBounds> {
    let position = overlay.outer_position().ok()?;
    let size = overlay.outer_size().ok()?;
    #[cfg(target_os = "macos")]
    let (position, size) = {
        let scale = overlay.scale_factor().ok()?;
        (
            position.to_logical::<i32>(scale),
            size.to_logical::<u32>(scale),
        )
    };
    Some(WindowBounds {
        left: position.x,
        top: position.y,
        width: size.width,
        height: size.height,
    })
}

// Showing a window or changing monitor DPI can alter the overlay alone.
// Limit consecutive corrections if the OS clamps the frame.
#[cfg(any(target_os = "windows", target_os = "macos", test))]
#[derive(Default)]
struct AlignmentRetries(u8);

#[cfg(any(target_os = "windows", target_os = "macos", test))]
impl AlignmentRetries {
    fn needs_update(
        &mut self,
        target: WindowBounds,
        applied: WindowBounds,
        actual: impl FnOnce() -> Option<WindowBounds>,
    ) -> bool {
        if target != applied {
            self.0 = 0;
            return true;
        }
        match actual() {
            Some(frame) if frame == target => self.0 = 0,
            Some(_) if self.0 < 3 => {
                self.0 += 1;
                return true;
            }
            _ => {}
        }
        false
    }
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn track_window_bounds(
    overlay: WebviewWindow,
    generation: u32,
    handle: i64,
    process_id: u32,
    mut applied: WindowBounds,
) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(120)).await;
        let mut ticker = tokio::time::interval(Duration::from_millis(80));
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let started = tokio::time::Instant::now();
        let mut missing_polls = 0;
        let mut retries = AlignmentRetries::default();
        loop {
            ticker.tick().await;
            let ready = {
                let state = GENERATION.lock().unwrap();
                if !state.active(generation) {
                    break;
                }
                state.ready
            };
            // Tauri can deliver an event before the webview has registered its listener.
            if !ready && started.elapsed() >= Duration::from_secs(3) {
                let _ = finish_overlay(&overlay, generation, None);
                break;
            }
            let bounds = platform::window_bounds(handle, process_id)
                .filter(|_| overlay.is_visible().unwrap_or(false));
            let Some(bounds) = bounds else {
                // Allow brief transitions during minimize / monitor changes.
                missing_polls += 1;
                if missing_polls >= 3 {
                    let _ = finish_overlay(&overlay, generation, None);
                    break;
                }
                continue;
            };
            missing_polls = 0;
            if retries.needs_update(bounds, applied, || overlay_bounds(&overlay))
                && GENERATION.lock().unwrap().active(generation)
                && apply_overlay_bounds(&overlay, bounds).is_ok()
            {
                applied = bounds;
            }
        }
    });
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn track_window_bounds(
    _overlay: WebviewWindow,
    _generation: u32,
    _handle: i64,
    _process_id: u32,
    _applied: WindowBounds,
) {
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn current_window_bounds(info: &CodexWindowInfo) -> Result<WindowBounds, String> {
    platform::window_bounds(info.handle, info.process_id)
        .ok_or_else(|| "Codex 窗口已经关闭或发生变化，请重试".to_owned())
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn current_window_bounds(_info: &CodexWindowInfo) -> Result<WindowBounds, String> {
    Err("当前系统暂不支持 Codex 窗口跟随".to_owned())
}

pub fn set_main_window_mode(app: &AppHandle, mode: &str) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "主窗口不存在".to_owned())?;
    let (width, height) = match mode {
        "compact" => {
            let main = app
                .config()
                .app
                .windows
                .iter()
                .find(|w| w.label == "main")
                .ok_or_else(|| "缺少主窗口配置".to_owned())?;
            (main.width, main.height)
        }
        "diary" => (1000.0, 700.0),
        _ => return Err("未知的窗口模式".to_owned()),
    };
    #[cfg(target_os = "macos")]
    if window.is_fullscreen().map_err(|error| error.to_string())? {
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    crate::macos::set_title_bar(&window, mode)?;
    window
        .set_size(Size::Logical(tauri::LogicalSize::new(width, height)))
        .map_err(|error| format!("无法调整主窗口：{error}"))?;
    window
        .set_always_on_top(false)
        .map_err(|error| format!("无法调整窗口层级：{error}"))?;
    window
        .center()
        .map_err(|error| format!("无法居中主窗口：{error}"))
}

pub(crate) fn ensure_visible_window(info: &CodexWindowInfo) -> Result<(), String> {
    if !info.ok || !info.found {
        return Err(info
            .error
            .clone()
            .unwrap_or_else(|| "没有找到正在显示的 Codex 窗口".to_owned()));
    }
    Ok(())
}

pub async fn open_context_permissions() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        macos::open_context_permissions().await
    }
    #[cfg(not(target_os = "macos"))]
    Err("此授权入口仅适用于 macOS。".into())
}

#[cfg(test)]
mod tests {
    use super::CodexWindowInfo;

    #[test]
    fn stale_overlay_callbacks_cannot_close_the_next_gesture() {
        let mut generation = super::OverlayGeneration::default();
        let first = generation.begin().unwrap();
        assert!(generation.begin().is_err());
        assert!(generation.finish(first));
        assert!(!generation.finish(first));
        let next = generation.begin().unwrap();
        assert!(!generation.finish(first));
        generation.acknowledge(first);
        assert!(!generation.ready);
        generation.acknowledge(next);
        assert!(generation.ready);
        assert!(generation.active(next));
        assert!(generation.finish(next));
    }

    #[test]
    fn corrects_overlay_drift_even_when_codex_stays_still() {
        let target = super::WindowBounds {
            left: 47,
            top: 59,
            width: 1200,
            height: 800,
        };
        let shifted = super::WindowBounds { top: 12, ..target };
        let mut retries = super::AlignmentRetries::default();
        for _ in 0..3 {
            assert!(retries.needs_update(target, target, || Some(shifted)));
        }
        assert!(!retries.needs_update(target, target, || Some(shifted)));
        assert!(!retries.needs_update(target, target, || Some(target)));
        assert!(retries.needs_update(target, target, || Some(shifted)));
        assert!(retries.needs_update(shifted, target, || None));
    }

    fn visible_window() -> CodexWindowInfo {
        CodexWindowInfo {
            ok: true,
            found: true,
            handle: 1,
            process_id: 1,
            left: 0,
            top: 0,
            width: 1000,
            height: 700,
            context: String::new(),
            accessibility_granted: None,
            context_warning: None,
            session_token: None,
            error: None,
        }
    }

    #[test]
    fn silent_feedback_does_not_require_an_editor_or_empty_draft() {
        super::ensure_visible_window(&visible_window())
            .expect("silent feedback only needs a visible Codex window");
    }

    #[test]
    fn missing_context_warns_without_blocking_feedback_or_exposing_chat_text() {
        let mut info = visible_window();
        info.context = "聊天内容不应返回前端".into();
        info.context_warning = Some("请授权辅助功能".into());
        super::ensure_visible_window(&info).unwrap();
        let json = serde_json::to_value(&info).unwrap();
        assert_eq!(json["contextWarning"], "请授权辅助功能");
        assert!(json.get("context").is_none());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn cached_overlay_target_rejects_a_stale_window_handle() {
        let mut info = visible_window();
        info.handle = 0;
        assert!(super::current_window_bounds(&info).is_err());
    }

    #[test]
    fn tauri_runtime_can_spawn_without_a_thread_local_tokio_reactor() {
        let task = tauri::async_runtime::spawn(async { 42 });
        let value = tauri::async_runtime::block_on(task)
            .expect("Tauri's global runtime should execute work from a synchronous thread");
        assert_eq!(value, 42);
    }

    #[tokio::test]
    async fn stale_overlay_target_never_supplies_another_windows_chat() {
        let stale = CodexWindowInfo::default();
        let info = super::inspect(true, Some(&stale), false).await.unwrap();
        assert!(info.context.is_empty());
        if info.found {
            assert!(info.context_warning.unwrap().contains("切换"));
        }
    }

    #[tokio::test]
    async fn inspect_returns_structured_window_state() {
        let info = super::inspect(false, None, false)
            .await
            .expect("平台窗口检测应返回结构化结果");
        assert!(info.ok || info.error.is_some());
        assert!(info.context.is_empty());
        assert!(info.session_token.is_none());
        assert!(info.context_warning.is_none());
        if info.ok && info.found {
            let bounds = super::current_window_bounds(&info)
                .expect("the cached live Codex handle should resolve without another UI scan");
            assert!(bounds.width > 0 && bounds.height > 0);
        }
    }
}
