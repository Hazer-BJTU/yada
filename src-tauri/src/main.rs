#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bubble;
mod companion;
mod desktop;
mod frame;
mod hub;
mod layered;
mod portrait;
mod runtime;
mod speech;

fn main() {
    tauri::Builder::default()
        .manage(desktop::Bindings::default())
        .manage(companion::Panels::default())
        .plugin(desktop::shortcuts())
        .setup(desktop::tray)
        .plugin(tauri_plugin_dialog::init())
        .manage(hub::Hub::default())
        .manage(runtime::Runtime::default())
        .manage(speech::Speech::default())
        .on_window_event(companion::window_event)
        .invoke_handler(tauri::generate_handler![
            companion::panel_visibility,
            companion::panel_hidden,
            companion::set_chat_window,
            companion::decision_window,
            companion::open_chat_link,
            portrait::paint_portrait,
            portrait::hide_portrait,
            bubble::paint_bubble,
            bubble::hide_bubble,
            desktop::set_shortcuts,
            speech::asr_info,
            speech::assets::asr_install,
            speech::assets::asr_cancel_install,
            speech::asr_configure,
            speech::asr_start,
            speech::asr_input,
            runtime::runtime_status,
            runtime::save_runtime,
            runtime::runtime_control,
            hub::connect,
            hub::disconnect,
            hub::hub_call
        ])
        .run(tauri::generate_context!())
        .expect("Unable to start YADA");
}
