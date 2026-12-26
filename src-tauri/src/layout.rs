use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{State, WebviewWindow};
use windows_sys::Win32::{
    Foundation::HWND,
    Graphics::Gdi::{CombineRgn, CreateRectRgn, DeleteObject, RGN_OR, SetWindowRgn},
    UI::WindowsAndMessaging::{SWP_NOACTIVATE, SWP_NOZORDER, SetWindowPos},
};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sizing {
    scale: f64,
    chat_width: f64,
    chat_height: f64,
    expanded: bool,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq)]
struct Rect {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

#[derive(Clone, Copy, Serialize)]
pub struct Layout {
    dpi: f64,
    bounds: Rect,
    pet: Rect,
    chat: Option<Rect>,
}

#[derive(Default)]
pub struct Placement(Mutex<Option<Layout>>);

impl Layout {
    // Measure in physical pixels. Keep the anchor relative to the actual window
    // so dragging and moving between monitors never depend on a stale origin.
    fn arrange(area: Rect, old: Rect, previous: Option<Self>, dpi: f64, size: Sizing) -> Self {
        let px = |n: f64| (n * dpi).round() as i32;
        let (anchor_x, anchor_y) = if let Some(prev) = previous {
            let p = prev.pet;
            let project =
                |n: i32, from: i32, to: i32| (n as f64 * to as f64 / from as f64).round() as i32;
            (
                old.x + project(p.x + p.width / 2, prev.bounds.width, old.width),
                old.y + project(p.y + p.height, prev.bounds.height, old.height),
            )
        } else {
            (old.x + old.width / 2, old.y + old.height)
        };
        let scale = size.scale.clamp(50., 300.) / 100.;
        let right = area.x + area.width;
        let bottom = area.y + area.height;
        // Reserve room for the controls and a readable conversation even at
        // the smallest supported desktop width, also when currently closed.
        let max_pet = (area.width - px(320.)).max(px(120.)).min(area.width);
        let scale = scale
            .min(max_pet as f64 / dpi / 156.)
            .min(((area.height as f64 / dpi - 42.) / 200.).max(0.));
        let pw = px(156. * scale).max(px(120.)).min(max_pet);
        let ph = px(42. + 200. * scale).min(area.height);
        let cw = if size.expanded {
            px(size.chat_width.clamp(340., 800.)).min((area.width - pw).max(0))
        } else {
            0
        };
        let ch = if size.expanded {
            px(size.chat_height.clamp(360., 960.)).min(area.height)
        } else {
            0
        };
        let left = anchor_x >= area.x + area.width / 2;
        let x = (anchor_x - pw / 2 - if left { cw } else { 0 }).clamp(area.x, right - pw - cw);
        let pet_y = (anchor_y - ph).clamp(area.y, bottom - ph);
        let chat_y = (anchor_y - ch).clamp(area.y, bottom - ch);
        let y = pet_y.min(chat_y);
        Self {
            dpi,
            bounds: Rect {
                x,
                y,
                width: pw + cw,
                height: (pet_y + ph).max(chat_y + ch) - y,
            },
            pet: Rect {
                x: if left { cw } else { 0 },
                y: pet_y - y,
                width: pw,
                height: ph,
            },
            chat: size.expanded.then_some(Rect {
                x: if left { 0 } else { pw },
                y: chat_y - y,
                width: cw,
                height: ch,
            }),
        }
    }

    fn apply(&self, hwnd: HWND) -> Result<(), String> {
        let b = self.bounds;
        // The transparent gap above the portrait must pass clicks to the desktop.
        // SetWindowRgn takes ownership of the union only when it succeeds.
        let region = |r: Rect| unsafe { CreateRectRgn(r.x, r.y, r.x + r.width, r.y + r.height) };
        // SAFETY: hwnd belongs to the calling live WebviewWindow. All newly
        // created region handles are checked and either freed or transferred.
        unsafe {
            if SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                b.x,
                b.y,
                b.width,
                b.height,
                SWP_NOACTIVATE | SWP_NOZORDER,
            ) == 0
            {
                return Err(std::io::Error::last_os_error().to_string());
            }
            let mask = region(self.pet);
            if mask.is_null() {
                return Err("无法创建悬浮区域".into());
            }
            if let Some(chat) = self.chat {
                let extra = region(chat);
                let ok = !extra.is_null() && CombineRgn(mask, mask, extra, RGN_OR) != 0;
                if !extra.is_null() {
                    DeleteObject(extra);
                }
                if !ok {
                    DeleteObject(mask);
                    return Err("无法设置对话区域".into());
                }
            }
            if SetWindowRgn(hwnd, mask, 1) == 0 {
                DeleteObject(mask);
                return Err("无法更新悬浮区域".into());
            }
        }
        Ok(())
    }
}

