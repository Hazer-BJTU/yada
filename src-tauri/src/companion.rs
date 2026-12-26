use serde::Deserialize;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow, Window, WindowEvent};
use windows_sys::Win32::UI::WindowsAndMessaging::{SWP_NOACTIVATE, SWP_NOZORDER, SetWindowPos};

pub fn display_enabled(app: &AppHandle) -> bool {
    // Test builds can run both WebViews and the native portrait offscreen.
    app.config()
        .app
        .windows
        .iter()
        .any(|w| w.label == "main" && w.visible)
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

#[tauri::command]
pub fn set_chat_window(
    window: WebviewWindow,
    bounds: Option<Rect>,
    focus: bool,
) -> Result<(), String> {
    if window.label() != "conversation" {
        return Err("只能操作对话窗口".into());
    }
    let Some(rect) = bounds else {
        return window.hide().map_err(|e| e.to_string());
    };
    if !rect.valid() {
        return Err("无效的对话窗口尺寸".into());
    }
    let err = |e: tauri::Error| e.to_string();
    let pos = window.outer_position().map_err(err)?;
    let size = window.outer_size().map_err(err)?;
    if (pos.x, pos.y, size.width as i32, size.height as i32)
        != (rect.x, rect.y, rect.width, rect.height)
    {
        let hwnd = window.hwnd().map_err(err)?.0;
        // SAFETY: the HWND is the calling WebView's own, the position and size are bounded.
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
    if display_enabled(window.app_handle()) {
        if !window.is_visible().map_err(err)? {
            window.show().map_err(err)?;
        }
        if focus {
            window.set_focus().map_err(err)?;
        }
    }
    Ok(())
}

pub fn window_event(window: &Window, event: &WindowEvent) {
    match (window.label(), event) {
        ("main", WindowEvent::Destroyed) => {
            crate::portrait::destroy();
            window.app_handle().exit(0)
        }
        ("conversation", WindowEvent::CloseRequested { api, .. }) => {
            api.prevent_close();
            let _ = window.emit_to("main", "companion-action", "close");
        }
        _ => {}
    }
}
