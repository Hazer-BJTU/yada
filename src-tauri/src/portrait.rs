//! Native, per-pixel window. A single layered bitmap contains the pose and
//! an optional status capsule. No WebView, non-client frame or shared region.
use crate::companion::{Rect, display_enabled};
use serde::Deserialize;
use std::{
    cell::{Cell, OnceCell, RefCell},
    ptr::{null, null_mut},
};
use tauri::{
    AppHandle, Emitter, WebviewWindow,
    ipc::{InvokeBody, Request},
};
use windows_sys::{
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
        Graphics::Gdi::*,
        System::LibraryLoader::GetModuleHandleW,
        UI::WindowsAndMessaging::*,
    },
    core::w,
};

thread_local! {static PET: OnceCell<Portrait> = const { OnceCell::new() };}

struct Portrait {
    app: AppHandle,
    hwnd: HWND,
    frame: RefCell<Option<Frame>>,
    hovered: Cell<bool>,
    moving: Cell<bool>,
}

#[derive(Deserialize, Debug)]
struct Metrics {
    bounds: Rect,
    bar: i32,
    button: i32,
    #[serde(default)]
    attention: bool,
}
struct Frame {
    metrics: Metrics,
    pixels: Vec<u8>,
}

impl Frame {
    fn new(metrics: Metrics, bytes: &[u8]) -> Result<Self, String> {
        let r = metrics.bounds;
        if !r.valid()
            || !(1..r.height).contains(&metrics.bar)
            || !(1..=r.width / 4).contains(&metrics.button)
            || bytes.len() > 32 * 1024 * 1024
            || bytes.len() != (4 * r.width * (r.height + metrics.bar)) as usize
        {
            return Err("无效的人物图层".into());
        }
        let pixels = crate::layered::premultiply(bytes);
        Ok(Self { metrics, pixels })
    }
    fn button(&self, x: i32, y: i32) -> Option<&'static str> {
        let step = self.metrics.button;
        let start = (self.metrics.bounds.width - 4 * step) / 2;
        if !(0..self.metrics.bar).contains(&y) || x < start {
            return None;
        }
        ["toggle_chat", "open", "shuffle", "hide"]
            .get(((x - start) / step) as usize)
            .copied()
    }
    fn present(&self, hwnd: HWND, hover: bool, place: bool) -> Result<(), String> {
        let r = self.metrics.bounds;
        let bar = if hover {
            (r.width * self.metrics.bar * 4) as usize
        } else {
            0
        };
        crate::layered::present(hwnd, r, &self.pixels, bar, place, 255)
    }
}

