use serde::Deserialize;
use std::sync::Mutex;
use tauri::{
    AppHandle, Emitter, Manager, WebviewWindow, WebviewWindowBuilder, Window, WindowEvent,
};
use windows_sys::Win32::{
    Foundation::{GetLastError, HWND, SetLastError},
    Graphics::Gdi::{CreateRectRgn, CreateRoundRectRgn, DeleteObject, SetWindowRgn},
    UI::WindowsAndMessaging::{
        GWL_EXSTYLE, GetWindowLongW, IsWindowVisible, LWA_ALPHA, SW_HIDE, SW_SHOWNOACTIVATE,
        SWP_NOACTIVATE, SWP_NOZORDER, SetLayeredWindowAttributes, SetWindowLongW, SetWindowPos,
        ShowWindow, WS_EX_LAYERED, WS_EX_TRANSPARENT,
    },
};

pub fn display_enabled(app: &AppHandle) -> bool {
    // Test builds can run all WebViews and the native portrait offscreen.
    app.config()
        .app
        .windows
        .iter()
        .any(|w| w.label == "main" && w.visible)
}

fn external_link(url: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(url).map_err(|_| "链接无效")?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.has_host()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("仅支持 HTTP 和 HTTPS 网页".into());
    }
    Ok(url)
}

#[tauri::command]
pub fn open_chat_link(window: WebviewWindow, url: String) -> Result<(), String> {
    if window.label() != "conversation" {
        return Err("请从对话窗口打开链接".into());
    }
    let target: Vec<u16> = external_link(&url)?
        .as_str()
        .encode_utf16()
        .chain([0])
        .collect();
    // SAFETY: only a parsed absolute web URL is passed to the default URL handler.
    let result = unsafe {
        windows_sys::Win32::UI::Shell::ShellExecuteW(
            window.hwnd().map_err(|e| e.to_string())?.0,
            windows_sys::core::w!("open"),
            target.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1,
        )
    };
    if result as isize <= 32 {
        return Err("无法打开链接".into());
    }
    Ok(())
}

#[derive(Deserialize, Debug, Clone, Copy)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

impl Rect {
    pub fn valid(self) -> bool {
        (1..=8192).contains(&self.width)
            && (1..=8192).contains(&self.height)
            && self.x.checked_add(self.width).is_some()
            && self.y.checked_add(self.height).is_some()
    }
}

// WebView2 creation must be asynchronous on Windows. Serialize it with idle disposal.
#[tauri::command]
pub async fn decision_window(window: WebviewWindow, create: bool) -> Result<(), String> {
    static LIFETIME: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    if window.label() != "main" {
        return Err("请从主窗口管理审批窗口".into());
    }
    let _lock = LIFETIME.lock().await;
    let app = window.app_handle();
    if let Some(popup) = app.get_webview_window("decision") {
        if !create {
            popup.destroy().map_err(|e| e.to_string())?
        }
        return Ok(());
    }
    if !create {
        return Ok(());
    }
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "decision")
        .ok_or("缺少审批窗口配置")?;
    // Windows keeps an owned popup above its owner even when the user
    // focuses the chat. Both windows can still be dragged or hidden separately.
    let chat = app
        .get_webview_window("conversation")
        .ok_or("未找到对话窗口")?;
    let popup = WebviewWindowBuilder::from_config(app, config)
        .and_then(|b| b.owner(&chat))
        .and_then(|b| b.build())
        .map_err(|e| e.to_string())?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    window
        .run_on_main_thread(move || {
            let _ = tx.send(crate::frame::install(&popup).map_err(|e| e.to_string()));
        })
        .map_err(|e| e.to_string())?;
    rx.await.map_err(|_| "审批窗口已关闭")?
}

// Only the main window changes visibility. Each opening gets its own
// generation so a delayed layout from a suspended WebView cannot reopen it.
#[derive(Default)]
pub struct Panels(Mutex<[Visibility; 2]>);

#[derive(Default)]
struct Visibility {
    generation: u32,
    open: bool,
}

impl Visibility {
    fn change(&mut self, open: bool) -> u32 {
        // The exit animation belongs to the opening it is retiring.
        if open {
            self.generation = self.generation.wrapping_add(1).max(1);
        }
        self.open = open;
        self.generation
    }

    fn accepts(&self, generation: u32) -> bool {
        self.open && self.generation == generation
    }

    fn closing(&self, generation: u32) -> bool {
        !self.open && generation != 0 && self.generation == generation
    }
}

fn slot(label: &str) -> Result<usize, String> {
    match label {
        "conversation" => Ok(0),
        "decision" => Ok(1),
        _ => Err("只能操作悬浮窗口".into()),
    }
}

