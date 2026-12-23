use std::{cell::Cell, mem::size_of};

use ::windows::{
    core::{BOOL, PWSTR},
    Win32::{
        Foundation::{CloseHandle, HWND, LPARAM, RECT},
        Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS},
        System::{
            Com::{
                CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
                COINIT_MULTITHREADED,
            },
            Threading::{
                OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_FORMAT,
                PROCESS_QUERY_LIMITED_INFORMATION,
            },
        },
        UI::{
            Accessibility::*,
            WindowsAndMessaging::{
                EnumWindows, GetClassNameW, GetWindowRect, GetWindowThreadProcessId, IsIconic,
                IsWindowVisible,
            },
        },
    },
};

use super::{
    context_reader::{self, ContextTree, NodeData, NodeKind, ReadBudget},
    session::{self, Session},
    SessionRequest, WindowBounds, WindowTarget,
};

fn is_codex_path(path: &str) -> bool {
    let path = path.to_ascii_lowercase();
    let Some((directory, name)) = path.rsplit_once('\\') else {
        return false;
    };
    matches!(name, "chatgpt.exe" | "codex.exe")
        && (directory
            .split('\\')
            .any(|part| part.starts_with("openai.codex_"))
            || directory.ends_with(r"\programs\codex")
            || directory.ends_with(r"\program files\codex"))
}

fn codex_process(pid: u32) -> bool {
    let Ok(process) = (unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) })
    else {
        return false;
    };
    let mut path = vec![0u16; 32768];
    let mut length = path.len() as u32;
    let result = unsafe {
        let result = QueryFullProcessImageNameW(
            process,
            PROCESS_NAME_FORMAT(0),
            PWSTR(path.as_mut_ptr()),
            &mut length,
        );
        let _ = CloseHandle(process);
        result
    };
    result.is_ok() && is_codex_path(&String::from_utf16_lossy(&path[..length as usize]))
}

fn visible_pid(hwnd: HWND) -> Option<u32> {
    let mut pid = 0;
    let mut cloaked = 0u32;
    unsafe {
        if !IsWindowVisible(hwnd).as_bool()
            || IsIconic(hwnd).as_bool()
            || GetWindowThreadProcessId(hwnd, Some(&mut pid)) == 0
        {
            return None;
        }
        let _ = DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            (&mut cloaked as *mut u32).cast(),
            size_of::<u32>() as u32,
        );
    }
    (cloaked == 0 && pid != 0).then_some(pid)
}

fn bounds(hwnd: HWND) -> Option<WindowBounds> {
    let mut rect = RECT::default();
    unsafe {
        if DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            (&mut rect as *mut RECT).cast(),
            size_of::<RECT>() as u32,
        )
        .is_err()
        {
            GetWindowRect(hwnd, &mut rect).ok()?;
        }
    }
    let width = rect.right.checked_sub(rect.left)?;
    let height = rect.bottom.checked_sub(rect.top)?;
    (width > 0 && height > 0).then_some(WindowBounds {
        left: rect.left,
        top: rect.top,
        width: width as u32,
        height: height as u32,
    })
}

pub(super) fn window_bounds(handle: i64, process_id: u32) -> Option<WindowBounds> {
    let hwnd = HWND(handle as *mut _);
    if visible_pid(hwnd)? != process_id {
        return None;
    }
    bounds(hwnd)
}

fn candidate(hwnd: HWND) -> Option<WindowTarget> {
    let process_id = visible_pid(hwnd)?;
    let mut class = [0u16; 128];
    let length = unsafe { GetClassNameW(hwnd, &mut class) } as usize;
    if !String::from_utf16_lossy(&class[..length]).starts_with("Chrome_WidgetWin_")
        || !codex_process(process_id)
    {
        return None;
    }
    let bounds = bounds(hwnd)?;
    (bounds.width >= 400 && bounds.height >= 300).then_some(WindowTarget {
        handle: hwnd.0 as i64,
        process_id,
        bounds,
    })
}

