#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod hub;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(hub::Hub::default())
        .invoke_handler(tauri::generate_handler![
            hub::connect,
            hub::disconnect,
            hub::hub_call
        ])
        .run(tauri::generate_context!())
        .expect("Unable to start YADA");
}
