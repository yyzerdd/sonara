//! Plays music. One thread decodes about a second ahead into a queue that the
//! sound card empties. The next song is decoded straight after the current one
//! into the same queue, which is what makes playback gapless.

mod decode;
mod output;
#[cfg(target_os = "ios")]
pub mod session;
mod source;

use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, RecvTimeoutError, Sender},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

use reqwest::Client;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::offline;
use decode::{Converter, Decoder};
use output::{End, Output, Shared};
use source::{Fail, Source};

/// How far ahead to decode, in milliseconds.
const AHEAD_MS: u64 = 1000;
/// The same after running dry, when the connection can't quite keep up.
const AHEAD_AFTER_GAP_MS: u64 = 3000;
/// When to start fetching the next song if this one is still downloading.
const PREFETCH_MS: u64 = 30_000;

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Song {
    /// Names this one playing of the song, not the song itself.
    id: u64,
    url: String,
    /// The same song from a later point, with {ticks} for the time in units of
    /// 100 nanoseconds. Used when the server converts the file as it sends it.
    url_from: String,
    authorization: String,
    duration_ms: u64,
    /// "account/name" of a downloaded copy, which is then used instead.
    file: Option<String>,
}

enum Command {
    Load { song: Song, seq: u64, at_ms: u64 },
    Next { after: u64, song: Option<Song> },
    Seek { seq: u64, at_ms: u64 },
    Opened { token: u64, result: Result<(Decoder, Arc<Source>, u64), Fail> },
    Wake,
    Stop,
}

/// What the UI hears about. `id` is the playing the news is about.
#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum News {
    /// A new `id` here means playback moved on to the next song.
    Time { id: u64, seq: u64, ms: u64 },
    Waiting { id: u64, on: bool },
    Ended { id: u64 },
    Failed { id: u64, reason: &'static str },
}

pub struct Player {
    commands: Sender<Command>,
    shared: Arc<Shared>,
    /// Interrupts the decoder if it's waiting for the network.
    busy: Arc<Mutex<Option<Arc<AtomicBool>>>>,
}

impl Player {
    pub fn start(app: AppHandle, client: Client, folder: PathBuf) -> Self {
        let (commands, inbox) = mpsc::channel();
        let shared = Arc::new(Shared::default());
        let busy = Arc::new(Mutex::new(None));
        let engine = Engine {
            inbox,
            commands: commands.clone(),
            client,
            folder,
            app: app.clone(),
            shared: shared.clone(),
            busy: busy.clone(),
            output: None,
            converter: None,
            previous: None,
            current: None,
            next: None,
            token: 0,
            idle_since: None,
            resume: false,
        };
        #[cfg(target_os = "ios")]
        session::watch(shared.clone());
        thread::Builder::new().name("audio".into()).spawn(move || engine.run()).expect("no audio thread");
        let watched = shared.clone();
        thread::Builder::new().name("audio-news".into()).spawn(move || report(app, watched)).expect("no audio thread");
        Self { commands, shared, busy }
    }

    fn interrupt(&self, command: Command) {
        if let Some(cancel) = self.busy.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
            cancel.store(true, Ordering::Relaxed);
        }
        let _ = self.commands.send(command);
    }
}

#[tauri::command]
pub fn audio_load(player: State<Player>, song: Song, seq: u64, at_ms: u64) {
    player.interrupt(Command::Load { song, seq, at_ms });
}

/// `after` is the playing this follows. Ignored if that one is already over.
#[tauri::command]
pub fn audio_next(player: State<Player>, after: u64, song: Option<Song>) {
    let _ = player.commands.send(Command::Next { after, song });
}

#[tauri::command]
pub fn audio_seek(player: State<Player>, seq: u64, at_ms: u64) {
    player.interrupt(Command::Seek { seq, at_ms });
}

#[tauri::command]
pub fn audio_play(player: State<Player>) {
    player.shared.playing.store(true, Ordering::Relaxed);
    let _ = player.commands.send(Command::Wake);
}

#[tauri::command]
pub fn audio_pause(player: State<Player>) {
    player.shared.playing.store(false, Ordering::Relaxed);
}

#[tauri::command]
pub fn audio_volume(player: State<Player>, volume: f32) {
    // Ears hear loudness on a curve, so the slider follows one.
    let level = volume.clamp(0.0, 1.0).powi(2);
    player.shared.volume.store(level.to_bits(), Ordering::Relaxed);
}

