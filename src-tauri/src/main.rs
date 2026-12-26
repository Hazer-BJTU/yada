#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod companion;
mod hub;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(hub::Hub::default())
        .on_window_event(companion::window_event)
        .invoke_handler(tauri::generate_handler![
            companion::set_companion_window,
            hub::connect,
            hub::disconnect,
            hub::hub_call
        ])
        .run(tauri::generate_context!())
        .expect("Unable to start YADA");
}
