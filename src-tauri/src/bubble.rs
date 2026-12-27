//! A non-activating, click-through layered window. Animation runs on the
//! native UI thread, even when WebView2 throttles the minimized main window.
use crate::{
    companion::{Rect, display_enabled},
    layered,
};
use serde::Deserialize;
use std::{
    cell::RefCell,
    ptr::{null, null_mut},
    time::Instant,
};
use tauri::{
    Manager, WebviewWindow,
    ipc::{InvokeBody, Request},
};
use windows_sys::{
    Win32::{Foundation::HWND, UI::WindowsAndMessaging::*},
    core::w,
};

thread_local! {static BUBBLE:RefCell<Option<Bubble>>=const{RefCell::new(None)};}

#[derive(Deserialize)]
struct Metrics {
    bounds: Rect,
    pet: Rect,
    dots: Option<Rect>,
    motion: bool,
    change: bool,
    travel: i32,
}
struct Frame {
    metrics: Metrics,
    pixels: Vec<u8>,
    start: Instant,
    leaving: bool,
    replacing: bool,
}

impl Frame {
    fn new(m: Metrics, bytes: &[u8]) -> Result<Self, String> {
        let b = m.bounds;
        if !b.valid()
            || !m.pet.valid()
            || b.width > 2048
            || b.height > 1024
            || !(0..=48).contains(&m.travel)
            || bytes.len() != (b.width * b.height * 4) as usize
            || m.dots.is_some_and(|d| {
                !d.valid()
                    || d.x < 0
                    || d.y < 0
                    || d.x + d.width > b.width
                    || d.y + d.height > b.height
            })
        {
            return Err("气泡图层尺寸无效".into());
        }
        Ok(Self {
            metrics: m,
            pixels: layered::premultiply(bytes),
            start: Instant::now(),
            leaving: false,
            replacing: false,
        })
    }
    fn pulse(&self, t: f32, d: Rect) -> Vec<u8> {
        // Only blend the ellipsis against the first (plain background) pixel.
        let mut pixels = self.pixels.clone();
        let stride = self.metrics.bounds.width as usize * 4;
        let offset = d.y as usize * stride + d.x as usize * 4;
        let bg = &self.pixels[offset..offset + 4];
        for y in 0..d.height as usize {
            let row = offset + y * stride;
            for x in 0..d.width as usize {
                let phase = (x * 3 / d.width as usize) as f32;
                let opacity =
                    0.66 + 0.34 * (t * std::f32::consts::TAU / 1350.0 - phase * 0.68).sin();
                let at = row + x * 4;
                for (p, &base) in pixels[at..at + 4].iter_mut().zip(bg) {
                    *p =
                        (f32::from(base) * (1.0 - opacity) + f32::from(*p) * opacity).round() as u8;
                }
            }
        }
        pixels
    }
}
struct Bubble {
    hwnd: HWND,
    frame: Option<Frame>,
    hover: bool,
    delta: (i32, i32),
    display: bool,
}

impl Bubble {
    fn create(display: bool) -> Result<Self, String> {
        // SAFETY: STATIC has a system-supplied procedure. The window is only used
        // and destroyed on the thread where it was created. No custom input handler.
        let hwnd = unsafe {
            CreateWindowExW(
                WS_EX_LAYERED
                    | WS_EX_TOOLWINDOW
                    | WS_EX_NOACTIVATE
                    | WS_EX_TOPMOST
                    | WS_EX_TRANSPARENT,
                w!("STATIC"),
                w!("桌宠气泡"),
                WS_POPUP,
                0,
                0,
                1,
                1,
                null_mut(),
                null_mut(),
                null_mut(),
                null(),
            )
        };
        if hwnd.is_null() {
            return Err(std::io::Error::last_os_error().to_string());
        }
        Ok(Self {
            hwnd,
            frame: None,
            hover: false,
            delta: (0, 0),
            display,
        })
    }

    fn stop(&mut self) {
        self.frame = None;
        // SAFETY: owned UI-thread window and timer.
        unsafe {
            KillTimer(self.hwnd, 1);
            ShowWindow(self.hwnd, SW_HIDE);
        }
    }
    fn render(&mut self) -> Result<(), String> {
        let Some(f) = &self.frame else { return Ok(()) };
        let m = &f.metrics;
        let t = f.start.elapsed().as_secs_f32() * 1000.0;
        let duration = if f.leaving {
            140.0
        } else if f.replacing {
            135.0
        } else {
            160.0
        };
        let moving = m.motion && (m.change || f.leaving) && t < duration;
        if f.leaving && !moving {
            self.stop();
            return Ok(());
        }
        let rest = if moving {
            (1.0 - t / duration).powi(2)
        } else {
            0.0
        };
        let mut r = m.bounds;
        let alpha = if f.leaving {
            rest
        } else if f.replacing {
            1.0 - 0.62 * rest
        } else {
            1.0 - rest
        };
        let offset = (m.travel as f32 * if f.leaving { 1.0 - rest } else { rest }) as i32;
        if self.hover
            && r.y + r.height > m.pet.y
            && r.y < m.pet.y + m.pet.height
            && r.x < m.pet.x + m.pet.width
            && r.x + r.width > m.pet.x
        {
            r.y = m.pet.y.saturating_sub(r.height + m.travel);
        }
        r.x = r.x.saturating_add(self.delta.0);
        r.y = r.y.saturating_add(self.delta.1).saturating_add(offset);
        let dots = m.dots.filter(|_| m.motion);
        let pixels = dots.map(|d| f.pulse(t, d));
        layered::present(
            self.hwnd,
            r,
            pixels.as_deref().unwrap_or(&f.pixels),
            0,
            true,
            (255.0 * alpha) as u8,
        )?;
        // SAFETY: WM_TIMER and window visibility changes stay on the GUI thread.
        unsafe {
            if self.display && IsWindowVisible(self.hwnd) == 0 {
                ShowWindow(self.hwnd, SW_SHOWNOACTIVATE);
            }
            if moving || dots.is_some() {
                if SetTimer(self.hwnd, 1, if moving { 16 } else { 100 }, Some(tick)) == 0 {
                    return Err("无法启动气泡动画".into());
                }
            } else {
                KillTimer(self.hwnd, 1);
            }
        }
        Ok(())
    }
}

