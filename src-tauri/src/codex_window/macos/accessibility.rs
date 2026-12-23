//! macOS AX access stays on a blocking worker and is limited to one matched window.
//! Only AXManualAccessibility is set (Electron's documented tree toggle); no UI
//! actions, clipboard access, typing or document edits are performed.
use std::{
    ffi::{c_int, c_void},
    ptr,
    time::Duration,
};

use super::super::context_reader::{
    self, ContextTree, NodeData, NodeKind, ReadBudget, MAX_CONTEXT_CHARS,
};
use super::super::{session, SessionRequest};
use super::{CGPoint, CGSize, WindowBounds, WindowTarget};

type CFRef = *const c_void;
type CFIndex = isize;
type AXError = i32;
const UTF8: u32 = 0x0800_0100;
const AX_SUCCESS: AXError = 0;
const AX_INVALID_UI_ELEMENT: AXError = -25202;
const AX_CANNOT_COMPLETE: AXError = -25204;
const AX_ATTRIBUTE_UNSUPPORTED: AXError = -25205;
const AX_NO_VALUE: AXError = -25212;
const AX_API_DISABLED: AXError = -25211;
const AX_POINT: u32 = 1;
const AX_SIZE: u32 = 2;
const PERMISSION_HELP: &str = "未获得读取聊天内容的辅助功能权限。请在系统设置 → 隐私与安全性 → 辅助功能中允许 VibeKarma，再重新检测；奖惩仍可使用。";

#[repr(C)]
struct CFRange {
    location: CFIndex,
    length: CFIndex,
}

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    static kCFBooleanTrue: CFRef;
    fn CFRelease(value: CFRef);
    fn CFRetain(value: CFRef) -> CFRef;
    fn CFGetTypeID(value: CFRef) -> usize;
    fn CFArrayGetTypeID() -> usize;
    fn CFStringGetTypeID() -> usize;
    fn CFBooleanGetTypeID() -> usize;
    fn CFBooleanGetValue(value: CFRef) -> u8;
    fn CFArrayGetCount(array: CFRef) -> CFIndex;
    fn CFArrayGetValueAtIndex(array: CFRef, index: CFIndex) -> CFRef;
    fn CFStringCreateWithBytes(
        allocator: CFRef,
        bytes: *const u8,
        count: CFIndex,
        encoding: u32,
        external: u8,
    ) -> CFRef;
    fn CFStringGetLength(string: CFRef) -> CFIndex;
    fn CFStringGetCharacters(string: CFRef, range: CFRange, buffer: *mut u16);
    fn CFDictionaryCreate(
        allocator: CFRef,
        keys: *const CFRef,
        values: *const CFRef,
        count: CFIndex,
        key_callbacks: CFRef,
        value_callbacks: CFRef,
    ) -> CFRef;
}

#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    static kAXTrustedCheckOptionPrompt: CFRef;
    fn AXIsProcessTrusted() -> u8;
    fn AXIsProcessTrustedWithOptions(options: CFRef) -> u8;
    fn AXUIElementCreateApplication(pid: c_int) -> CFRef;
    fn AXUIElementGetTypeID() -> usize;
    fn AXUIElementSetMessagingTimeout(element: CFRef, seconds: f32) -> AXError;
    fn AXUIElementCopyAttributeValue(
        element: CFRef,
        attribute: CFRef,
        value: *mut CFRef,
    ) -> AXError;
    fn AXUIElementGetAttributeValueCount(
        element: CFRef,
        attribute: CFRef,
        count: *mut CFIndex,
    ) -> AXError;
    fn AXUIElementCopyAttributeValues(
        element: CFRef,
        attribute: CFRef,
        index: CFIndex,
        max: CFIndex,
        values: *mut CFRef,
    ) -> AXError;
    fn AXUIElementSetAttributeValue(element: CFRef, attribute: CFRef, value: CFRef) -> AXError;
    fn AXValueGetTypeID() -> usize;
    fn AXValueGetType(value: CFRef) -> u32;
    fn AXValueGetValue(value: CFRef, kind: u32, result: *mut c_void) -> u8;
}

