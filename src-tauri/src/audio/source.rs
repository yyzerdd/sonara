//! Streams one audio file from the server into memory while it plays.
//!
//! The decoder reads and seeks as if it were a local file. When it wants a part
//! that hasn't arrived, the download jumps there with a Range request.

use std::{
    fs,
    io::{self, Read, Seek, SeekFrom},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Condvar, Mutex, MutexGuard,
    },
    thread,
    time::Duration,
};

use reqwest::{header, Client, StatusCode};
use symphonia::core::io::MediaSource;

/// Why a song can't go on.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Fail {
    Network,
    /// The server says the song isn't there.
    Gone,
    SignedOut,
    /// Not something this app can decode.
    Unplayable,
    /// Nobody wants it anymore. Never shown.
    Cancelled,
}

/// Jumping ahead by less than this waits for the running download instead.
const PATIENCE: u64 = 384 * 1024;
const TRIES: u32 = 6;

#[derive(Default)]
struct State {
    data: Vec<u8>,
    /// Parts of `data` that have arrived: sorted, never touching.
    have: Vec<(u64, u64)>,
    length: Option<u64>,
    /// False while the server converts the file as it sends it.
    ranges: bool,
    started: bool,
    complete: bool,
    failed: Option<Fail>,
    cursor: u64,
    wanted: Option<u64>,
    closed: bool,
}

impl State {
    fn end_of_part(&self, at: u64) -> Option<u64> {
        self.have.iter().find(|p| p.0 <= at && at < p.1).map(|p| p.1)
    }

    /// The next byte still missing at or after `from`, else the first missing one.
    fn missing(&self, from: u64) -> Option<u64> {
        let length = self.length?;
        let next = |at: u64| Some(self.end_of_part(at).unwrap_or(at)).filter(|at| *at < length);
        next(from).or_else(|| next(0))
    }

    fn store(&mut self, bytes: &[u8]) {
        let (from, to) = (self.cursor, self.cursor + bytes.len() as u64);
        if self.data.len() < to as usize {
            self.data.resize(to as usize, 0);
        }
        self.data[from as usize..to as usize].copy_from_slice(bytes);
        self.cursor = to;
        self.have.push((from, to));
        self.have.sort_unstable();
        let mut joined: Vec<(u64, u64)> = Vec::with_capacity(self.have.len());
        for part in self.have.drain(..) {
            match joined.last_mut() {
                Some(last) if part.0 <= last.1 => last.1 = last.1.max(part.1),
                _ => joined.push(part),
            }
        }
        self.have = joined;
    }
}

struct Shared {
    state: Mutex<State>,
    changed: Condvar,
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// Dropping the last handle ends the download.
pub struct Source {
    shared: Arc<Shared>,
    /// Where in the song the data begins. Above 0 only for converted files.
    pub offset_ms: u64,
}

impl Drop for Source {
    fn drop(&mut self) {
        self.shared.lock().closed = true;
    }
}

impl Source {
    pub fn open(client: Client, url: String, authorization: String, offset_ms: u64) -> Arc<Self> {
        let shared = Arc::new(Shared {
            state: Mutex::default(),
            changed: Condvar::new(),
        });
        tauri::async_runtime::spawn(download(client, url, authorization, shared.clone()));
        Arc::new(Self { shared, offset_ms })
    }

    /// A song kept on this computer.
    pub fn file(path: Option<PathBuf>) -> Arc<Self> {
        let shared = Arc::new(Shared {
            state: Mutex::default(),
            changed: Condvar::new(),
        });
        let filled = shared.clone();
        thread::spawn(move || {
            let data = path.and_then(|path| fs::read(path).ok()).filter(|data| !data.is_empty());
            let mut state = filled.lock();
            if let Some(data) = data {
                let length = data.len() as u64;
                state.data = data;
                state.have = vec![(0, length)];
                state.length = Some(length);
                state.ranges = true;
                state.started = true;
                state.complete = true;
            } else {
                state.failed = Some(Fail::Gone);
            }
            drop(state);
            filled.changed.notify_all();
        });
        Arc::new(Self { shared, offset_ms: 0 })
    }

    pub fn complete(&self) -> bool {
        self.shared.lock().complete
    }

    pub fn failed(&self) -> Option<Fail> {
        self.shared.lock().failed
    }

    /// Whether everything from the start up to this fraction has arrived.
    pub fn has_up_to(&self, fraction: f64) -> bool {
        let state = self.shared.lock();
        let length = state.length.unwrap_or(u64::MAX) as f64;
        state.end_of_part(0).unwrap_or(0) as f64 >= length * fraction
    }

    /// Waits for the server's first answer. True if any part can be fetched.
    pub fn seekable(&self, cancel: &AtomicBool) -> Result<bool, Fail> {
        let mut state = self.shared.lock();
        loop {
            if state.started {
                return Ok(state.ranges);
            }
            if let Some(fail) = state.failed {
                return Err(fail);
            }
            if cancel.load(Ordering::Relaxed) {
                return Err(Fail::Cancelled);
            }
            state = self.wait(state);
        }
    }

    fn wait<'a>(&self, state: MutexGuard<'a, State>) -> MutexGuard<'a, State> {
        let pause = Duration::from_millis(50);
        match self.shared.changed.wait_timeout(state, pause) {
            Ok((state, _)) => state,
            Err(e) => e.into_inner().0,
        }
    }
}

