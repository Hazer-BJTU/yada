use serde::Deserialize;
use tauri::{
    AppHandle, Emitter, Manager, WebviewWindow, WebviewWindowBuilder, Window, WindowEvent,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    SW_SHOWNOACTIVATE, SWP_NOACTIVATE, SWP_NOZORDER, SetWindowPos, ShowWindow,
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
    let popup = WebviewWindowBuilder::from_config(app, config)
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

#[tauri::command]
pub fn set_chat_window(
    window: WebviewWindow,
    bounds: Option<Rect>,
    focus: bool,
) -> Result<(), String> {
    if !matches!(window.label(), "conversation" | "decision") {
        return Err("只能操作悬浮窗口".into());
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
            if window.label() == "decision" {
                // SAFETY: show only our window and leave the foreground app active.
                unsafe {
                    ShowWindow(window.hwnd().map_err(err)?.0, SW_SHOWNOACTIVATE);
                }
            } else {
                window.show().map_err(err)?;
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
