//! Keep the borderless WebViews free of non-client chrome. Tao can write
//! the native caption back on show, topmost and mouse pass-through changes.
use std::cell::RefCell;
use tauri::{Emitter, Manager, WebviewWindow};
thread_local! {
    static DECISION: RefCell<Option<tauri::AppHandle>> = const { RefCell::new(None) };
}
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM},
    Graphics::Dwm::{DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE, DwmSetWindowAttribute},
    UI::{
        Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
        WindowsAndMessaging::*,
    },
};

fn without_frame(index: i32, style: u32, popup: bool) -> u32 {
    match index {
        GWL_STYLE if popup => {
            (style & !(WS_CAPTION | WS_SYSMENU | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX))
                | WS_POPUP
        }
        GWL_STYLE => style & !WS_CAPTION,
        GWL_EXSTYLE => style & !(WS_EX_WINDOWEDGE | WS_EX_CLIENTEDGE | WS_EX_DLGMODALFRAME),
        _ => style,
    }
}

unsafe extern "system" fn frame_proc(
    hwnd: HWND,
    msg: u32,
    wp: WPARAM,
    lp: LPARAM,
    id: usize,
    popup: usize,
) -> LRESULT {
    // SAFETY: WM_STYLECHANGING supplies a writable STYLESTRUCT for this call.
    // The subclass data is a window role, with no borrowed Rust state.
    unsafe {
        if msg == WM_STYLECHANGING && lp != 0 {
            let styles = &mut *(lp as *mut STYLESTRUCT);
            styles.styleNew = without_frame(wp as i32, styles.styleNew, popup != 0);
        }
        if popup == 2 && msg == WM_EXITSIZEMOVE {
            let mut bounds = RECT::default();
            if GetWindowRect(hwnd, &mut bounds) != 0 {
                DECISION.with(|state| {
                    if let Some(app) = state.borrow().as_ref() {
                        let _ = app.emit_to(
                            "main",
                            "decision-dragged",
                            [
                                bounds.left,
                                bounds.top,
                                bounds.right - bounds.left,
                                bounds.bottom - bounds.top,
                            ],
                        );
                    }
                });
            }
        }
        if msg == WM_NCDESTROY {
            if popup == 2 {
                DECISION.with(|state| state.replace(None));
            }
            RemoveWindowSubclass(hwnd, Some(frame_proc), id);
        }
        DefSubclassProc(hwnd, msg, wp, lp)
    }
}

// Installed once per window on its owning GUI thread, before the first layout.
pub fn install(window: &WebviewWindow) -> Result<(), Box<dyn std::error::Error>> {
    let hwnd = window.hwnd()?.0;
    let role = match window.label() {
        "decision" => {
            DECISION.with(|state| state.replace(Some(window.app_handle().clone())));
            2
        }
        "conversation" => 1,
        _ => 0,
    };
    let popup = role != 0;
    // SAFETY: All calls use the live Tauri HWND on the UI thread. DWM copies
    // the color during the call. Older Windows versions may ignore it.
    unsafe {
        if SetWindowSubclass(hwnd, Some(frame_proc), 1, role) == 0 {
            return Err("不能设置无边框窗口".into());
        }
        for index in [GWL_STYLE, GWL_EXSTYLE] {
            let style = GetWindowLongW(hwnd, index);
            SetWindowLongW(
                hwnd,
                index,
                without_frame(index, style as u32, popup) as i32,
            );
        }
        let color = DWMWA_COLOR_NONE;
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR as u32,
            (&raw const color).cast(),
            size_of::<u32>() as u32,
        );
        if SetWindowPos(
            hwnd,
            std::ptr::null_mut(),
            0,
            0,
            0,
            0,
            SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOMOVE | SWP_NOSIZE,
        ) == 0
        {
            return Err(std::io::Error::last_os_error().into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn strips_native_caption_without_breaking_resize_or_click_through() {
        let style = WS_OVERLAPPEDWINDOW | WS_VISIBLE;
        let main = without_frame(GWL_STYLE, style, false);
        assert_eq!(main & WS_CAPTION, 0);
        assert_ne!(main & WS_THICKFRAME, 0);
        assert_eq!(without_frame(GWL_STYLE, style, true), WS_POPUP | WS_VISIBLE);
        let pass = WS_EX_TRANSPARENT | WS_EX_LAYERED | WS_EX_TOPMOST;
        assert_eq!(
            without_frame(GWL_EXSTYLE, pass | WS_EX_WINDOWEDGE, true),
            pass
        );
    }
}
