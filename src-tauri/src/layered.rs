//! Shared per-pixel drawing for the native portrait and its click-through bubble.
use crate::companion::Rect;
use std::ptr::{null, null_mut};
use windows_sys::Win32::{
    Foundation::{HWND, POINT, SIZE},
    Graphics::Gdi::*,
    UI::WindowsAndMessaging::*,
};
pub fn premultiply(bytes: &[u8]) -> Vec<u8> {
    // Canvas supplies straight RGBA. A top-down Windows DIB uses premultiplied BGRA.
    let mut pixels = bytes.to_vec();
    for p in pixels.as_chunks_mut::<4>().0 {
        let alpha = u32::from(p[3]);
        p.swap(0, 2);
        for c in &mut p[..3] {
            *c = ((u32::from(*c) * alpha + 127) / 255) as u8;
        }
    }

    pixels
}

// The portrait optionally replaces its top rows with toolbar pixels stored at the end.
pub fn present(
    hwnd: HWND,
    r: Rect,
    pixels: &[u8],
    bar: usize,
    place: bool,
    alpha: u8,
) -> Result<(), String> {
    if !r.valid() {
        return Err("图层尺寸无效".into());
    }
    let size = SIZE {
        cx: r.width,
        cy: r.height,
    };
    let dst = POINT { x: r.x, y: r.y };
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: r.width,
            biHeight: -r.height,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB,
            ..Default::default()
        },
        ..Default::default()
    };
    let blend = BLENDFUNCTION {
        BlendOp: AC_SRC_OVER as u8,
        BlendFlags: 0,
        SourceConstantAlpha: alpha,
        AlphaFormat: AC_SRC_ALPHA as u8,
    };
    let bytes = (r.width * r.height * 4) as usize;
    if bar > bytes || pixels.len() < bytes + bar {
        return Err("图层数据不足".into());
    }
    // SAFETY: the dimensions and both source ranges were checked above.
    // Only the GUI thread owns hwnd. Restore the previous bitmap before
    // deleting the DIB. UpdateLayeredWindow presents the completed image atomically.
    unsafe {
        let dc = CreateCompatibleDC(null_mut());
        if dc.is_null() {
            return Err("无法创建绘图设备".into());
        }
        let mut bits = null_mut();
        let bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
        if bitmap.is_null() {
            DeleteDC(dc);
            return Err("无法创建图层位图".into());
        }
        let data = std::slice::from_raw_parts_mut(bits.cast::<u8>(), bytes);
        data[..bar].copy_from_slice(&pixels[bytes..bytes + bar]);
        data[bar..].copy_from_slice(&pixels[bar..bytes]);
        let old = SelectObject(dc, bitmap);
        let result = UpdateLayeredWindow(
            hwnd,
            null_mut(),
            if place { &dst } else { null() },
            &size,
            dc,
            &POINT::default(),
            0,
            &blend,
            ULW_ALPHA,
        );
        let error = std::io::Error::last_os_error();
        SelectObject(dc, old);
        DeleteObject(bitmap);
        DeleteDC(dc);
        if result == 0 {
            return Err(error.to_string());
        }
    }
    Ok(())
}
