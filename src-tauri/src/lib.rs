mod audio;
#[cfg(desktop)]
mod discord;
#[cfg(target_os = "ios")]
mod ios;
mod keychain;
mod media;
mod network;
mod offline;

#[cfg(desktop)]
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    Emitter,
};
use tauri::Manager;

pub(crate) fn show_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        #[cfg(desktop)]
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Tray icon with playback controls. Playback state lives in the UI, so
/// transport items are forwarded there as "player-command" events.
#[cfg(desktop)]
fn create_tray(app: &tauri::App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Show Sonara", true, None::<&str>)?;
    let toggle = MenuItem::with_id(app, "toggle", "Play / Pause", true, None::<&str>)?;
    let next = MenuItem::with_id(app, "next", "Next", true, None::<&str>)?;
    let previous = MenuItem::with_id(app, "previous", "Previous", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let line = PredefinedMenuItem::separator(app)?;
    let line2 = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(
        app,
        &[&show, &line, &toggle, &next, &previous, &line2, &quit],
    )?;

    let mut tray = TrayIconBuilder::new()
        .tooltip("Sonara")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_window(app),
            "quit" => app.exit(0),
            command => {
                let _ = app.emit("player-command", command);
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let http = network::Http::new();
    let covers = http.0.clone();
    let streams = http.0.clone();
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder
        // First, so a second copy hands over before it does anything else.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show_window(app)))
        .plugin(tauri_plugin_window_state::Builder::default().build());
    let builder = builder.plugin(offline::plugin());
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    builder
        .manage(http)
        .register_asynchronous_uri_scheme_protocol("cover", move |context, request, responder| {
            let client = covers.clone();
            let app = context.app_handle();
            let folder = app.state::<offline::Offline>().folder.clone();
            let cache = app.path().app_cache_dir().ok().map(|dir| dir.join("covers"));
            tauri::async_runtime::spawn(async move {
                responder.respond(network::cover(client, folder, cache, request).await);
            });
        })
        .invoke_handler(tauri::generate_handler![
            #[cfg(all(target_os = "ios", debug_assertions))]
            audio::session::sound_history,
            audio::audio_load,
            audio::audio_next,
            audio::audio_seek,
            audio::audio_play,
            audio::audio_pause,
            audio::audio_volume,
            audio::audio_stop,
            #[cfg(desktop)]
            discord::discord_available,
            #[cfg(desktop)]
            discord::discord_show,
            media::media_track,
            media::media_state,
            network::http_request,
            network::discover_servers,
            offline::offline_files,
            offline::offline_read,
            offline::offline_write,
            offline::offline_delete,
            offline::offline_fetch,
            offline::offline_cancel,
            keychain::token_save,
            keychain::token_load,
            keychain::token_delete,
        ])
        .setup(move |app| {
            let folder = app.state::<offline::Offline>().folder.clone();
            app.manage(audio::Player::start(app.handle().clone(), streams, folder));
            #[cfg(desktop)]
            app.manage(discord::Discord::start());
            media::start(app);
            if let Ok(dir) = app.path().app_cache_dir() {
                network::trim_covers(dir.join("covers"));
            }
            #[cfg(target_os = "ios")]
            ios::settle(app);
            // Some Linux desktops have no tray support. The app should still open.
            #[cfg(desktop)]
            if let Err(error) = create_tray(app) {
                eprintln!("Tray icon unavailable: {error}");
            }
            #[cfg(not(desktop))]
            let _ = app;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Sonara");
}
