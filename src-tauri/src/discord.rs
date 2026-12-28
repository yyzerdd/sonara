//! Shows the current song on the user's Discord profile, through the Discord app
//! running on the same computer. Off unless the user turns it on.
//!
//! Covers are never sent. Discord would need their address, and that would show
//! everyone on Discord where the user's server is.

use std::{
    sync::mpsc::{self, Receiver, RecvTimeoutError, Sender},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use discord_rich_presence::{
    activity::{Activity, ActivityType, Assets, StatusDisplayType, Timestamps},
    DiscordIpc, DiscordIpcClient,
};
use serde::Deserialize;
use tauri::State;

/// The app's public ID at discord.com/developers. Its name there is what people
/// see after "Listening to". Without one, the setting stays hidden.
const CLIENT_ID: &str = "1587227109829517342";
const LOGO: &str = "https://raw.githubusercontent.com/yyzerdd/sonara/main/public/icon-512.png";

/// Discord ignores updates that come faster than about five in twenty seconds.
const PACE: Duration = Duration::from_secs(4);
/// Says the same thing again now and then, in case Discord was restarted.
const REFRESH: Duration = Duration::from_secs(20);

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Song {
    title: String,
    artist: String,
    album: String,
    position_ms: i64,
    duration_ms: i64,
}

/// A song, and when it would have started if played straight through.
struct Showing {
    song: Song,
    began: i64,
}

pub struct Discord(Sender<Option<Showing>>);

impl Discord {
    pub fn start() -> Self {
        let (sender, inbox) = mpsc::channel();
        thread::Builder::new()
            .name("discord".into())
            .spawn(move || run(inbox))
            .expect("no discord thread");
        Self(sender)
    }
}

#[tauri::command]
pub fn discord_available() -> bool {
    !CLIENT_ID.is_empty()
}

/// Shows a song, or clears the status when there is none.
#[tauri::command]
pub fn discord_show(discord: State<Discord>, song: Option<Song>) {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64);
    let _ = discord.0.send(song.map(|song| Showing {
        began: now - song.position_ms,
        song,
    }));
}

fn run(inbox: Receiver<Option<Showing>>) {
    let mut client: Option<DiscordIpcClient> = None;
    let mut wanted: Option<Showing> = None;
    let mut changed = false;
    let mut last = Instant::now() - PACE;
    loop {
        // With nothing to show or change, sleep until told otherwise.
        let wait = if changed {
            PACE.saturating_sub(last.elapsed())
        } else if wanted.is_some() {
            REFRESH.saturating_sub(last.elapsed())
        } else {
            Duration::from_secs(3600)
        };
        match inbox.recv_timeout(wait) {
            Ok(next) => {
                wanted = next;
                changed = true;
                // Hiding is never made to wait.
                if wanted.is_some() {
                    continue;
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
        changed = false;
        last = Instant::now();
        match &wanted {
            Some(showing) => {
                // The second try is for when Discord was closed or restarted.
                for _ in 0..2 {
                    client = client.or_else(connect);
                    let Some(open) = client.as_mut() else { break };
                    if show(open, showing).is_some() {
                        break;
                    }
                    client = None;
                }
            }
            None => {
                // Disconnecting clears the status.
                if let Some(mut client) = client.take() {
                    let _ = client.clear_activity();
                    let _ = client.recv();
                    let _ = client.close();
                }
            }
        }
    }
}

fn connect() -> Option<DiscordIpcClient> {
    let mut client = DiscordIpcClient::new(CLIENT_ID);
    client.connect().ok().map(|()| client)
}

fn show(client: &mut DiscordIpcClient, Showing { song, began }: &Showing) -> Option<()> {
    let (title, artist, album) = (fit(&song.title), fit(&song.artist), fit(&song.album));
    let mut assets = Assets::new().large_image(LOGO);
    if !song.album.is_empty() {
        assets = assets.large_text(album);
    }
    let mut times = Timestamps::new().start(*began);
    if song.duration_ms > 0 {
        times = times.end(began + song.duration_ms);
    }
    let activity = Activity::new()
        .activity_type(ActivityType::Listening)
        .status_display_type(StatusDisplayType::Details)
        .details(title)
        .state(artist)
        .assets(assets)
        .timestamps(times);
    client.set_activity(activity).ok()?;
    // Every message gets an answer. Unread ones would pile up.
    client.recv().ok().map(|_| ())
}

/// Discord takes texts of 2 to 128 characters and drops the whole status otherwise.
fn fit(text: &str) -> String {
    let mut text: String = text.chars().take(128).collect();
    while text.chars().count() < 2 {
        text.push('\u{200b}');
    }
    text
}
