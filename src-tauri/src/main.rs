#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bubble;
mod companion;
mod desktop;
mod frame;
mod hub;
mod layered;
mod portrait;
mod speech;
mod voice;

fn main() {
    tauri::Builder::default()
        .manage(desktop::Bindings::default())
        .plugin(desktop::shortcuts())
        .setup(desktop::tray)
        .plugin(tauri_plugin_dialog::init())
        .manage(hub::Hub::default())
        .manage(speech::Speech::default())
        .on_window_event(companion::window_event)
        .invoke_handler(tauri::generate_handler![
            companion::set_chat_window,
            companion::decision_window,
            companion::open_chat_link,
            portrait::paint_portrait,
            portrait::hide_portrait,
            bubble::paint_bubble,
            bubble::hide_bubble,
            desktop::set_shortcuts,
            voice::transcribe,
            speech::asr_info,
            speech::assets::asr_install,
            speech::assets::asr_cancel_install,
            speech::asr_configure,
            speech::asr_start,
            speech::asr_input,
            hub::connect,
            hub::disconnect,
            hub::hub_call
        ])
        .run(tauri::generate_context!())
        .expect("Unable to start YADA");
}
