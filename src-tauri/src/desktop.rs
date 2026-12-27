use std::{collections::HashMap, sync::Mutex};
use tauri::{
    AppHandle, Emitter, Manager, WebviewWindow,
    menu::MenuBuilder,
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CXSMICON};

fn reveal(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}
fn toggle_chat(app: &AppHandle) {
    let _ = app.emit_to("main", "companion-action", "toggle_chat");
}
pub fn shortcuts() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, key, event| {
            let state = app.state::<Bindings>();
            let action = state.0.lock().ok().and_then(|keys| keys.get(key).copied());
            let pressed = event.state == ShortcutState::Pressed;
            match (action, pressed) {
                (Some(Action::Chat), true) => toggle_chat(app),
                (Some(Action::Manage), true) => reveal(app),
                (Some(Action::Hold), _) => {
                    let _ = app.emit_to(
                        "main",
                        "companion-action",
                        if pressed { "voice_down" } else { "voice_up" },
                    );
                }
                (Some(Action::Voice), true) => {
                    let _ = app.emit_to("main", "companion-action", "voice_toggle");
                }
                (Some(Action::Cancel), true) => {
                    let _ = app.emit_to("main", "companion-action", "voice_cancel");
                }
                _ => {}
            }
        })
        .build()
}
pub fn tray(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    if let Some(main) = app.get_webview_window("main") {
        crate::frame::install(&main)?;
    }
    if let Some(chat) = app.get_webview_window("conversation") {
        crate::frame::install(&chat)?;
    }
    crate::portrait::install(app.handle())?;
    let menu = MenuBuilder::new(app)
        .text("open", "打开主窗口")
        .text("toggle_chat", "展开 / 收起对话")
        .separator()
        .text("toggle_pet", "显示 / 隐藏人物")
        .text("pass", "人物鼠标穿透")
        .text("recover", "恢复人物鼠标交互")
        .separator()
        .text("exit", "退出")
        .build()?;
    let mut builder = TrayIconBuilder::new()
        .tooltip("桌面助手")
        .menu(&menu)
        .show_menu_on_left_click(false);
    // Request the small ICO frame instead of resizing the taskbar artwork.
    // SAFETY: this system metric takes no pointers or window handles.
    let size = unsafe { GetSystemMetrics(SM_CXSMICON) };
    if let Some(icon) = tauri::image::Image::from_app_icon_resource(size as u32)
        .ok()
        .or_else(|| app.default_window_icon().cloned())
    {
        builder = builder.icon(icon);
    }
    builder
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => reveal(app),
            "toggle_chat" => toggle_chat(app),
            "toggle_pet" => {
                let _ = app.emit_to("main", "companion-action", "toggle_pet");
            }
            "pass" | "recover" => {
                let pass = event.id.as_ref() == "pass";
                let _ = app.run_on_main_thread(move || crate::portrait::pass_through(pass));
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

#[derive(Clone, Copy, Debug, serde::Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Chat,
    Voice,
    Hold,
    Cancel,
    Manage,
}

type KeyMap = HashMap<Shortcut, Action>;

#[derive(Default)]
pub struct Bindings(Mutex<KeyMap>);

fn parse_keys(keys: HashMap<Action, String>) -> Result<KeyMap, String> {
    let mut map = KeyMap::new();
    for (action, text) in keys {
        if text.is_empty() {
            continue;
        }
        let key = text
            .parse::<Shortcut>()
            .map_err(|_| format!("无效的快捷键 {text}"))?;
        if !key.mods.intersects(Modifiers::CONTROL | Modifiers::ALT)
            || key.mods.contains(Modifiers::SUPER)
        {
            return Err("全局快捷键需包含 Ctrl 或 Alt".into());
        }
        if map.insert(key, action).is_some() {
            return Err(format!("快捷键 {text} 已分配给另一项操作"));
        }
    }
    Ok(map)
}

#[tauri::command]
pub fn set_shortcuts(
    window: WebviewWindow,
    keys: HashMap<Action, String>,
    bindings: tauri::State<'_, Bindings>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请在主面板设置快捷键".into());
    }
    let next = parse_keys(keys)?;
    let shortcuts = window.app_handle().global_shortcut();
    let mut previous = bindings.0.lock().map_err(|_| "无法读取快捷键")?;
    // Keep the current bindings live until every new key is available.
    let mut added = Vec::new();
    for key in next.keys().filter(|k| !previous.contains_key(k)) {
        if shortcuts.register(*key).is_err() {
            for old in added {
                let _ = shortcuts.unregister(old);
            }
            return Err(format!("快捷键 {key} 已被占用，请更换组合"));
        }
        added.push(*key);
    }
    for key in previous.keys().filter(|k| !next.contains_key(k)) {
        let _ = shortcuts.unregister(*key);
    }
    *previous = next;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shortcuts_reject_collisions_and_unmodified_typing() {
        assert!(parse_keys(HashMap::from([(Action::Voice, "V".into())])).is_err());
        assert!(
            parse_keys(HashMap::from([
                (Action::Chat, "Ctrl+Alt+Space".into()),
                (Action::Hold, "Alt+Ctrl+Space".into())
            ]))
            .is_err()
        );
        let map = parse_keys(HashMap::from([
            (Action::Manage, "".into()),
            (Action::Hold, "Ctrl+Alt+R".into()),
            (Action::Voice, "Ctrl+Shift+F8".into()),
        ]))
        .unwrap();
        assert_eq!(map.len(), 2);
    }
}