pub(super) fn find_window() -> Result<Option<WindowTarget>, String> {
    unsafe extern "system" fn visit(hwnd: HWND, param: LPARAM) -> BOOL {
        // EnumWindows calls synchronously in Z order. Retain the frontmost match.
        let selected = unsafe { &mut *(param.0 as *mut Option<WindowTarget>) };
        if selected.is_none() {
            *selected = candidate(hwnd);
        }
        BOOL(1)
    }
    let mut selected = None;
    unsafe {
        EnumWindows(
            Some(visit),
            LPARAM(std::ptr::addr_of_mut!(selected) as isize),
        )
    }
    .map_err(|error| format!("无法获取 Windows 窗口列表：{error}"))?;
    Ok(selected)
}

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() };
    }
}

struct Reader {
    cache: IUIAutomationCacheRequest,
    condition: IUIAutomationCondition,
    working: Cell<bool>,
}

fn ui_error(error: ::windows::core::Error) -> String {
    format!(
        "Windows 暂时无法读取 Codex 窗口（{}），请打开聊天并重新检测。",
        error.code()
    )
}

impl ContextTree for Reader {
    type Node = IUIAutomationElement;

    fn read(&self, node: &Self::Node, budget: &ReadBudget) -> Result<NodeData<Self::Node>, String> {
        let mut data = NodeData {
            kind: NodeKind::Skip,
            text: None,
            children: vec![],
        };
        // Cache one level at a time. Never request descendant text for an
        // editor or password field, including Chromium's contenteditable nodes.
        unsafe {
            let control = node.CachedControlType().map_err(ui_error)?;
            let aria = node
                .CachedAriaRole()
                .map(|value| value.to_string())
                .unwrap_or_default();
            if node.CachedIsPassword().map_err(ui_error)?.as_bool()
                || [
                    UIA_EditControlTypeId,
                    UIA_ComboBoxControlTypeId,
                    UIA_MenuControlTypeId,
                    UIA_MenuBarControlTypeId,
                    UIA_ToolBarControlTypeId,
                ]
                .contains(&control)
                || matches!(
                    aria.as_str(),
                    "textbox" | "searchbox" | "navigation" | "combobox"
                )
            {
                return Ok(data);
            }
            if control == UIA_ButtonControlTypeId || control == UIA_TextControlTypeId {
                if node.CachedIsOffscreen().map_err(ui_error)?.as_bool() {
                    return Ok(data);
                }
                let name = node.CachedName().map_err(ui_error)?.to_string();
                if control == UIA_TextControlTypeId {
                    data.kind = NodeKind::Text;
                    data.text = Some(name);
                } else if matches!(
                    name.as_str(),
                    "停止" | "Stop" | "Stop generating" | "停止生成"
                ) && node.CachedIsEnabled().map_err(ui_error)?.as_bool()
                {
                    self.working.set(true);
                }
                return Ok(data);
            }
            data.kind = if aria == "main" {
                NodeKind::Main
            } else if control == UIA_DocumentControlTypeId {
                NodeKind::Document
            } else {
                NodeKind::Container
            };
            let children = node
                .FindAllBuildCache(TreeScope_Children, &self.condition, &self.cache)
                .map_err(ui_error)?;
            let count = children.Length().map_err(ui_error)?;
            if count as usize > budget.remaining_nodes() {
                return Err("Codex 界面内容过多，请切回当前聊天再试。".into());
            }
            for index in 0..count {
                budget.check()?;
                data.children
                    .push(children.GetElement(index).map_err(ui_error)?);
            }
        }
        Ok(data)
    }
}