struct OwnedCF(CFRef);
impl OwnedCF {
    fn new(value: CFRef) -> Result<Self, String> {
        if value.is_null() {
            Err("macOS 未返回辅助功能对象，本次未读取聊天内容。".into())
        } else {
            Ok(Self(value))
        }
    }
}
impl Drop for OwnedCF {
    fn drop(&mut self) {
        unsafe { CFRelease(self.0) };
    }
}

fn cf_string(text: &str) -> Result<OwnedCF, String> {
    OwnedCF::new(unsafe {
        CFStringCreateWithBytes(ptr::null(), text.as_ptr(), text.len() as CFIndex, UTF8, 0)
    })
}

fn string_value(value: &OwnedCF, max_units: usize) -> Option<String> {
    unsafe {
        if CFGetTypeID(value.0) != CFStringGetTypeID() {
            return None;
        }
        let length = CFStringGetLength(value.0);
        let count = usize::try_from(length).ok()?.min(max_units);
        let mut units = vec![0_u16; count];
        CFStringGetCharacters(
            value.0,
            CFRange {
                location: length - count as CFIndex,
                length: count as CFIndex,
            },
            units.as_mut_ptr(),
        );
        Some(String::from_utf16_lossy(&units))
    }
}

const NOT_RESPONDING: &str = "Codex 暂未响应辅助功能请求，请等聊天加载完成后重新检测。";
const INVALID_ELEMENT: &str = "聊天界面已变化，请等内容加载完成后重新检测。";
const NO_MATCH: &str = "暂时无法匹配当前 Codex 窗口。请保持会话可见，应用会自动重试。";
const CHANGED: &str = "检测期间已切换 Codex 窗口，未读取其他窗口。";

fn ax_error(code: AXError) -> String {
    match code {
        AX_API_DISABLED => PERMISSION_HELP.into(),
        AX_CANNOT_COMPLETE => NOT_RESPONDING.into(),
        AX_INVALID_UI_ELEMENT => INVALID_ELEMENT.into(),
        _ => format!("Codex 聊天内容暂时无法读取（辅助功能错误 {code}）。请重新检测；本次日记将使用反馈原因和近期日记。"),
    }
}

/// This is only called by the user's explicit authorization button, never at startup.
pub(super) fn request_accessibility() -> Result<(), String> {
    unsafe {
        // Both keys and values are static framework constants, so null callbacks
        // are sufficient for this short-lived dictionary (nothing to retain).
        let key = kAXTrustedCheckOptionPrompt;
        let value = kCFBooleanTrue;
        let options = OwnedCF::new(CFDictionaryCreate(
            ptr::null(),
            &key,
            &value,
            1,
            ptr::null(),
            ptr::null(),
        ))?;
        let _ = AXIsProcessTrustedWithOptions(options.0);
    }
    Ok(())
}

struct AxReader;
impl AxReader {
    fn prepare(&self, node: &OwnedCF, budget: &ReadBudget) -> Result<(), String> {
        budget.check()?;
        // Apple specifies that the timeout applies only to this exact AX object,
        // not to its children or even other references to an equal object.
        let code = unsafe { AXUIElementSetMessagingTimeout(node.0, 0.15) };
        if code != AX_SUCCESS {
            return Err(ax_error(code));
        }
        Ok(())
    }

    fn attribute(
        &self,
        node: &OwnedCF,
        name: &str,
        budget: &ReadBudget,
    ) -> Result<Option<OwnedCF>, String> {
        self.prepare(node, budget)?;
        let attribute = cf_string(name)?;
        let mut value = ptr::null();
        let code = unsafe { AXUIElementCopyAttributeValue(node.0, attribute.0, &mut value) };
        if code == AX_SUCCESS {
            return OwnedCF::new(value).map(Some);
        }
        if !value.is_null() {
            drop(OwnedCF(value));
        }
        if matches!(code, AX_ATTRIBUTE_UNSUPPORTED | AX_NO_VALUE) {
            Ok(None)
        } else {
            Err(ax_error(code))
        }
    }