fn region(hwnd: HWND, size: Option<(i32, i32, f64)>) -> Result<(), String> {
    // SAFETY: only the owning HWND is used. A successful SetWindowRgn
    // transfers the region to Windows, otherwise we must release it.
    unsafe {
        let shape = if let Some((width, height, dpi)) = size {
            // Match the 16 CSS pixel radius on both WebView surfaces.
            let diameter = (32.0 * dpi).round() as i32;
            CreateRoundRectRgn(0, 0, width + 1, height + 1, diameter, diameter)
        } else {
            CreateRectRgn(0, 0, 0, 0)
        };
        if shape.is_null() {
            return Err("无法创建悬浮窗区域".into());
        }
        if SetWindowRgn(hwnd, shape, 1) == 0 {
            DeleteObject(shape);
            return Err("无法设置悬浮窗区域".into());
        }
    }
    Ok(())
}

fn pass_through(hwnd: HWND, ignore: bool) -> Result<(), String> {
    // Tao's cursor helper rewrites GWL_STYLE from its initial hidden state.
    // Change only the two hit-test flags so the exit remains visible.
    const FLAGS: u32 = WS_EX_LAYERED | WS_EX_TRANSPARENT;
    // SAFETY: the handle belongs to our popup. A zero return can mean the
    // previous extended style was empty, so also check the Win32 error.
    unsafe {
        let style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        let next = if ignore {
            style | FLAGS
        } else {
            style & !FLAGS
        };
        if style != next {
            SetLastError(0);
            if SetWindowLongW(hwnd, GWL_EXSTYLE, next as i32) == 0 && GetLastError() != 0 {
                return Err(std::io::Error::last_os_error().to_string());
            }
            // Keep the layered surface visible. CSS controls the actual fade.
            if ignore && SetLayeredWindowAttributes(hwnd, 0, 255, LWA_ALPHA) == 0 {
                return Err(std::io::Error::last_os_error().to_string());
            }
        }
    }
    Ok(())
}

fn hide_panel(hwnd: HWND) -> Result<(), String> {
    // SAFETY: the caller owns the live popup HWND on the UI thread.
    unsafe { ShowWindow(hwnd, SW_HIDE) };
    region(hwnd, None)
}

fn finish_close(app: &AppHandle, panel: &str, generation: u32) -> Result<(), String> {
    let panels = app.state::<Panels>();
    let state = panels.0.lock().map_err(|_| "窗口状态不可用")?;
    if state[slot(panel)?].closing(generation)
        && let Some(target) = app.get_webview_window(panel)
    {
        let hwnd = target.hwnd().map_err(|e| e.to_string())?.0;
        hide_panel(hwnd)?;
    }
    Ok(())
}

#[tauri::command]
pub fn panel_hidden(window: WebviewWindow, generation: u32) -> Result<(), String> {
    finish_close(window.app_handle(), window.label(), generation)
}

#[tauri::command]
pub fn panel_visibility(
    window: WebviewWindow,
    panels: tauri::State<'_, Panels>,
    panel: String,
    open: bool,
    animate: bool,
) -> Result<u32, String> {
    if window.label() != "main" {
        return Err("请从主窗口管理悬浮窗口".into());
    }
    let index = slot(&panel)?;
    let mut state = panels.0.lock().map_err(|_| "窗口状态不可用")?;
    let generation = state[index].change(open);
    if !open && let Some(target) = window.app_handle().get_webview_window(&panel) {
        let hwnd = target.hwnd().map_err(|e| e.to_string())?.0;
        // Stop accepting input before the WebView begins fading. Exit prompts
        // and reduced motion bypass the animation altogether.
        // SAFETY: the handle belongs to the current target.
        if !animate || unsafe { IsWindowVisible(hwnd) } == 0 || pass_through(hwnd, true).is_err() {
            hide_panel(hwnd)?;
        } else {
            // A suspended WebView may never report the end of its transition.
            let app = window.app_handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                let handle = app.clone();
                let _ = app.run_on_main_thread(move || {
                    let _ = finish_close(&handle, &panel, generation);
                });
            });
        }
    }
    Ok(generation)
}

#[tauri::command]
pub fn set_chat_window(
    window: WebviewWindow,
    panels: tauri::State<'_, Panels>,
    generation: u32,
    bounds: Rect,
    focus: bool,
) -> Result<(), String> {
    let index = slot(window.label())?;
    let state = panels.0.lock().map_err(|_| "窗口状态不可用")?;
    if !state[index].accepts(generation) {
        return Ok(());
    }
    let rect = bounds;
    if !rect.valid() {
        return Err("无效的对话窗口尺寸".into());
    }
    let err = |e: tauri::Error| e.to_string();
    let hwnd = window.hwnd().map_err(err)?.0;
    let pos = window.outer_position().map_err(err)?;
    let size = window.outer_size().map_err(err)?;
    if (pos.x, pos.y, size.width as i32, size.height as i32)
        != (rect.x, rect.y, rect.width, rect.height)
    {
        // SAFETY: the HWND belongs to the calling WebView, and the rect was validated.
        if unsafe {
            SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                rect.x,
                rect.y,
                rect.width,
                rect.height,
                SWP_NOACTIVATE | SWP_NOZORDER,
            )
        } == 0
        {
            return Err(std::io::Error::last_os_error().to_string());
        }
    }
    region(
        hwnd,
        Some((rect.width, rect.height, window.scale_factor().map_err(err)?)),
    )?;
    if display_enabled(window.app_handle()) {
        pass_through(hwnd, false)?;
        // SAFETY: automatic results and decisions must not activate the window.
        unsafe {
            if IsWindowVisible(hwnd) == 0 {
                ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            }
        }
        if focus && window.label() == "conversation" {
            window.set_focus().map_err(err)?;
        }
    }
    Ok(())
}

