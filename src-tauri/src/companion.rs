use tauri::{
    Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window, WindowEvent,
};

const LABEL: &str = "companion";
const WIDTH: f64 = 156.0;
const HEIGHT: f64 = 242.0;

#[tauri::command]
pub async fn set_companion_window(window: WebviewWindow, visible: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("只能从主窗口设置悬浮助手".into());
    }
    set_visible(&window, visible).map_err(|e| e.to_string())
}

fn set_visible(main: &WebviewWindow, visible: bool) -> tauri::Result<()> {
    // Sending the main window to the tray must not prevent the companion from returning.
    let display = main
        .app_handle()
        .config()
        .app
        .windows
        .iter()
        .any(|entry| entry.label == "main" && entry.visible);
    if let Some(pet) = main.get_webview_window(LABEL) {
        return if visible && display {
            pet.show()
        } else {
            pet.hide()
        };
    }
    if !visible {
        return Ok(());
    }

    let mut builder = WebviewWindowBuilder::new(main.app_handle(), LABEL, WebviewUrl::default())
        .title("悬浮助手")
        .inner_size(WIDTH, HEIGHT)
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .focused(false);
    if let Some(monitor) = main.current_monitor()? {
        let area = monitor.work_area();
        let scale = monitor.scale_factor();
        let x =
            area.position.x as f64 / scale + (area.size.width as f64 / scale - WIDTH - 24.).max(0.);
        let y = area.position.y as f64 / scale
            + (area.size.height as f64 / scale - HEIGHT - 24.).max(0.);
        builder = builder.position(x, y);
    }
    let pet = builder.build()?;
    main.run_on_main_thread(move || {
        if let Err(error) = crate::frame::install(&pet) {
            eprintln!("Unable to remove companion frame: {error}");
        }
        if display {
            let _ = pet.show();
        }
    })?;
    Ok(())
}

pub fn window_event(window: &Window, event: &WindowEvent) {
    match (window.label(), event) {
        // Let the main window handle its unsaved-changes prompt before exiting.
        ("main", WindowEvent::Destroyed) => window.app_handle().exit(0),
        (LABEL, WindowEvent::ScaleFactorChanged { .. }) => {
            let _ = window.emit_to(LABEL, "companion-dpi", ());
        }
        (LABEL, WindowEvent::CloseRequested { api, .. }) => {
            api.prevent_close();
            let _ = window.emit_to("main", "companion-action", "hide");
        }
        _ => {}
    }
}