    fn text(
        &self,
        node: &OwnedCF,
        name: &str,
        max: usize,
        budget: &ReadBudget,
    ) -> Result<Option<String>, String> {
        Ok(self
            .attribute(node, name, budget)?
            .as_ref()
            .and_then(|value| string_value(value, max)))
    }

    fn hidden(&self, node: &OwnedCF, budget: &ReadBudget) -> Result<bool, String> {
        let value = self.attribute(node, "AXHidden", budget)?;
        Ok(value.is_some_and(|value| unsafe {
            CFGetTypeID(value.0) == CFBooleanGetTypeID() && CFBooleanGetValue(value.0) != 0
        }))
    }

    fn children(
        &self,
        node: &OwnedCF,
        name: &str,
        max: usize,
        budget: &ReadBudget,
    ) -> Result<Vec<OwnedCF>, String> {
        self.prepare(node, budget)?;
        let attribute = cf_string(name)?;
        let mut count = 0;
        let code = unsafe { AXUIElementGetAttributeValueCount(node.0, attribute.0, &mut count) };
        if matches!(code, AX_ATTRIBUTE_UNSUPPORTED | AX_NO_VALUE) {
            return Ok(vec![]);
        }
        if code != AX_SUCCESS {
            return Err(ax_error(code));
        }
        let count =
            usize::try_from(count).map_err(|_| "辅助功能返回无效的子节点数量".to_owned())?;
        if count > max {
            if name == "AXChildren" {
                let visible = self.children(node, "AXVisibleChildren", max, budget)?;
                if !visible.is_empty() {
                    return Ok(visible);
                }
            }
            return Err(
                "Codex 界面内容过多，未能完整读取；本次日记将使用反馈原因和近期日记。".into(),
            );
        }
        if count == 0 {
            return Ok(vec![]);
        }
        budget.check()?;
        let mut array = ptr::null();
        let code = unsafe {
            AXUIElementCopyAttributeValues(node.0, attribute.0, 0, count as CFIndex, &mut array)
        };
        if code != AX_SUCCESS {
            if !array.is_null() {
                drop(OwnedCF(array));
            }
            return Err(ax_error(code));
        }
        let array = OwnedCF::new(array)?;
        unsafe {
            if CFGetTypeID(array.0) != CFArrayGetTypeID() {
                return Err("辅助功能返回无效的子节点列表".into());
            }
            let actual = CFArrayGetCount(array.0);
            if actual < 0 || actual as usize > max {
                return Err("辅助功能返回过多子节点".into());
            }
            let mut nodes = Vec::new();
            for index in 0..actual {
                let element = CFArrayGetValueAtIndex(array.0, index);
                if element.is_null() || CFGetTypeID(element) != AXUIElementGetTypeID() {
                    continue;
                }
                nodes.push(OwnedCF::new(CFRetain(element))?);
            }
            Ok(nodes)
        }
    }

    fn window_frame(
        &self,
        node: &OwnedCF,
        budget: &ReadBudget,
    ) -> Result<Option<[f64; 4]>, String> {
        let position = self.attribute(node, "AXPosition", budget)?;
        let size = self.attribute(node, "AXSize", budget)?;
        let (Some(position), Some(size)) = (position, size) else {
            return Ok(None);
        };
        unsafe {
            if CFGetTypeID(position.0) != AXValueGetTypeID()
                || AXValueGetType(position.0) != AX_POINT
                || CFGetTypeID(size.0) != AXValueGetTypeID()
                || AXValueGetType(size.0) != AX_SIZE
            {
                return Ok(None);
            }
            let mut point = CGPoint::default();
            let mut size_value = CGSize::default();
            if AXValueGetValue(position.0, AX_POINT, (&mut point as *mut CGPoint).cast()) == 0
                || AXValueGetValue(size.0, AX_SIZE, (&mut size_value as *mut CGSize).cast()) == 0
            {
                return Ok(None);
            }
            Ok(Some([
                point.x,
                point.y,
                size_value.width,
                size_value.height,
            ]))
        }
    }
}