pub fn window_event(window: &Window, event: &WindowEvent) {
    match (window.label(), event) {
        ("main", WindowEvent::CloseRequested { api, .. }) => {
            api.prevent_close();
            let _ = window.hide();
        }
        ("main", WindowEvent::Destroyed) => {
            crate::portrait::destroy();
            window.app_handle().exit(0)
        }
        ("conversation", WindowEvent::CloseRequested { api, .. }) => {
            api.prevent_close();
            let _ = window.emit_to("main", "companion-action", "close");
        }
        ("decision", WindowEvent::CloseRequested { api, .. }) => {
            api.prevent_close();
            let _ = window.emit_to("main", "companion-action", "close_decision");
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::external_link;

    #[test]
    fn closing_a_panel_rejects_its_delayed_layout_even_after_reopening() {
        let mut panel = super::Visibility::default();
        assert!(!panel.accepts(0));
        let first = panel.change(true);
        assert!(panel.accepts(first));
        let closed = panel.change(false);
        assert!(!panel.accepts(first));
        assert!(!panel.accepts(closed));
        assert!(panel.closing(first));
        let next = panel.change(true);
        assert!(!panel.closing(first));
        assert!(!panel.accepts(first));
        assert!(panel.accepts(next));
        panel.change(false);
        assert!(!panel.closing(first));
        assert!(panel.closing(next));
    }

    #[test]
    fn transparent_corners_and_hidden_panels_have_no_hit_area() {
        use std::ptr::{null, null_mut};
        use windows_sys::{
            Win32::{Graphics::Gdi::*, UI::WindowsAndMessaging::*},
            core::w,
        };
        // SAFETY: temporary, unshown window owned by the test thread.
        unsafe {
            let hwnd = CreateWindowExW(
                WS_EX_TOOLWINDOW,
                w!("STATIC"),
                w!("region-test"),
                WS_POPUP,
                0,
                0,
                660,
                840,
                null_mut(),
                null_mut(),
                null_mut(),
                null(),
            );
            assert!(!hwnd.is_null());
            let original = GetWindowLongW(hwnd, GWL_STYLE);
            let extra = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
            super::pass_through(hwnd, true).unwrap();
            assert_eq!(GetWindowLongW(hwnd, GWL_STYLE), original);
            assert_eq!(
                GetWindowLongW(hwnd, GWL_EXSTYLE) as u32,
                extra | WS_EX_LAYERED | WS_EX_TRANSPARENT
            );
            super::pass_through(hwnd, false).unwrap();
            assert_eq!(GetWindowLongW(hwnd, GWL_EXSTYLE) as u32, extra);
            let check = CreateRectRgn(0, 0, 0, 0);
            assert!(!check.is_null());
            for scale in [1.0, 1.5, 2.0] {
                super::region(hwnd, Some((660, 840, scale))).unwrap();
                assert_eq!(GetWindowRgn(hwnd, check), COMPLEXREGION);
                for (x, y) in [(0, 0), (659, 0), (0, 839), (659, 839)] {
                    assert_eq!(PtInRegion(check, x, y), 0);
                }
                assert_ne!(PtInRegion(check, 330, 420), 0);
                assert_ne!(PtInRegion(check, 659, 420), 0);
                super::region(hwnd, None).unwrap();
                assert_eq!(GetWindowRgn(hwnd, check), NULLREGION);
                assert_eq!(PtInRegion(check, 330, 420), 0);
            }
            DeleteObject(check);
            DestroyWindow(hwnd);
        }
    }

    #[test]
    fn only_absolute_web_links_without_credentials_can_leave_chat() {
        for link in [
            "file:///C:/Windows",
            "javascript:void(0)",
            "data:text/plain,hello",
            "mailto:user@example.org",
            "https://user:pwd@example.org",
            "relative/path",
        ] {
            assert!(external_link(link).is_err());
        }
        for link in ["https://example.org/", "http://localhost:8080/path?q=1"] {
            assert_eq!(external_link(link).unwrap().as_str(), link);
        }
    }
}