impl Portrait {
    fn hover(&self, show: bool) {
        if self.hovered.replace(show) == show {
            return;
        }
        crate::bubble::hover(show);
        // SAFETY: the timer is scoped to this live window and handled on its thread.
        unsafe {
            if show {
                SetTimer(self.hwnd, 1, 100, None);
            } else {
                KillTimer(self.hwnd, 1);
            }
        }
        if let Some(frame) = self.frame.borrow().as_ref() {
            let _ = frame.present(self.hwnd, show, false);
        }
    }
    fn action(&self, name: &str) {
        let _ = self.app.emit_to("main", "companion-action", name);
    }
    fn message(&self, msg: u32, wp: WPARAM, lp: LPARAM) -> Option<LRESULT> {
        let mut pt = POINT {
            x: lp as i16 as i32,
            y: (lp >> 16) as i16 as i32,
        };
        let mut rect = RECT::default();
        match msg {
            WM_NCHITTEST => {
                // SAFETY: mouse coordinates are converted relative to our own window.
                unsafe {
                    ScreenToClient(self.hwnd, &mut pt);
                }
                let frame = self.frame.borrow();
                return Some(if frame.as_ref().is_some_and(|f| pt.y >= f.metrics.bar) {
                    HTCAPTION
                } else {
                    HTCLIENT
                } as isize);
            }
            WM_NCMOUSEMOVE | WM_MOUSEMOVE => self.hover(true),
            WM_TIMER if wp == 1 => {
                // Keep the toolbar reachable while crossing the transparent gap.
                // SAFETY: all out pointers are valid for the duration of these calls.
                unsafe {
                    GetCursorPos(&mut pt);
                    GetWindowRect(self.hwnd, &mut rect);
                    if PtInRect(&rect, pt) == 0 {
                        self.hover(false);
                    }
                }
                return Some(0);
            }
            WM_LBUTTONUP if self.hovered.get() => {
                if let Some(action) = self
                    .frame
                    .borrow()
                    .as_ref()
                    .and_then(|f| f.button(pt.x, pt.y))
                {
                    self.action(action)
                }
                return Some(0);
            }
            WM_NCLBUTTONDOWN
                if wp == HTCAPTION as usize
                    && self
                        .frame
                        .borrow()
                        .as_ref()
                        .is_some_and(|f| f.metrics.attention) =>
            {
                // SAFETY: dispatch normal caption dragging on our window's GUI thread.
                let result = unsafe { DefWindowProcW(self.hwnd, msg, wp, lp) };
                let mut end = POINT::default();
                if unsafe { GetCursorPos(&mut end) } != 0
                    && (end.x - pt.x).abs() < 5
                    && (end.y - pt.y).abs() < 5
                {
                    self.action("show_decision");
                }
                return Some(result);
            }
            WM_NCLBUTTONDBLCLK if wp == HTCAPTION as usize => {
                self.action("toggle_chat");
                return Some(0);
            }
            WM_ENTERSIZEMOVE => self.moving.set(true),
            WM_WINDOWPOSCHANGED if self.moving.get() => {
                // SAFETY: rect is writable and the portrait belongs to this thread.
                if unsafe { GetWindowRect(self.hwnd, &mut rect) } != 0 {
                    crate::bubble::follow(rect.left, rect.top)
                }
            }
            WM_EXITSIZEMOVE | WM_DISPLAYCHANGE | WM_DPICHANGED => {
                if msg == WM_EXITSIZEMOVE {
                    self.moving.set(false);
                }
                // SAFETY: rect points to a local writable RECT.
                if !self.moving.get() && unsafe { GetWindowRect(self.hwnd, &mut rect) } != 0 {
                    let _ = self.app.emit_to(
                        "main",
                        "portrait-moved",
                        [
                            rect.left,
                            rect.top,
                            rect.right - rect.left,
                            rect.bottom - rect.top,
                        ],
                    );
                }
                return Some(0);
            }
            WM_CLOSE => {
                self.action("hide");
                return Some(0);
            }
            WM_ERASEBKGND => return Some(1),
            _ => {}
        }
        None
    }
}

unsafe extern "system" fn proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    let reply = PET
        .try_with(|p| {
            p.get()
                .filter(|pet| pet.hwnd == hwnd)
                .and_then(|pet| pet.message(msg, wp, lp))
        })
        .ok()
        .flatten();
    // SAFETY: unhandled messages retain their original parameters.
    reply.unwrap_or_else(|| unsafe { DefWindowProcW(hwnd, msg, wp, lp) })
}

pub fn install(app: &AppHandle) -> Result<(), String> {
    // SAFETY: the class uses static strings, no CS_OWNDC and no background brush.
    // Create, update and destroy the layered window on this same GUI thread.
    let hwnd = unsafe {
        let class = WNDCLASSW {
            style: CS_DBLCLKS,
            lpfnWndProc: Some(proc),
            hInstance: GetModuleHandleW(null()),
            hCursor: LoadCursorW(null_mut(), IDC_ARROW),
            lpszClassName: w!("YadaPortrait"),
            ..Default::default()
        };
        if RegisterClassW(&class) == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
            class.lpszClassName,
            w!("悬浮助手"),
            WS_POPUP,
            0,
            0,
            1,
            1,
            null_mut(),
            null_mut(),
            class.hInstance,
            null(),
        )
    };
    if hwnd.is_null() {
        return Err(std::io::Error::last_os_error().to_string());
    }
    PET.with(|p| {
        p.set(Portrait {
            app: app.clone(),
            hwnd,
            frame: RefCell::new(None),
            hovered: Cell::new(false),
            moving: Cell::new(false),
        })
        .map_err(|_| "人物窗口已创建".into())
    })
}