impl ContextTree for AxReader {
    type Node = OwnedCF;
    fn read(&self, node: &OwnedCF, budget: &ReadBudget) -> Result<NodeData<OwnedCF>, String> {
        let role = self.text(node, "AXRole", 128, budget)?.unwrap_or_default();
        let subrole = self
            .text(node, "AXSubrole", 128, budget)?
            .unwrap_or_default();
        let kind = context_reader::ax_kind(&role, &subrole, self.hidden(node, budget)?);
        let mut text = None;
        if kind == NodeKind::Text {
            for name in ["AXValue", "AXTitle", "AXDescription"] {
                text = self.text(node, name, MAX_CONTEXT_CHARS * 2, budget)?;
                if text.as_ref().is_some_and(|value| !value.trim().is_empty()) {
                    break;
                }
            }
        }
        let children =
            if kind == NodeKind::Skip || text.as_ref().is_some_and(|s| !s.trim().is_empty()) {
                Vec::new()
            } else if role == "AXScrollArea" || role == "AXList" {
                let visible =
                    self.children(node, "AXVisibleChildren", budget.remaining_nodes(), budget)?;
                if visible.is_empty() {
                    self.children(node, "AXChildren", budget.remaining_nodes(), budget)?
                } else {
                    visible
                }
            } else {
                self.children(node, "AXChildren", budget.remaining_nodes(), budget)?
            };
        Ok(NodeData {
            kind,
            text,
            children,
        })
    }
}

pub(super) fn accessibility_granted() -> bool {
    unsafe { AXIsProcessTrusted() != 0 }
}

pub(super) fn read_window_context(
    target: WindowTarget,
    accessibility_granted: bool,
    request: &SessionRequest,
    token: &mut Option<String>,
) -> Result<String, String> {
    if !accessibility_granted {
        return Err(PERMISSION_HELP.into());
    }
    let pid = c_int::try_from(target.process_id).map_err(|_| "Codex 进程编号无效".to_owned())?;
    let app = OwnedCF::new(unsafe { AXUIElementCreateApplication(pid) })?;
    let code = unsafe { AXUIElementSetMessagingTimeout(app.0, 0.15) };
    if code != AX_SUCCESS {
        return Err(ax_error(code));
    }
    let budget = ReadBudget::new();
    // Electron documents this attribute as the way a native accessibility client
    // exposes its web tree. Unsupported native apps can still expose AXStaticText.
    let manual = cf_string("AXManualAccessibility")?;
    let code = unsafe { AXUIElementSetAttributeValue(app.0, manual.0, kCFBooleanTrue) };
    if code != AX_SUCCESS {
        // Some ChatGPT builds reject Electron's toggle and initially expose
        // only empty groups. Prime the accessibility tree before retrying.
        // Discard both references without reading the focused element's value.
        let _ = AxReader.attribute(&app, "AXRole", &budget);
        let _ = AxReader.attribute(&app, "AXFocusedUIElement", &budget);
    }
    read_with_retries(
        target,
        budget,
        super::find_window,
        |bounds, budget| read_matched_window(&app, bounds, budget, request, token),
        std::thread::sleep,
    )
}

// Re-query geometry on every retry, without ever following a different window.
// All attempts share one deadline. No chat text survives a failed attempt.
fn read_with_retries(
    target: WindowTarget,
    budget: ReadBudget,
    mut find: impl FnMut() -> Result<Option<WindowTarget>, String>,
    mut read: impl FnMut(WindowBounds, ReadBudget) -> Result<String, String>,
    mut wait: impl FnMut(Duration),
) -> Result<String, String> {
    let current = |window: Option<WindowTarget>| {
        window
            .filter(|w| w.handle == target.handle && w.process_id == target.process_id)
            .ok_or_else(|| CHANGED.to_owned())
    };
    let mut bounds = target.bounds;
    let mut delays = [180, 420, 800].into_iter().map(Duration::from_millis);
    loop {
        budget.check()?;
        match read(bounds, budget.clone()) {
            Ok(text) => {
                current(find()?)?;
                budget.check()?;
                return Ok(text);
            }
            Err(error)
                if matches!(
                    error.as_str(),
                    context_reader::EMPTY_CONTEXT | NO_MATCH | INVALID_ELEMENT | NOT_RESPONDING
                ) =>
            {
                let Some(delay) = delays.next().filter(|delay| budget.can_wait(*delay)) else {
                    return Err(error);
                };
                wait(delay);
                bounds = current(find()?)?.bounds;
            }
            Err(error) => return Err(error),
        }
    }
}

