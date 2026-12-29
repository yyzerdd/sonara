//! The sound card's side: a queue of samples and a stream that empties it.

use std::{
    collections::VecDeque,
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Arc, Mutex, MutexGuard,
    },
};

use cpal::{
    traits::{DeviceTrait, HostTrait, StreamTrait},
    ErrorKind, FromSample, SampleFormat, SizedSample, Stream, StreamConfig,
};

use super::source::Fail;

/// Marks the frame where a song, or a new place in it, begins.
#[derive(Clone, Copy, Debug)]
pub struct Mark {
    pub at: u64,
    pub id: u64,
    pub seq: u64,
    pub start_ms: u64,
}

/// What happens once the queue runs dry.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum End {
    Finished(u64),
    Failed(u64, Fail),
}

#[derive(Default)]
pub struct Queue {
    samples: VecDeque<f32>,
    played: u64,
    marks: VecDeque<Mark>,
    end: Option<End>,
    /// Counts endings, so each is announced once.
    ends: u64,
    pub rate: u32,
    /// Waiting for a little more before starting, so it doesn't stutter.
    pub filling: bool,
    /// Ran dry mid-song. Gather more this time, for one pause instead of many.
    ran_dry: bool,
}

impl Queue {
    /// Frames ready to play.
    pub fn ready(&self) -> u64 {
        self.samples.len() as u64 / 2
    }

    pub fn push(&mut self, samples: &[f32]) {
        self.samples.extend(samples);
    }

    /// The next song begins `after` frames past what's queued now.
    pub fn mark(&mut self, id: u64, seq: u64, start_ms: u64, after: u64) {
        let at = self.played + self.ready() + after;
        self.end = None;
        self.marks.push_back(Mark { at, id, seq, start_ms });
    }

    pub fn current(&mut self) -> Option<Mark> {
        while self.marks.get(1).is_some_and(|next| next.at <= self.played) {
            self.marks.pop_front();
        }
        self.marks.front().copied().filter(|mark| mark.at <= self.played)
    }

    pub fn position_ms(&mut self) -> Option<(Mark, u64)> {
        let mark = self.current()?;
        let rate = u64::from(self.rate.max(1));
        Some((mark, mark.start_ms + (self.played - mark.at) * 1000 / rate))
    }

    /// Nothing follows what's queued. Forgotten when something does.
    pub fn finish(&mut self, end: End) {
        if self.end.is_none() {
            self.end = Some(end);
            self.ends += 1;
        }
    }

    pub fn finished(&self) -> bool {
        self.end.is_some()
    }

    /// Something was chosen to follow song `id`. If that song broke, its failure
    /// still has to be heard, or the next one would begin in its place.
    pub fn carry_on(&mut self, id: u64) {
        if !matches!(self.end, Some(End::Failed(broken, _)) if broken == id) {
            self.end = None;
        }
    }

    /// The ending, once everything before it has been heard.
    pub fn over(&self) -> Option<(u64, End)> {
        self.end.filter(|_| self.ready() == 0).map(|end| (self.ends, end))
    }

    /// Empties the queue. While playing, a few milliseconds stay to fade out.
    pub fn clear(&mut self, playing: bool) {
        if !playing {
            self.samples.clear();
        }
        const TAIL: usize = 256;
        self.samples.truncate(TAIL * 2);
        let frames = self.samples.len() / 2;
        for (i, sample) in self.samples.iter_mut().enumerate() {
            *sample *= 1.0 - (i / 2 + 1) as f32 / frames as f32;
        }
        self.marks.clear();
        self.end = None;
        self.filling = true;
        self.ran_dry = false;
    }

    /// Takes back a song that is queued but not heard yet.
    pub fn take_back(&mut self, id: u64) {
        if let Some(i) = self.marks.iter().position(|m| m.id == id) {
            let keep = self.marks[i].at.saturating_sub(self.played) as usize;
            self.samples.truncate(keep * 2);
            self.marks.truncate(i);
        }
        self.end = None;
    }
}

#[derive(Default)]
pub struct Shared {
    queue: Mutex<Queue>,
    pub playing: AtomicBool,
    /// 0 to 1, as f32 bits.
    pub volume: AtomicU32,
    /// The device is gone and the stream has to be built again.
    pub lost: AtomicBool,
    /// Headphones came off on a phone. Music should stop, not move to the speaker.
    pub unplugged: AtomicBool,
}

impl Shared {
    pub fn clear(&self) {
        let playing = self.playing.load(Ordering::Relaxed);
        self.queue().clear(playing);
    }