#[tauri::command]
pub fn arrange_companion(
    window: WebviewWindow,
    placement: State<'_, Placement>,
    sizing: Sizing,
    focus: bool,
) -> Result<Layout, String> {
    if window.label() != "companion"
        || ![sizing.scale, sizing.chat_width, sizing.chat_height]
            .iter()
            .all(|v| v.is_finite())
    {
        return Err("无效的悬浮窗尺寸".into());
    }
    let err = |e: tauri::Error| e.to_string();
    let monitor = window
        .current_monitor()
        .map_err(err)?
        .or(window.primary_monitor().map_err(err)?)
        .ok_or("找不到显示器")?;
    let area = monitor.work_area();
    let origin = window.outer_position().map_err(err)?;
    let old = window.outer_size().map_err(err)?;
    let mut last = placement.0.lock().map_err(|_| "无法读取窗口位置")?;
    let layout = Layout::arrange(
        Rect {
            x: area.position.x,
            y: area.position.y,
            width: area.size.width as i32,
            height: area.size.height as i32,
        },
        Rect {
            x: origin.x,
            y: origin.y,
            width: old.width as i32,
            height: old.height as i32,
        },
        *last,
        monitor.scale_factor(),
        sizing,
    );
    layout.apply(window.hwnd().map_err(err)?.0)?;
    *last = Some(layout);
    if sizing.expanded && focus && window.is_visible().map_err(err)? {
        window.set_ignore_cursor_events(false).map_err(err)?;
        window.set_focus().map_err(err)?;
    }
    Ok(layout)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sizing(scale: f64, expanded: bool) -> Sizing {
        Sizing {
            scale,
            expanded,
            chat_width: 440.,
            chat_height: 560.,
        }
    }

    #[test]
    fn switching_never_resizes_the_pet_or_moves_its_feet() {
        let area = Rect {
            x: -2560,
            y: 100,
            width: 2560,
            height: 1392,
        };
        for scale in [50., 75., 100., 135., 220., 300.] {
            for dpi in [1., 1.25, 1.5, 2.] {
                for (x, y) in [(-2550, 110), (-900, 1100)] {
                    let old = Rect {
                        x,
                        y,
                        width: 156,
                        height: 242,
                    };
                    let initial = Layout::arrange(area, old, None, dpi, sizing(scale, false));
                    let mut current = initial;
                    for _ in 0..8 {
                        let open = Layout::arrange(
                            area,
                            current.bounds,
                            Some(current),
                            dpi,
                            sizing(scale, true),
                        );
                        assert_eq!(open.pet.width, initial.pet.width);
                        assert_eq!(open.pet.height, initial.pet.height);
                        assert_eq!(open.bounds.x + open.pet.x, initial.bounds.x);
                        assert_eq!(open.bounds.y + open.pet.y, initial.bounds.y);
                        current = Layout::arrange(
                            area,
                            open.bounds,
                            Some(open),
                            dpi,
                            sizing(scale, false),
                        );
                        assert_eq!(current.bounds, initial.bounds);
                    }
                }
            }
        }
    }

    #[test]
    fn drag_and_small_work_area_are_respected() {
        let area = Rect {
            x: 20,
            y: -900,
            width: 1280,
            height: 820,
        };
        let mut size = sizing(300., true);
        size.chat_width = 800.;
        size.chat_height = 960.;
        let layout = Layout::arrange(area, area, None, 1.5, size);
        assert!(layout.bounds.width <= area.width && layout.bounds.height <= area.height);
        assert!(layout.chat.unwrap().width >= 480);
        assert_eq!(layout.bounds.y, area.y);
        let mut moved = layout.bounds;
        moved.x -= 95;
        let closed = Layout::arrange(area, moved, Some(layout), 1.5, sizing(300., false));
        assert_eq!(closed.bounds.x, moved.x + layout.pet.x);
        assert_eq!(closed.bounds.height, layout.pet.height);
    }
}