fn sidebar_thread(reader: &AxReader, node: &OwnedCF, budget: &ReadBudget) -> Result<bool, String> {
    let Some(classes) = reader.attribute(node, "AXDOMClassList", budget)? else {
        return Ok(false);
    };
    let mut item = false;
    let mut thread = false;
    unsafe {
        if CFGetTypeID(classes.0) != CFArrayGetTypeID() {
            return Ok(false);
        }
        for i in 0..CFArrayGetCount(classes.0).min(128) {
            let value = OwnedCF::new(CFRetain(CFArrayGetValueAtIndex(classes.0, i)))?;
            if let Some(class) = string_value(&value, 256) {
                item |= class == "sidebar-item";
                // This class identifies a thread row, not its selection state.
                thread |= class.contains("sidebar-thread-selected");
            }
        }
    }
    Ok(item && thread)
}

fn title(reader: &AxReader, window: &OwnedCF, budget: &ReadBudget) -> Result<String, String> {
    reader
        .text(window, "AXTitle", 1025, budget)?
        .filter(|t| !t.trim().is_empty() && t.len() <= 1024)
        .ok_or_else(|| NO_MATCH.to_owned())
}

fn verify_title(
    reader: &AxReader,
    window: &OwnedCF,
    expected: &str,
    budget: &ReadBudget,
) -> Result<bool, String> {
    let mut stack = vec![(OwnedCF::new(unsafe { CFRetain(window.0) })?, 0)];
    let mut remaining = 2500usize;
    let (mut pages, mut rows) = (0, 0);
    while let Some((node, depth)) = stack.pop() {
        if depth > 50 || remaining == 0 || !budget.can_wait(Duration::from_millis(650)) {
            return Ok(false);
        }
        remaining -= 1;
        let role = reader
            .text(&node, "AXRole", 128, budget)?
            .unwrap_or_default();
        if role == "AXWebArea" {
            pages += 1;
            if title(reader, &node, budget)? != expected {
                return Ok(false);
            }
        }
        if role == "AXButton" {
            if reader.text(&node, "AXTitle", 1025, budget)?.as_deref() == Some(expected)
                && sidebar_thread(reader, &node, budget)?
            {
                rows += 1;
            }
            continue;
        }
        if matches!(
            role.as_str(),
            "AXTextField" | "AXTextArea" | "AXComboBox" | "AXStaticText"
        ) || reader.text(&node, "AXSubrole", 128, budget)?.as_deref() == Some("AXLandmarkMain")
        {
            continue;
        }
        let children = reader.children(&node, "AXChildren", remaining, budget)?;
        stack.extend(children.into_iter().map(|child| (child, depth + 1)));
        if stack.len() > remaining {
            return Ok(false);
        }
    }
    Ok(pages == 1 && rows == 1 && title(reader, window, budget)? == expected)
}

fn matched_session(
    reader: &AxReader,
    window: &OwnedCF,
    budget: &ReadBudget,
) -> Option<session::Session> {
    let name = title(reader, window, budget).ok()?;
    if !verify_title(reader, window, &name, budget).ok()? {
        return None;
    }
    session::Session::find(&name)
}