    pub fn queue(&self) -> MutexGuard<'_, Queue> {
        self.queue.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// Tells iOS this is music: it plays with the screen locked and the ring switch
/// off, and stops other apps' sound. Only called when there's something to play.
#[cfg(target_os = "ios")]
fn claim_sound() {
    use objc2_avf_audio::{AVAudioSession, AVAudioSessionCategoryPlayback};
    static ONCE: std::sync::Once = std::sync::Once::new();
    unsafe {
        let session = AVAudioSession::sharedInstance();
        // Once, because setting it counts as a device change, which builds a new stream.
        ONCE.call_once(|| {
            if let Some(category) = AVAudioSessionCategoryPlayback {
                let _ = session.setCategory_error(category);
            }
        });
        let _ = session.setActive_error(true);
    }
}

pub struct Output {
    stream: Stream,
    pub rate: u32,
}

impl Output {
    pub fn open(shared: &Arc<Shared>) -> Option<Self> {
        #[cfg(target_os = "ios")]
        claim_sound();
        let device = cpal::default_host().default_output_device()?;
        let supported = device.default_output_config().ok()?;
        let format = supported.sample_format();
        let config: StreamConfig = supported.into();
        let rate = config.sample_rate;
        let stream = match format {
            SampleFormat::F32 => build::<f32>(&device, config, shared),
            SampleFormat::I16 => build::<i16>(&device, config, shared),
            SampleFormat::I24 => build::<cpal::I24>(&device, config, shared),
            SampleFormat::I32 => build::<i32>(&device, config, shared),
            SampleFormat::U8 => build::<u8>(&device, config, shared),
            SampleFormat::F64 => build::<f64>(&device, config, shared),
            _ => None,
        }?;
        stream.play().ok()?;
        shared.lost.store(false, Ordering::Relaxed);
        shared.queue().rate = rate;
        Some(Self { stream, rate })
    }

    pub fn rest(&self) {
        let _ = self.stream.pause();
    }

    pub fn wake(&self) {
        #[cfg(target_os = "ios")]
        claim_sound();
        let _ = self.stream.play();
    }
}

fn build<T>(device: &cpal::Device, config: StreamConfig, shared: &Arc<Shared>) -> Option<Stream>
where
    T: SizedSample + FromSample<f32>,
{
    let channels = config.channels as usize;
    let fade = 1.0 / (config.sample_rate as f32 * 0.015);
    let (enough, plenty) = (u64::from(config.sample_rate) / 4, u64::from(config.sample_rate) * 5 / 2);
    let (player, watcher) = (shared.clone(), shared.clone());
    let mut gain = 0.0f32;
    device
        .build_output_stream(
            config,
            move |data: &mut [T], _: &cpal::OutputCallbackInfo| {
                let playing = player.playing.load(Ordering::Relaxed);
                let volume = f32::from_bits(player.volume.load(Ordering::Relaxed));
                let target = if playing { volume } else { 0.0 };
                let mut queue = player.queue();
                if queue.filling && (queue.ready() >= if queue.ran_dry { plenty } else { enough } || queue.end.is_some()) {
                    queue.filling = false;
                    queue.ran_dry = false;
                }
                // A cleared queue still holds its short fade. Let that out.
                let open = !queue.filling || queue.marks.is_empty();
                for frame in data.chunks_mut(channels) {
                    let step = target - gain;
                    gain += step.clamp(-fade, fade);
                    let (mut left, mut right) = (0.0, 0.0);
                    if open && (playing || gain > 0.0) {
                        if let (Some(l), Some(r)) = (queue.samples.pop_front(), queue.samples.pop_front()) {
                            (left, right) = (l * gain, r * gain);
                            queue.played += 1;
                        } else if queue.end.is_none() {
                            queue.filling = true;
                            queue.ran_dry = !queue.marks.is_empty();
                        }
                    }
                    if channels == 1 {
                        frame[0] = T::from_sample((left + right) * 0.5);
                        continue;
                    }
                    for (i, out) in frame.iter_mut().enumerate() {
                        *out = T::from_sample(match i {
                            0 => left,
                            1 => right,
                            _ => 0.0,
                        });
                    }
                }
            },
            move |error| {
                if cfg!(target_os = "ios") && error.kind() == ErrorKind::DeviceChanged {
                    watcher.unplugged.store(true, Ordering::Relaxed);
                }
                if matches!(error.kind(), ErrorKind::DeviceNotAvailable | ErrorKind::StreamInvalidated) {
                    watcher.lost.store(true, Ordering::Relaxed);
                }
            },
            None,
        )
        .ok()
}