pub fn destroy() {
    crate::bubble::destroy();
    PET.with(|p| {
        if let Some(pet) = p.get() {
            // SAFETY: shutdown is dispatched on the window's owning thread.
            unsafe {
                DestroyWindow(pet.hwnd);
            }
        }
    })
}
// Read the actual window origin if a bitmap arrives in the middle of a drag.
// A cleared frame means that hiding the portrait superseded the pending paint.
pub fn bubble_anchor() -> Option<(i32, i32, bool)> {
    PET.with(|p| {
        let pet = p.get()?;
        pet.frame.borrow().as_ref()?;
        let mut rect = RECT::default();
        // SAFETY: called on the portrait's GUI thread, rect is a valid output pointer.
        (unsafe { GetWindowRect(pet.hwnd, &mut rect) } != 0).then_some((
            rect.left,
            rect.top,
            pet.hovered.get(),
        ))
    })
}

pub fn pass_through(pass: bool) {
    PET.with(|p| {
        if let Some(pet) = p.get() {
            pet.hover(false);
            // SAFETY: only change the click-through flag of our own layered window.
            unsafe {
                let style = GetWindowLongW(pet.hwnd, GWL_EXSTYLE) as u32;
                let next = if pass {
                    style | WS_EX_TRANSPARENT
                } else {
                    style & !WS_EX_TRANSPARENT
                };
                SetWindowLongW(pet.hwnd, GWL_EXSTYLE, next as i32);
            }
        }
    })
}

async fn on_gui(window: WebviewWindow, frame: Option<Frame>) -> Result<(), String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    window
        .run_on_main_thread(move || {
            let result = PET.with(|p| {
                let pet = p.get().ok_or("人物窗口尚未创建")?;
                if let Some(frame) = frame {
                    frame.present(pet.hwnd, pet.hovered.get(), !pet.moving.get())?;
                    pet.frame.replace(Some(frame));
                    // SAFETY: the portrait never takes keyboard focus.
                    unsafe {
                        if display_enabled(&pet.app) && IsWindowVisible(pet.hwnd) == 0 {
                            ShowWindow(pet.hwnd, SW_SHOWNOACTIVATE);
                        }
                    }
                } else {
                    // SAFETY: called on the owning thread.
                    unsafe {
                        ShowWindow(pet.hwnd, SW_HIDE);
                    }
                    crate::bubble::hide_now();
                    pet.frame.take();
                    pet.hover(false);
                }
                Ok(())
            });
            let _ = tx.send(result);
        })
        .map_err(|e| e.to_string())?;
    rx.await.map_err(|_| "人物窗口已关闭")?
}

#[tauri::command]
pub async fn paint_portrait(window: WebviewWindow, request: Request<'_>) -> Result<(), String> {
    if window.label() != "main" {
        return Err("只能从主面板绘制人物".into());
    }
    let metrics = request
        .headers()
        .get("x-portrait")
        .and_then(|h| h.to_str().ok())
        .ok_or("缺少图层尺寸")?;
    let metrics = serde_json::from_str(metrics).map_err(|_| "图层尺寸无效")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("人物图层格式无效".into());
    };
    on_gui(window, Some(Frame::new(metrics, bytes)?)).await
}
#[tauri::command]
pub async fn hide_portrait(window: WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("只能从主面板隐藏人物".into());
    }
    on_gui(window, None).await
}

#[cfg(test)]
mod tests {
    use super::*;
    fn metrics() -> Metrics {
        Metrics {
            bounds: Rect {
                x: -200,
                y: 5,
                width: 8,
                height: 3,
            },
            bar: 1,
            button: 2,
            attention: false,
        }
    }
    #[test]
    fn requires_full_frame_with_toolbar() {
        assert!(Frame::new(metrics(), &[0; 8 * 3 * 4]).is_err());
        let f = Frame::new(metrics(), &[0; 8 * 4 * 4]).unwrap();
        assert_eq!(f.button(0, 0), Some("toggle_chat"));
        assert_eq!(f.button(7, 0), Some("hide"));
        assert_eq!(f.button(7, 1), None);
    }
    #[test]
    fn transparency_and_channel_order() {
        let mut bytes = [0; 8 * 4 * 4];
        bytes[..12].copy_from_slice(&[255, 60, 120, 0, 255, 0, 120, 255, 50, 200, 100, 128]);
        let frame = Frame::new(metrics(), &bytes).unwrap();
        assert_eq!(
            &frame.pixels[..12],
            &[0, 0, 0, 0, 120, 0, 255, 255, 50, 100, 25, 128]
        );
    }
}