fn read_matched_window(
    app: &OwnedCF,
    bounds: WindowBounds,
    budget: ReadBudget,
    request: &SessionRequest,
    token: &mut Option<String>,
) -> Result<String, String> {
    let reader = AxReader;
    let windows = reader.children(app, "AXWindows", 64, &budget)?;
    let expected = [
        bounds.left as f64,
        bounds.top as f64,
        bounds.width as f64,
        bounds.height as f64,
    ];
    let mut matched = None;
    for window in windows {
        if reader
            .window_frame(&window, &budget)?
            .is_some_and(|frame| context_reader::matches_window(frame, expected))
        {
            if matched.is_some() {
                return Err("存在多个位置相同的 Codex 窗口，无法安全确定当前会话。请关闭重叠窗口后重新检测。".into());
            }
            matched = Some(window);
        }
    }
    let window = matched.ok_or_else(|| NO_MATCH.to_owned())?;
    let (text, matched) = session::resolve(
        request,
        || matched_session(&reader, &window, &budget),
        || {
            context_reader::read_context(
                &reader,
                OwnedCF::new(unsafe { CFRetain(window.0) })?,
                budget.clone(),
            )
        },
    )?;
    *token = matched;
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn core_foundation_strings_are_type_checked_and_unicode_safe() {
        let value = cf_string("聊天🦀内容").unwrap();
        assert_eq!(string_value(&value, 100).as_deref(), Some("聊天🦀内容"));
        assert_eq!(string_value(&value, 2).as_deref(), Some("内容"));
        let boolean = OwnedCF::new(unsafe { CFRetain(kCFBooleanTrue) }).unwrap();
        assert_eq!(string_value(&boolean, 100), None);
    }

    fn target() -> WindowTarget {
        WindowTarget {
            process_id: std::process::id(),
            handle: 42,
            bounds: WindowBounds {
                left: 0,
                top: 0,
                width: 400,
                height: 300,
            },
        }
    }

    #[test]
    fn retries_empty_text_and_refreshes_bounds_on_the_same_window() {
        let mut moved = target();
        moved.bounds.left = 120;
        let mut attempts = 0;
        let mut delays = vec![];
        let result = read_with_retries(
            target(),
            ReadBudget::new(),
            || Ok(Some(moved)),
            |bounds, _| {
                attempts += 1;
                match attempts {
                    1 => Err(NO_MATCH.into()),
                    2 => Err(context_reader::EMPTY_CONTEXT.into()),
                    3 => Err(INVALID_ELEMENT.into()),
                    _ => {
                        assert_eq!(bounds.left, 120);
                        Ok("当前聊天".into())
                    }
                }
            },
            |d| delays.push(d.as_millis()),
        );
        assert_eq!(result.unwrap(), "当前聊天");
        assert_eq!(delays, [180, 420, 800]);
    }

    #[test]
    fn switching_windows_discards_results_and_stops_retries() {
        for changed in [
            None,
            Some(WindowTarget {
                handle: 43,
                ..target()
            }),
            Some(WindowTarget {
                process_id: 0,
                ..target()
            }),
        ] {
            for result in [Ok("旧内容".to_owned()), Err(NO_MATCH.to_owned())] {
                let mut attempts = 0;
                let error = read_with_retries(
                    target(),
                    ReadBudget::new(),
                    || Ok(changed),
                    |_, _| {
                        attempts += 1;
                        result.clone()
                    },
                    |_| {},
                )
                .unwrap_err();
                assert_eq!(error, CHANGED);
                assert_eq!(attempts, 1);
            }
        }
    }

    #[test]
    fn retry_is_bounded_and_never_retries_permission_or_ambiguity() {
        for (error, expected) in [
            (context_reader::EMPTY_CONTEXT, 4),
            (NOT_RESPONDING, 4),
            (PERMISSION_HELP, 1),
            ("窗口重叠", 1),
        ] {
            let mut attempts = 0;
            let result = read_with_retries(
                target(),
                ReadBudget::new(),
                || Ok(Some(target())),
                |_, _| {
                    attempts += 1;
                    Err(error.into())
                },
                |_| {},
            );
            assert_eq!(result.unwrap_err(), error);
            assert_eq!(attempts, expected);
        }
    }

    #[test]
    fn missing_permission_returns_help_without_prompting_or_panicking() {
        let result = read_window_context(target(), false, &SessionRequest::WindowOnly, &mut None);
        assert_eq!(result.unwrap_err(), PERMISSION_HELP);
    }
}
