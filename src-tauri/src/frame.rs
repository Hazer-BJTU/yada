//! Keep the borderless WebViews free of non-client chrome. Tao can write
//! the native caption back on show, topmost and mouse pass-through changes.
use std::cell::RefCell;
use tauri::{Emitter, Manager, WebviewWindow};
thread_local! {
    static DECISION: RefCell<Option<tauri::AppHandle>> = const { RefCell::new(None) };
}
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM},
    Graphics::Dwm::{
        DWMNCRP_DISABLED, DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE, DWMWA_NCRENDERING_POLICY,
        DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND, DwmSetWindowAttribute,
    },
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
        GWL_EXSTYLE => {
            style & !(WS_EX_WINDOWEDGE | WS_EX_CLIENTEDGE | WS_EX_DLGMODALFRAME | WS_EX_STATICEDGE)
        }
        _ => style,
    }
}

// The WebView supplies its own translucent surface, including its corners.
// DWM can otherwise draw a second edge when the theme or activation changes.
fn popup_composition(hwnd: HWND) {
    // SAFETY: each attribute takes a single 32-bit value copied during the call.
    // Unsupported appearance settings on older Windows versions are optional.
    unsafe {
        for (attribute, value) in [
            (DWMWA_NCRENDERING_POLICY, DWMNCRP_DISABLED),
            (DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND),
        ] {
            DwmSetWindowAttribute(
                hwnd,
                attribute as u32,
                (&raw const value).cast(),
                size_of::<i32>() as u32,
            );
        }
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
        if popup != 0 {
            match msg {
                // Both NCCALCSIZE forms already contain the desired full window rectangle.
                WM_NCCALCSIZE | WM_NCPAINT => return 0,
                // Tao must still receive the focus transition. -1 suppresses the
                // non-client redraw when Tao forwards the message to DefWindowProc.
                WM_NCACTIVATE => return DefSubclassProc(hwnd, msg, wp, -1),
                WM_THEMECHANGED | WM_DWMCOMPOSITIONCHANGED => {
                    let result = DefSubclassProc(hwnd, msg, wp, lp);
                    popup_composition(hwnd);
                    return result;
                }
                _ => {}
            }
        }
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
        if popup {
            popup_composition(hwnd);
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
    fn popups_keep_the_full_client_rect_across_activation_and_style_changes() {
        use std::ptr::{null, null_mut};
        use windows_sys::core::w;
        for role in [1, 2] {
            // SAFETY: only a hidden test HWND, created and destroyed on this thread.
            unsafe {
                let hwnd = CreateWindowExW(
                    0,
                    w!("STATIC"),
                    w!("test"),
                    WS_POPUP,
                    0,
                    0,
                    420,
                    230,
                    null_mut(),
                    null_mut(),
                    null_mut(),
                    null(),
                );
                assert!(!hwnd.is_null());
                assert_ne!(SetWindowSubclass(hwnd, Some(frame_proc), 1, role), 0);
                popup_composition(hwnd);
                SetWindowLongW(hwnd, GWL_STYLE, (WS_POPUP | WS_OVERLAPPEDWINDOW) as i32);
                SetWindowLongW(
                    hwnd,
                    GWL_EXSTYLE,
                    (WS_EX_WINDOWEDGE | WS_EX_CLIENTEDGE) as i32,
                );
                SetWindowPos(
                    hwnd,
                    null_mut(),
                    0,
                    0,
                    524,
                    325,
                    SWP_NOACTIVATE | SWP_NOZORDER | SWP_FRAMECHANGED,
                );
                for active in [1, 0] {
                    SendMessageW(hwnd, WM_NCACTIVATE, active, 0);
                    SendMessageW(hwnd, WM_NCPAINT, 1, 0);
                    let mut client = RECT::default();
                    assert_ne!(GetClientRect(hwnd, &mut client), 0);
                    assert_eq!((client.right, client.bottom), (524, 325));
                    assert_eq!(
                        GetWindowLongW(hwnd, GWL_STYLE) as u32 & WS_OVERLAPPEDWINDOW,
                        0
                    );
                    assert_eq!(
                        GetWindowLongW(hwnd, GWL_EXSTYLE) as u32
                            & (WS_EX_WINDOWEDGE | WS_EX_CLIENTEDGE),
                        0
                    );
                }
                DestroyWindow(hwnd);
            }
        }
    }

    #[test]
    fn strips_native_caption_without_breaking_resize_or_click_through() {
        let style = WS_OVERLAPPEDWINDOW | WS_VISIBLE;
        let main = without_frame(GWL_STYLE, style, false);
        assert_eq!(main & WS_CAPTION, 0);
        assert_ne!(main & WS_THICKFRAME, 0);
        assert_eq!(without_frame(GWL_STYLE, style, true), WS_POPUP | WS_VISIBLE);
        let pass = WS_EX_TRANSPARENT | WS_EX_LAYERED | WS_EX_TOPMOST;
        assert_eq!(
            without_frame(
                GWL_EXSTYLE,
                pass | WS_EX_WINDOWEDGE | WS_EX_STATICEDGE | WS_EX_CLIENTEDGE | WS_EX_DLGMODALFRAME,
                true
            ),
            pass
        );
    }
}
