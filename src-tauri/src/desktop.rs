use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewWindow,
    menu::MenuBuilder,
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

fn reveal(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}
fn quick(app: &AppHandle) {
    if let Some(pet) = app.get_webview_window("companion") {
        let _ = pet.set_ignore_cursor_events(false);
    }
    let _ = app.emit_to("main", "companion-action", "quick");
}
pub fn shortcuts() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _, event| {
            if event.state == ShortcutState::Pressed {
                quick(app)
            }
        })
        .build()
}
pub fn tray(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let menu = MenuBuilder::new(app)
        .text("open", "打开主窗口")
        .text("quick", "快捷输入")
        .separator()
        .text("pass", "鼠标穿透")
        .text("recover", "恢复鼠标交互")
        .separator()
        .text("exit", "退出")
        .build()?;
    let mut builder = TrayIconBuilder::new()
        .tooltip("桌面助手")
        .menu(&menu)
        .show_menu_on_left_click(false);
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => reveal(app),
            "quick" => quick(app),
            "pass" | "recover" => {
                if let Some(w) = app.get_webview_window("companion") {
                    let _ = w.set_ignore_cursor_events(event.id.as_ref() == "pass");
                }
            }
            "exit" => {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.close();
                }
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                reveal(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

#[tauri::command]
pub fn set_shortcut(window: WebviewWindow, keys: String) -> Result<(), String> {
    if window.label() != "main"
        || !matches!(
            keys.as_str(),
            "" | "Ctrl+Alt+Space" | "Ctrl+Shift+Space" | "Ctrl+Alt+Y"
        )
    {
        return Err("无效快捷键".into());
    }
    let shortcuts = window.app_handle().global_shortcut();
    shortcuts.unregister_all().map_err(|e| e.to_string())?;
    if !keys.is_empty() {
        shortcuts
            .register(keys.as_str())
            .map_err(|_| "快捷键不可用，请在偏好设置中改用其他组合")?;
    }
    Ok(())
}

#[tauri::command]
pub fn quick_window(window: WebviewWindow, expand: bool, scale: f64) -> Result<(), String> {
    if window.label() != "companion" || !scale.is_finite() {
        return Err("无效的助手窗口".into());
    }
    resize(&window, expand, scale.clamp(0.75, 1.5)).map_err(|e| e.to_string())
}

fn resize(window: &WebviewWindow, expand: bool, scale: f64) -> tauri::Result<()> {
    let bounds = window.current_monitor()?.or(window.primary_monitor()?);
    let origin = window.outer_position()?;
    let old = window.outer_size()?;
    let w = if expand { 360.0 } else { 156.0 * scale };
    let h = if expand { 426.0 } else { 242.0 * scale };
    window.set_size(LogicalSize::new(w, h))?;
    if let Some(m) = bounds {
        let area = m.work_area();
        let left = area.position.x;
        let top = area.position.y;
        let width = (w * m.scale_factor()).round() as i32;
        let height = (h * m.scale_factor()).round() as i32;
        let mid = origin.x + old.width as i32 / 2;
        let x = if mid > left + area.size.width as i32 / 2 {
            origin.x + old.width as i32 - width
        } else {
            origin.x
        };
        let y = origin.y + old.height as i32 - height;
        window.set_position(PhysicalPosition::new(
            x.clamp(left, (left + area.size.width as i32 - width).max(left)),
            y.clamp(top, (top + area.size.height as i32 - height).max(top)),
        ))?;
    }
    if expand && window.is_visible()? {
        window.set_ignore_cursor_events(false)?;
        window.set_focus()?;
    }
    Ok(())
}