// Use only UIA metadata outside the conversation. A title appearing in chat
// text or in an editor must never select a local session.
fn matched_session(
    reader: &Reader,
    root: &IUIAutomationElement,
    budget: &ReadBudget,
) -> Option<Session> {
    use std::time::Duration;
    // The root survives both checks, so fetch its live name on every pass.
    unsafe {
        let title = root.CurrentName().ok()?.to_string();
        if title.trim().is_empty() || title.len() > 1024 {
            return None;
        }
        let mut stack = vec![(root.clone(), 0, false)];
        let mut remaining = budget.remaining_nodes();
        let (mut pages, mut rows) = (0, 0);
        while let Some((node, depth, in_sidebar)) = stack.pop() {
            if depth > 48 || !budget.can_wait(Duration::from_millis(650)) {
                return None;
            }
            remaining = remaining.checked_sub(1)?;
            let control = node.CachedControlType().ok()?;
            let role = node.CachedAriaRole().ok()?.to_string();
            if node.CachedIsPassword().ok()?.as_bool()
                || [
                    UIA_EditControlTypeId,
                    UIA_ComboBoxControlTypeId,
                    UIA_TextControlTypeId,
                    UIA_MenuControlTypeId,
                    UIA_ToolBarControlTypeId,
                ]
                .contains(&control)
                || matches!(role.as_str(), "main" | "textbox" | "searchbox" | "combobox")
            {
                continue;
            }
            if control == UIA_DocumentControlTypeId {
                if node.CachedName().ok()? != title {
                    return None;
                }
                pages += 1;
            }
            if control == UIA_ButtonControlTypeId {
                if !node.CachedIsOffscreen().ok()?.as_bool() && node.CachedName().ok()? == title {
                    let classes = node.CachedClassName().ok()?.to_string();
                    if in_sidebar
                        || (classes.split_whitespace().any(|c| c == "sidebar-item")
                            && classes.contains("sidebar-thread-selected"))
                    {
                        rows += 1;
                    }
                }
                continue;
            }
            let sidebar = in_sidebar || role == "navigation";
            let children = node
                .FindAllBuildCache(TreeScope_Children, &reader.condition, &reader.cache)
                .ok()?;
            let count = children.Length().ok()?;
            if count as usize > remaining.saturating_sub(stack.len()) {
                return None;
            }
            for index in 0..count {
                stack.push((children.GetElement(index).ok()?, depth + 1, sidebar));
            }
        }
        if pages != 1 || rows != 1 || root.CurrentName().ok()? != title {
            return None;
        }
        Session::find(&title)
    }
}

pub(super) fn read_context(
    target: WindowTarget,
    _permission: Option<bool>,
    request: SessionRequest,
) -> Result<(String, bool, Option<String>), String> {
    let budget = ReadBudget::new();
    let hwnd = HWND(target.handle as *mut _);
    if visible_pid(hwnd) != Some(target.process_id) {
        return Err("Codex 窗口已经变化，请重新检测。".into());
    }
    // All COM interfaces live and drop on this blocking worker, before CoUninitialize.
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED)
            .ok()
            .map_err(ui_error)?;
        let _apartment = Apartment;
        let automation: IUIAutomation2 =
            CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER).map_err(ui_error)?;
        automation.SetConnectionTimeout(1500).map_err(ui_error)?;
        automation.SetTransactionTimeout(1500).map_err(ui_error)?;
        let cache = automation.CreateCacheRequest().map_err(ui_error)?;
        for property in [
            UIA_ControlTypePropertyId,
            UIA_IsPasswordPropertyId,
            UIA_IsOffscreenPropertyId,
            UIA_AriaRolePropertyId,
            UIA_IsEnabledPropertyId,
            UIA_NamePropertyId,
        ] {
            cache.AddProperty(property).map_err(ui_error)?;
        }
        if !matches!(request, SessionRequest::WindowOnly) {
            cache
                .AddProperty(UIA_ClassNamePropertyId)
                .map_err(ui_error)?;
        }
        let root = automation
            .ElementFromHandleBuildCache(hwnd, &cache)
            .map_err(ui_error)?;
        let reader = Reader {
            cache,
            condition: automation.CreateTrueCondition().map_err(ui_error)?,
            working: Cell::new(false),
        };
        let (text, token) = session::resolve(
            &request,
            || matched_session(&reader, &root, &budget),
            || context_reader::read_context(&reader, root.clone(), budget.clone()),
        )?;
        budget.check()?;
        Ok((text, reader.working.get(), token))
    }
}

#[cfg(test)]
mod tests {
    use super::is_codex_path;

    #[test]
    fn recognizes_codex_desktop_but_excludes_chatgpt_and_cli() {
        assert!(is_codex_path(
            r"C:\Program Files\WindowsApps\OpenAI.Codex_1.0\app\ChatGPT.exe"
        ));
        assert!(is_codex_path(
            r"C:\Users\demo\AppData\Local\Programs\Codex\Codex.exe"
        ));
        assert!(!is_codex_path(r"C:\Programs\ChatGPT\ChatGPT.exe"));
        assert!(!is_codex_path(r"C:\Tools\codex.exe"));
        assert!(!is_codex_path(r"C:\Programs\Codex\other.exe"));
    }
}
