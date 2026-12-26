use tauri::{
    AppHandle, Emitter, Manager, WebviewWindow,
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
fn toggle_chat(app: &AppHandle) {
    if let Some(pet) = app.get_webview_window("companion") {
        let _ = pet.set_ignore_cursor_events(false);
    }
    let _ = app.emit_to("main", "companion-action", "toggle_chat");
}
pub fn shortcuts() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _, event| {
            if event.state == ShortcutState::Pressed {
                toggle_chat(app)
            }
        })
        .build()
}
pub fn tray(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let menu = MenuBuilder::new(app)
        .text("open", "打开主窗口")
        .text("toggle_chat", "展开 / 收起对话")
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
            "toggle_chat" => toggle_chat(app),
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
