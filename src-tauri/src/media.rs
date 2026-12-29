//! Media keys and the system's now-playing panel: SMTC on Windows, MPRIS on
//! Linux, the lock screen on iPhone.

use std::{path::Path, sync::Mutex, time::Duration};

use serde::Deserialize;
use souvlaki::{
    MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig,
    SeekDirection,
};
use tauri::{App, AppHandle, Emitter, Manager, State};

use crate::offline::{self, Offline};

#[derive(Default)]
pub struct Media(Mutex<Option<MediaControls>>);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    title: String,
    artist: String,
    album: String,
    cover: Option<String>,
    duration_ms: u64,
}

pub fn start(app: &App) {
    match connect(app) {
        Ok(controls) => app.manage(Media(Mutex::new(Some(controls)))),
        Err(reason) => {
            eprintln!("Media keys unavailable: {reason}");
            app.manage(Media::default())
        }
    };
}

fn connect(app: &App) -> Result<MediaControls, String> {
    #[cfg(windows)]
    let hwnd = {
        let window = app.get_webview_window("main").ok_or("no window")?;
        Some(window.hwnd().map_err(|e| e.to_string())?.0 as *mut std::ffi::c_void)
    };
    #[cfg(not(windows))]
    let hwnd = None;
    let mut controls = MediaControls::new(PlatformConfig {
        display_name: "Sonara",
        dbus_name: "sonara",
        hwnd,
    })
    .map_err(|e| format!("{e:?}"))?;
    let handle = app.handle().clone();
    controls
        .attach(move |event| respond(&handle, event))
        .map_err(|e| format!("{e:?}"))?;
    Ok(controls)
}

fn respond(app: &AppHandle, event: MediaControlEvent) {
    let command = |name: &str| {
        let _ = app.emit("player-command", name);
    };
    let skip = |direction, by: Duration| {
        let ms = by.as_millis() as i64;
        let _ = app.emit("player-skip", if direction == SeekDirection::Forward { ms } else { -ms });
    };
    match event {
        MediaControlEvent::Play => command("play"),
        MediaControlEvent::Pause | MediaControlEvent::Stop => command("pause"),
        MediaControlEvent::Toggle => command("toggle"),
        MediaControlEvent::Next => command("next"),
        MediaControlEvent::Previous => command("previous"),
        MediaControlEvent::Seek(direction) => skip(direction, Duration::from_secs(10)),
        MediaControlEvent::SeekBy(direction, by) => skip(direction, by),
        MediaControlEvent::SetPosition(MediaPosition(at)) => {
            let _ = app.emit("player-seek", at.as_millis() as u64);
        }
        MediaControlEvent::Raise => crate::show_window(app),
        MediaControlEvent::Quit => app.exit(0),
        _ => {}
    }
}

/// Turns a cover kept on this computer into an address the system can open.
fn cover_address(cover: &str, folder: &Path) -> String {
    match cover.strip_prefix("offline:").and_then(|address| offline::locate(folder, address)) {
        #[cfg(not(windows))]
        Some(path) => format!("file://{}", path.display()),
        // Windows waits for files on the thread that draws the app, so it gets an
        // address that leads nowhere. No address would keep the last song's cover.
        #[cfg(windows)]
        Some(_) => "http://localhost:9/".into(),
        None => cover.into(),
    }
}

/// iOS only takes covers from files, so the ones on a server are fetched first.
/// The song's name is shown right away and the cover follows.
#[cfg(target_os = "ios")]
fn fetch_cover(app: AppHandle, track: Track, url: String) {
    use std::sync::atomic::{AtomicU64, Ordering};
    static LATEST: AtomicU64 = AtomicU64::new(0);
    let mine = LATEST.fetch_add(1, Ordering::Relaxed) + 1;
    let client = app.state::<crate::network::Http>().0.clone();
    tauri::async_runtime::spawn(async move {
        let Ok(response) = client.get(url).timeout(Duration::from_secs(20)).send().await else { return };
        let Ok(bytes) = response.error_for_status().map_err(drop) else { return };
        let Ok(bytes) = bytes.bytes().await else { return };
        let path = std::env::temp_dir().join("now-playing-cover");
        if LATEST.load(Ordering::Relaxed) != mine || std::fs::write(&path, bytes).is_err() {
            return;
        }
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if LATEST.load(Ordering::Relaxed) == mine {
                show(&handle.state::<Media>(), &track, Some(&format!("file://{}", path.display())));
            }
        });
    });
}

#[tauri::command]
pub fn media_track(app: AppHandle, media: State<Media>, offline: State<Offline>, track: Track) {
    let cover = track.cover.as_deref().map(|cover| cover_address(cover, &offline.folder));
    #[cfg(target_os = "ios")]
    if let Some(url) = cover.clone().filter(|cover| cover.starts_with("http")) {
        show(&media, &track, None);
        return fetch_cover(app, track, url);
    }
    let _ = app;
    show(&media, &track, cover.as_deref());
}

fn show(media: &Media, track: &Track, cover: Option<&str>) {
    if let Some(controls) = media.0.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        let _ = controls.set_metadata(MediaMetadata {
            title: Some(&track.title),
            artist: Some(&track.artist),
            album: Some(&track.album),
            cover_url: cover,
            duration: Some(Duration::from_millis(track.duration_ms)),
        });
    }
}

/// `state` is "playing", "paused" or "stopped".
#[tauri::command]
pub fn media_state(media: State<Media>, state: &str, position_ms: u64) {
    if let Some(controls) = media.0.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        let progress = Some(MediaPosition(Duration::from_millis(position_ms)));
        let _ = controls.set_playback(match state {
            "playing" => MediaPlayback::Playing { progress },
            "paused" => MediaPlayback::Paused { progress },
            _ => MediaPlayback::Stopped,
        });
    }
}