#[tauri::command]
pub fn audio_stop(player: State<Player>) {
    player.shared.playing.store(false, Ordering::Relaxed);
    player.interrupt(Command::Stop);
}

/// Tells the UI what is being heard, a few times a second.
fn report(app: AppHandle, shared: Arc<Shared>) {
    let mut last = (0, 0, u64::MAX);
    let mut waiting = false;
    let mut announced = 0;
    let mut starved = 0;
    loop {
        thread::sleep(Duration::from_millis(100));
        let playing = shared.playing.load(Ordering::Relaxed);
        let (place, filling, end) = {
            let mut queue = shared.queue();
            let place = queue.position_ms();
            let over = queue.over().filter(|(count, _)| *count != announced);
            if let Some((count, _)) = over {
                announced = count;
            }
            (place, queue.filling && !queue.finished(), over.map(|(_, end)| end))
        };
        let id = place.map_or(last.0, |(mark, _)| mark.id);
        if let Some((mark, ms)) = place {
            let now = (mark.id, mark.seq, ms / 250);
            if now != last {
                last = now;
                let _ = app.emit("audio", News::Time { id: mark.id, seq: mark.seq, ms });
            }
        }
        // Brief waits are normal at the start of a song. Only mention long ones.
        starved = if filling && playing { starved + 1 } else { 0 };
        if waiting != (starved >= 4) {
            waiting = !waiting;
            let _ = app.emit("audio", News::Waiting { id, on: waiting });
        }
        match end {
            Some(End::Finished(id)) => {
                let _ = app.emit("audio", News::Ended { id });
            }
            Some(End::Failed(id, fail)) => {
                let reason = match fail {
                    Fail::Network => "network",
                    Fail::Gone => "gone",
                    Fail::SignedOut => "signedOut",
                    Fail::Unplayable | Fail::Cancelled => "unplayable",
                };
                let _ = app.emit("audio", News::Failed { id, reason });
            }
            None => {}
        }
    }
}

/// Tells whoever holds a copy to give up as soon as this is dropped.
struct Lease(Arc<AtomicBool>);

