#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod companion;
mod desktop;
mod frame;
mod hub;
mod layout;
mod runtime;
mod voice;

fn main() {
    tauri::Builder::default()
        .manage(desktop::Bindings::default())
        .plugin(desktop::shortcuts())
        .setup(desktop::tray)
        .plugin(tauri_plugin_dialog::init())
        .manage(hub::Hub::default())
        .manage(layout::Placement::default())
        .manage(runtime::Managed::default())
        .on_window_event(companion::window_event)
        .invoke_handler(tauri::generate_handler![
            companion::set_companion_window,
            desktop::set_shortcuts,
            layout::arrange_companion,
            runtime::runtime_info,
            voice::transcribe,
            hub::connect,
            hub::disconnect,
            hub::hub_call
        ])
        .run(tauri::generate_context!())
        .expect("Unable to start YADA");
}