fn with_bubble(change: impl FnOnce(&mut Bubble)) {
    BUBBLE.with(|cell| {
        if let Ok(mut guard) = cell.try_borrow_mut()
            && let Some(b) = guard.as_mut()
        {
            change(b)
        }
    })
}

unsafe extern "system" fn tick(hwnd: HWND, _msg: u32, _id: usize, _time: u32) {
    with_bubble(|b| {
        if b.hwnd == hwnd && b.render().is_err() {
            b.stop()
        }
    })
}
pub fn follow(x: i32, y: i32) {
    with_bubble(|b| {
        if let Some(frame) = &b.frame {
            let p = frame.metrics.pet;
            b.delta = (x.saturating_sub(p.x), y.saturating_sub(p.y));
            let _ = b.render();
        }
    })
}
pub fn hover(value: bool) {
    with_bubble(|b| {
        b.hover = value;
        let _ = b.render();
    })
}
pub fn hide_now() {
    with_bubble(|b| b.stop())
}
pub fn destroy() {
    BUBBLE.with(|cell| {
        if let Some(mut bubble) = cell.take() {
            bubble.stop();
            // SAFETY: the timer is stopped and the UI thread owns this HWND.
            unsafe {
                DestroyWindow(bubble.hwnd);
            }
        }
    })
}

async fn update(window: WebviewWindow, frame: Option<Frame>, fade: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("只能从主面板更新气泡".into());
    }
    let display = display_enabled(window.app_handle());
    let (tx, rx) = tokio::sync::oneshot::channel();
    window
        .run_on_main_thread(move || {
            let result = BUBBLE.with(|cell| {
                let mut slot = cell.borrow_mut();
                if let Some(mut next) = frame {
                    let Some((x, y, hover)) = crate::portrait::bubble_anchor() else {
                        return Ok(());
                    };
                    if slot.is_none() {
                        *slot = Some(Bubble::create(display)?)
                    }
                    let b = slot.as_mut().ok_or("无法创建气泡")?;
                    next.replacing = b.frame.is_some();
                    let pet = next.metrics.pet;
                    b.delta = (x.saturating_sub(pet.x), y.saturating_sub(pet.y));
                    b.hover = hover;
                    b.frame = Some(next);
                    b.render().inspect_err(|_| b.stop())
                } else if let Some(b) = slot.as_mut() {
                    if let Some(old) = &mut b.frame
                        && fade
                        && old.metrics.motion
                    {
                        if !old.leaving {
                            old.leaving = true;
                            old.start = Instant::now();
                        }
                        return b.render();
                    }
                    b.stop();
                    Ok(())
                } else {
                    Ok(())
                }
            });
            let _ = tx.send(result);
        })
        .map_err(|e| e.to_string())?;
    rx.await.map_err(|_| "气泡窗口已关闭")?
}

#[tauri::command]
pub async fn paint_bubble(window: WebviewWindow, request: Request<'_>) -> Result<(), String> {
    let header = request
        .headers()
        .get("x-bubble")
        .and_then(|h| h.to_str().ok())
        .ok_or("缺少气泡尺寸")?;
    let m = serde_json::from_str(header).map_err(|_| "气泡尺寸无效")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("气泡数据无效".into());
    };
    update(window, Some(Frame::new(m, bytes)?), false).await
}
#[tauri::command]
pub async fn hide_bubble(window: WebviewWindow, fade: bool) -> Result<(), String> {
    update(window, None, fade).await
}

#[cfg(test)]
mod tests {
    use super::*;
    fn metrics() -> Metrics {
        let bounds = Rect {
            x: -345,
            y: 0,
            width: 16,
            height: 8,
        };
        Metrics {
            bounds,
            pet: bounds,
            motion: true,
            change: true,
            travel: 6,
            dots: Some(Rect {
                x: 1,
                y: 3,
                width: 12,
                height: 2,
            }),
        }
    }
    #[test]
    fn refuses_short_data_and_invalid_pulse_regions() {
        let bytes = [0; 16 * 8 * 4];
        assert!(Frame::new(metrics(), &bytes[..bytes.len() - 1]).is_err());
        for x in [-1, 5, i32::MAX] {
            let mut m = metrics();
            m.dots.as_mut().unwrap().x = x;
            assert!(Frame::new(m, &bytes).is_err());
        }
        let mut m = metrics();
        m.dots.as_mut().unwrap().y = 7;
        assert!(Frame::new(m, &bytes).is_err());
    }
    #[test]
    fn pulse_does_not_fade_the_text_or_background() {
        let mut bytes = [255; 16 * 8 * 4];
        let index = (16 * 3 + 4) * 4;
        bytes[index..index + 3].fill(0);
        let frame = Frame::new(metrics(), &bytes).unwrap();
        let pixels = frame.pulse(0.0, frame.metrics.dots.unwrap());
        assert_ne!(pixels[index], frame.pixels[index]);
        assert_eq!(pixels[..index], frame.pixels[..index]);
        assert_eq!(pixels[index + 3..], frame.pixels[index + 3..]);
    }
}