async fn download(client: Client, url: String, authorization: String, shared: Arc<Shared>) {
    let mut tries = 0;
    let fail = |reason| {
        shared.lock().failed = Some(reason);
        shared.changed.notify_all();
    };
    'request: loop {
        let from = {
            let mut state = shared.lock();
            if state.closed {
                return;
            }
            if let Some(wanted) = state.wanted.take() {
                state.cursor = wanted;
            }
            if state.started && state.ranges {
                let Some(at) = state.missing(state.cursor) else {
                    state.complete = true;
                    return;
                };
                state.cursor = at;
            }
            state.cursor
        };
        if tries > 0 {
            if tries >= TRIES {
                return fail(Fail::Network);
            }
            tokio::time::sleep(Duration::from_millis(250 << tries)).await;
        }
        tries += 1;

        let request = client
            .get(&url)
            .header(header::AUTHORIZATION, &authorization)
            .header(header::RANGE, format!("bytes={from}-"))
            .send();
        let Ok(Ok(mut response)) = tokio::time::timeout(Duration::from_secs(30), request).await
        else {
            continue;
        };
        let status = response.status();
        match status {
            StatusCode::OK | StatusCode::PARTIAL_CONTENT => {}
            StatusCode::UNAUTHORIZED => return fail(Fail::SignedOut),
            StatusCode::NOT_FOUND => return fail(Fail::Gone),
            _ if status.is_server_error() => continue,
            _ => return fail(Fail::Unplayable),
        }
        {
            let mut state = shared.lock();
            if status == StatusCode::PARTIAL_CONTENT {
                let total = response
                    .headers()
                    .get(header::CONTENT_RANGE)
                    .and_then(|v| v.to_str().ok()?.rsplit('/').next()?.parse().ok());
                if state.length.is_some() && total != state.length {
                    // The file was replaced while it played.
                    drop(state);
                    return fail(Fail::Network);
                }
                state.length = total;
                state.ranges = total.is_some();
            } else {
                // The whole file from the top, whatever we asked for.
                if from > 0 && !state.ranges {
                    drop(state);
                    return fail(Fail::Network);
                }
                state.cursor = 0;
                state.length = response.content_length();
                state.ranges = false;
            }
            state.started = true;
        }
        shared.changed.notify_all();

        loop {
            let chunk = tokio::time::timeout(Duration::from_secs(20), response.chunk()).await;
            let mut state = shared.lock();
            if state.closed {
                return;
            }
            match chunk {
                Ok(Ok(Some(bytes))) => {
                    tries = 0;
                    state.store(&bytes);
                    let jump = state.wanted.is_some()
                        || state.end_of_part(state.cursor).is_some();
                    drop(state);
                    shared.changed.notify_all();
                    if jump {
                        continue 'request;
                    }
                }
                Ok(Ok(None)) => {
                    if state.ranges {
                        continue 'request; // Fills any part that was skipped.
                    }
                    if state.length.is_some_and(|length| state.cursor < length) {
                        drop(state);
                        return fail(Fail::Network);
                    }
                    state.length = Some(state.cursor);
                    state.complete = true;
                    drop(state);
                    shared.changed.notify_all();
                    return;
                }
                _ => {
                    // A converted stream can't be picked up in the middle.
                    let resumable = state.ranges;
                    drop(state);
                    if resumable {
                        continue 'request;
                    }
                    return fail(Fail::Network);
                }
            }
        }
    }
}

/// One decoder's place in a source.
pub struct Reader {
    pub source: Arc<Source>,
    pub cancel: Arc<AtomicBool>,
    pub seekable: bool,
    pub at: u64,
}

impl Read for Reader {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        let mut state = self.source.shared.lock();
        loop {
            if self.cancel.load(Ordering::Relaxed) {
                return Err(io::Error::other("cancelled"));
            }
            if let Some(end) = state.end_of_part(self.at) {
                let count = out.len().min((end - self.at) as usize);
                let from = self.at as usize;
                out[..count].copy_from_slice(&state.data[from..from + count]);
                self.at += count as u64;
                return Ok(count);
            }
            if state.complete || state.length.is_some_and(|length| self.at >= length) {
                return Ok(0);
            }
            if state.failed.is_some() {
                return Err(io::Error::other("download failed"));
            }
            let near = state.cursor <= self.at && self.at - state.cursor < PATIENCE;
            if state.ranges && !near {
                state.wanted = Some(self.at);
            }
            state = self.source.wait(state);
        }
    }
}

impl Seek for Reader {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        let length = self.byte_len();
        let target = match to {
            SeekFrom::Start(at) => Some(at),
            SeekFrom::Current(by) => self.at.checked_add_signed(by),
            SeekFrom::End(by) => length.and_then(|l| l.checked_add_signed(by)),
        };
        self.at = target.ok_or_else(|| io::Error::from(io::ErrorKind::InvalidInput))?;
        Ok(self.at)
    }
}

impl MediaSource for Reader {
    fn is_seekable(&self) -> bool {
        self.seekable
    }

    fn byte_len(&self) -> Option<u64> {
        if self.seekable {
            self.source.shared.lock().length
        } else {
            None
        }
    }
}