impl Lease {
    fn new() -> Self {
        Self(Arc::new(AtomicBool::new(false)))
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

/// A song that is being opened, decoded, or has just been decoded to its end.
struct Voice {
    song: Song,
    seq: u64,
    source: Arc<Source>,
    token: u64,
    lease: Lease,
    decoder: Option<Decoder>,
    start_ms: u64,
    done: bool,
}

struct Upcoming {
    song: Song,
    /// Set once it's worth fetching.
    voice: Option<Voice>,
    failed: Option<Fail>,
}

struct Engine {
    inbox: Receiver<Command>,
    commands: Sender<Command>,
    client: Client,
    /// Where downloaded songs are.
    folder: PathBuf,
    app: AppHandle,
    shared: Arc<Shared>,
    busy: Arc<Mutex<Option<Arc<AtomicBool>>>>,
    output: Option<Output>,
    converter: Option<Converter>,
    /// Decoded to its end, but still being heard.
    previous: Option<Voice>,
    /// Being decoded.
    current: Option<Voice>,
    next: Option<Upcoming>,
    token: u64,
    idle_since: Option<Instant>,
    /// Music was playing when a call or another app took over.
    resume: bool,
}

impl Engine {
    fn run(mut self) {
        loop {
            let worked = self.work();
            let wait = Duration::from_millis(if worked { 0 } else { 20 });
            match self.inbox.recv_timeout(wait) {
                Ok(command) => self.handle(command),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
    }

    fn handle(&mut self, command: Command) {
        match command {
            Command::Load { song, seq, at_ms } => {
                self.next = None;
                self.previous = None;
                self.current = None;
                self.converter = None;
                self.shared.clear();
                self.idle_since = None;
                if !self.ensure_output() {
                    let _ = self.app.emit("audio", News::Failed { id: song.id, reason: "device" });
                }
                let source = self.source(&song);
                self.begin(song, source, seq, at_ms);
            }
            Command::Seek { seq, at_ms } => self.seek(seq, at_ms),
            Command::Next { after, song } => self.set_next(after, song),
            Command::Opened { token, result } => self.opened(token, result),
            Command::Wake => {
                self.idle_since = None;
                self.resume = false;
                if self.ensure_output() {
                    if let Some(output) = &self.output {
                        output.wake();
                    }
                } else if let Some(voice) = &self.current {
                    let _ = self.app.emit("audio", News::Failed { id: voice.song.id, reason: "device" });
                }
            }
            Command::Stop => {
                self.next = None;
                self.previous = None;
                self.current = None;
                self.converter = None;
                self.shared.clear();
            }
        }
    }

    fn source(&self, song: &Song) -> Arc<Source> {
        match &song.file {
            Some(address) => Source::file(offline::locate(&self.folder, address)),
            None => Source::open(self.client.clone(), song.url.clone(), song.authorization.clone(), 0),
        }
    }

    fn ensure_output(&mut self) -> bool {
        if self.output.is_none() {
            let (rate, place) = {
                let mut queue = self.shared.queue();
                (queue.rate, queue.position_ms())
            };
            self.output = Output::open(&self.shared);
            // What's queued was made for the old device. Make it again for this one.
            if let (Some(output), Some((mark, ms))) = (&self.output, place) {
                if output.rate != rate {
                    self.seek(mark.seq, ms);
                }
            }
        }
        self.output.is_some()
    }

    /// Opens a song on a thread of its own, since that waits for the network.
    fn open(&mut self, song: Song, source: Arc<Source>, seq: u64, at_ms: u64) -> Voice {
        self.token += 1;
        let voice = Voice {
            song, seq, source, token: self.token, lease: Lease::new(), decoder: None, start_ms: at_ms, done: false,
        };
        let (song, source, cancel) = (voice.song.clone(), voice.source.clone(), voice.lease.0.clone());
        let (token, commands, client) = (voice.token, self.commands.clone(), self.client.clone());
        thread::spawn(move || {
            let result = open_song(client, song, source, cancel, at_ms);
            let _ = commands.send(Command::Opened { token, result });
        });
        voice
    }

    fn begin(&mut self, song: Song, source: Arc<Source>, seq: u64, at_ms: u64) {
        let voice = self.open(song, source, seq, at_ms);
        self.set_current(Some(voice));
    }

    fn set_current(&mut self, voice: Option<Voice>) {
        *self.busy.lock().unwrap_or_else(|e| e.into_inner()) = voice.as_ref().map(|v| v.lease.0.clone());
        self.current = voice;
    }

    fn seek(&mut self, seq: u64, at_ms: u64) {
        self.forget_previous();
        // Close to a join, the decoder is already in the next song. Go back.
        if let Some(previous) = self.previous.take() {
            if let Some(ahead) = self.current.take() {
                self.next = Some(Upcoming { song: ahead.song.clone(), voice: None, failed: None });
            }
            self.current = Some(previous);
        }
        let Some(voice) = self.current.take() else { return };
        self.converter = None;
        self.shared.clear();
        self.begin(voice.song.clone(), voice.source.clone(), seq, at_ms);
    }

    fn set_next(&mut self, after: u64, song: Option<Song>) {
        self.forget_previous();
        if self.previous.as_ref().is_some_and(|v| v.song.id == after) {
            // The old choice is already in the queue. Take it back out.
            if let Some(ahead) = self.current.take() {
                self.shared.queue().take_back(ahead.song.id);
            }
            self.converter = None;
            let previous = self.previous.take();
            self.set_current(previous);
        }
        if self.current.as_ref().is_some_and(|v| v.song.id == after) {
            self.shared.queue().carry_on(after);
            self.next = song.map(|song| Upcoming { song, voice: None, failed: None });
        }
    }

    fn opened(&mut self, token: u64, result: Result<(Decoder, Arc<Source>, u64), Fail>) {
        if let Some(voice) = self.current.as_mut().filter(|v| v.token == token) {
            match result {
                Ok((decoder, source, start_ms)) => {
                    voice.source = source;
                    voice.start_ms = start_ms;
                    voice.decoder = Some(decoder);
                    self.shared.queue().mark(voice.song.id, voice.seq, voice.start_ms, 0);
                }
                // Something newer is on its way.
                Err(Fail::Cancelled) => {}
                Err(fail) => {
                    voice.done = true;
                    self.shared.queue().finish(End::Failed(voice.song.id, fail));
                }
            }
        } else if let Some(next) = self.next.as_mut() {
            let Some(voice) = next.voice.as_mut().filter(|v| v.token == token) else { return };
            match result {
                Ok((decoder, source, _)) => {
                    voice.source = source;
                    voice.decoder = Some(decoder);
                }
                Err(fail) => next.failed = Some(fail),
            }
        }
    }

    /// Lets go of the last song once it's no longer heard.
    fn forget_previous(&mut self) {
        if self.previous.is_some() {
            let heard = self.shared.queue().current().map(|m| m.id);
            if heard != self.previous.as_ref().map(|v| v.song.id) {
                self.previous = None;
            }
        }
    }

    /// One small step. False when there's nothing to do for a moment.
    fn work(&mut self) -> bool {
        self.forget_previous();
        self.watch_output();
        let Some(rate) = self.output.as_ref().map(|o| o.rate) else { return false };
        self.fetch_next();
        let full = {
            let queue = self.shared.queue();
            let ahead = if queue.filling { AHEAD_AFTER_GAP_MS } else { AHEAD_MS };
            queue.ready() >= u64::from(rate) * ahead / 1000
        };
        if full {
            return false;
        }
        let Some(voice) = self.current.as_mut() else { return false };
        if voice.done {
            return self.join();
        }
        let Some(decoder) = voice.decoder.as_mut() else { return false };
        if self.converter.as_ref().is_none_or(|c| !c.fits(decoder.rate, rate)) {
            // Only reached at the very start. join() handles changes between songs.
            match Converter::new(decoder.rate, rate) {
                Ok(converter) => self.converter = Some(converter),
                Err(fail) => return self.give_up(fail),
            }
        }
        let mut samples = Vec::new();
        match decoder.next(&mut samples) {
            Ok(more) => {
                if let Some(converter) = self.converter.as_mut() {
                    let mut out = Vec::new();
                    converter.push(&samples, &mut out);
                    self.shared.queue().push(&out);
                }
                if !more {
                    voice.done = true;
                    voice.decoder = None;
                }
                true
            }
            // A seek or another song is on its way in.
            Err(Fail::Cancelled) => {
                voice.decoder = None;
                false
            }
            Err(fail) => self.give_up(fail),
        }
    }

    fn give_up(&mut self, fail: Fail) -> bool {
        self.drain_converter();
        if let Some(voice) = self.current.as_mut() {
            voice.done = true;
            voice.decoder = None;
            self.shared.queue().finish(End::Failed(voice.song.id, fail));
        }
        false
    }

    fn drain_converter(&mut self) {
        if let Some(mut converter) = self.converter.take() {
            let mut out = Vec::new();
            converter.finish(&mut out);
            self.shared.queue().push(&out);
        }
    }

    /// The current song is decoded to its end: carry on with the next.
    fn join(&mut self) -> bool {
        if self.shared.queue().finished() {
            return false;
        }
        let Some(rate) = self.output.as_ref().map(|o| o.rate) else { return false };
        // A song so short that the one before it is still playing. Let it catch up.
        if self.previous.is_some() {
            return false;
        }
        let ended = self.current.as_ref().map(|v| v.song.id).unwrap_or_default();
        let Some(next) = self.next.as_mut() else {
            self.drain_converter();
            if self.current.as_ref().is_some_and(|v| v.lease.0.load(Ordering::Relaxed)) {
                return false;
            }
            self.shared.queue().finish(End::Finished(ended));
            return false;
        };
        if let Some(fail) = next.failed {
            let id = next.song.id;
            self.drain_converter();
            self.shared.queue().finish(End::Failed(id, fail));
            self.next = None;
            return false;
        }
        let Some(from) = next.voice.as_ref().and_then(|v| v.decoder.as_ref()).map(|d| d.rate) else {
            return false;
        };
        if self.converter.as_ref().is_some_and(|c| !c.fits(from, rate)) {
            self.drain_converter();
        }
        let owed = self.converter.as_ref().map_or(0, |c| c.owed());
        let voice = self.next.take().and_then(|n| n.voice);
        if let Some(mut voice) = voice {
            // A seek may have come after this one was opened.
            voice.seq = self.current.as_ref().map_or(voice.seq, |v| v.seq);
            self.shared.queue().mark(voice.song.id, voice.seq, 0, owed);
            self.previous = self.current.take();
            self.set_current(Some(voice));
        }
        true
    }

    /// Starts on the next song once the current one no longer needs the network.
    fn fetch_next(&mut self) {
        let Some(current) = self.current.as_ref() else { return };
        if self.next.as_ref().is_none_or(|n| n.voice.is_some()) {
            return;
        }
        let place = self.shared.queue().position_ms();
        let left = place.map_or(u64::MAX, |(_, ms)| current.song.duration_ms.saturating_sub(ms));
        if !(current.done || current.source.complete() || left < PREFETCH_MS) {
            return;
        }
        let Some(song) = self.next.as_ref().map(|n| n.song.clone()) else { return };
        let seq = current.seq;
        let source = self.source(&song);
        let voice = self.open(song, source, seq, 0);
        if let Some(next) = self.next.as_mut() {
            next.voice = Some(voice);
        }
    }

    /// Moves to the new default device if ours was unplugged, and lets go of the
    /// sound card during a pause.
    fn watch_output(&mut self) {
        let phone = cfg!(target_os = "ios");
        if self.shared.unplugged.swap(false, Ordering::Relaxed) && self.shared.playing.swap(false, Ordering::Relaxed) {
            let _ = self.app.emit("player-command", "pause");
        }
        if self.shared.interrupted.swap(false, Ordering::Relaxed) && self.shared.playing.swap(false, Ordering::Relaxed) {
            self.resume = true;
            let _ = self.app.emit("player-command", "pause");
        }
        if self.shared.returned.swap(false, Ordering::Relaxed) && std::mem::take(&mut self.resume) {
            // From here rather than the page, which may be asleep after a long call.
            self.shared.playing.store(true, Ordering::Relaxed);
            let _ = self.commands.send(Command::Wake);
            let _ = self.app.emit("player-command", "play");
        }
        let playing = self.shared.playing.load(Ordering::Relaxed);
        // On a phone, a change of device while paused is another app at work, such
        // as one that opened the microphone. Leave it alone. Playing sorts it out.
        if self.shared.lost.load(Ordering::Relaxed) && (playing || !phone) {
            self.shared.lost.store(false, Ordering::Relaxed);
            self.output = None;
            let place = self.shared.queue().position_ms();
            if self.ensure_output() {
                if let Some((mark, ms)) = place {
                    self.seek(mark.seq, ms);
                }
            } else if let Some((mark, _)) = place {
                self.shared.playing.store(false, Ordering::Relaxed);
                let _ = self.app.emit("audio", News::Failed { id: mark.id, reason: "device" });
            }
        }
        if playing {
            self.idle_since = None;
            return;
        }
        // Long enough to fade out, and for a quick pause to cost nothing.
        let patience = Duration::from_millis(if phone { 800 } else { 10_000 });
        if self.output.is_none() || self.idle_since.get_or_insert_with(Instant::now).elapsed() <= patience {
            return;
        }
        if let Some(output) = &self.output {
            output.rest();
        }
        #[cfg(target_os = "ios")]
        {
            self.output = None;
            self.shared.lost.store(false, Ordering::Relaxed);
            // Whoever interrupted has it already. Giving it up again would mean never
            // hearing that they're done.
            if !self.resume {
                session::release();
            }
        }
        // Not again until something has played.
        self.idle_since = Some(Instant::now() + Duration::from_secs(86_400));
    }
}

fn open_song(
    client: Client, song: Song, source: Arc<Source>, cancel: Arc<AtomicBool>, at_ms: u64,
) -> Result<(Decoder, Arc<Source>, u64), Fail> {
    if source.seekable(&cancel)? {
        let decoder = Decoder::open(source.clone(), cancel, at_ms, song.duration_ms)?;
        return Ok((decoder, source, at_ms));
    }
    // Converted on the fly: ask the server to begin at that point instead.
    let source = if source.offset_ms == at_ms {
        source
    } else if at_ms == 0 {
        Source::open(client, song.url, song.authorization, 0)
    } else {
        let url = song.url_from.replace("{ticks}", &(at_ms * 10_000).to_string());
        Source::open(client, url, song.authorization, at_ms)
    };
    let decoder = Decoder::open(source.clone(), cancel, 0, song.duration_ms)?;
    Ok((decoder, source, at_ms))
}
