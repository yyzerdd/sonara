//! A song's bytes, as far as they have arrived. The browser fetches them.

use std::{
    io::{self, Read, Seek, SeekFrom},
    sync::{atomic::AtomicBool, Arc, Mutex, MutexGuard},
};

use symphonia::core::io::MediaSource;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Fail {
    /// Here it means "not yet".
    Network,
    Unplayable,
    #[allow(dead_code)] // Named by the shared decoder. Nothing is cancelled here.
    Cancelled,
}

#[derive(Default)]
struct State {
    data: Vec<u8>,
    /// Parts of `data` that have arrived: sorted, never touching.
    have: Vec<(u64, u64)>,
    length: Option<u64>,
    ranges: bool,
    started: bool,
    /// Where the decoder reads next.
    place: u64,
    wanted: Option<u64>,
}

impl State {
    fn end_of_part(&self, at: u64) -> Option<u64> {
        self.have.iter().find(|p| p.0 <= at && at < p.1).map(|p| p.1)
    }
}

#[derive(Default)]
pub struct Source(Mutex<State>);

impl Source {
    fn state(&self) -> MutexGuard<'_, State> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn start(&self, length: Option<u64>, ranges: bool) {
        let mut state = self.state();
        state.length = length;
        state.ranges = ranges;
        state.started = true;
        if let Some(length) = length {
            state.data.reserve_exact(length as usize);
        }
    }

    pub fn room(&self, at: usize, count: usize) -> *mut u8 {
        let mut state = self.state();
        if state.data.len() < at + count {
            state.data.resize(at + count, 0);
        }
        state.data[at..].as_mut_ptr()
    }

    pub fn wrote(&self, at: u64, count: u64) {
        let mut state = self.state();
        state.have.push((at, at + count));
        state.have.sort_unstable();
        let mut joined: Vec<(u64, u64)> = Vec::new();
        for part in state.have.drain(..) {
            match joined.last_mut() {
                Some(last) if part.0 <= last.1 => last.1 = last.1.max(part.1),
                _ => joined.push(part),
            }
        }
        state.have = joined;
    }

    pub fn finish(&self, length: u64) {
        self.state().length = Some(length);
    }

    pub fn missing(&self, from: u64) -> Option<u64> {
        let state = self.state();
        let length = state.length?;
        let next = |at: u64| Some(state.end_of_part(at).unwrap_or(at)).filter(|at| *at < length);
        next(from).or_else(|| next(0))
    }

    pub fn wanted(&self) -> u64 {
        self.state().wanted.unwrap_or(0)
    }

    pub fn place(&self) -> u64 {
        self.state().place
    }

    pub fn has(&self, at: u64, count: u64) -> bool {
        let state = self.state();
        let end = state.end_of_part(at).unwrap_or(at);
        end - at >= count || state.length.is_some_and(|length| end >= length)
    }

    pub fn reset(&self) {
        self.state().wanted = None;
    }

    // The rest is what the shared decoder asks of a source.

    pub fn failed(&self) -> Option<Fail> {
        self.state().wanted.map(|_| Fail::Network)
    }

    pub fn has_up_to(&self, fraction: f64) -> bool {
        let state = self.state();
        let length = state.length.unwrap_or(u64::MAX) as f64;
        state.end_of_part(0).unwrap_or(0) as f64 >= length * fraction
    }

    pub fn seekable(&self, _: &AtomicBool) -> Result<bool, Fail> {
        let state = self.state();
        if state.started { Ok(state.ranges) } else { Err(Fail::Network) }
    }
}

pub struct Reader {
    pub source: Arc<Source>,
    #[allow(dead_code)]
    pub cancel: Arc<AtomicBool>,
    pub seekable: bool,
    pub at: u64,
}

impl Read for Reader {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        let mut state = self.source.state();
        let count = match state.end_of_part(self.at) {
            Some(end) => out.len().min((end - self.at) as usize),
            None if state.length.is_some_and(|length| self.at >= length) => 0,
            None => {
                state.wanted = Some(self.at);
                return Err(io::Error::other("not here yet"));
            }
        };
        let from = self.at as usize;
        out[..count].copy_from_slice(&state.data[from..from + count]);
        self.at += count as u64;
        state.place = self.at;
        Ok(count)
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
        self.source.state().place = self.at;
        Ok(self.at)
    }
}

impl MediaSource for Reader {
    fn is_seekable(&self) -> bool {
        self.seekable
    }

    fn byte_len(&self) -> Option<u64> {
        if self.seekable { self.source.state().length } else { None }
    }
}
