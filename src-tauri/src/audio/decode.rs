//! Turns a source into stereo samples, and fits them to the output's rate.

use std::{
    panic::{catch_unwind, AssertUnwindSafe},
    sync::{atomic::AtomicBool, atomic::Ordering, Arc},
};

use audioadapter_buffers::direct::InterleavedSlice;
use rubato::{Fft, FixedSync, Indexing, Resampler};
use symphonia::core::{
    codecs::audio::{well_known::CODEC_ID_MP3, AudioDecoder, AudioDecoderOptions},
    errors::Error,
    formats::{probe::Hint, FormatOptions, FormatReader, SeekMode, SeekTo, TrackType},
    io::MediaSourceStream,
    meta::MetadataOptions,
    units::Time,
};

use super::source::{Fail, Reader, Source};

pub struct Decoder {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn AudioDecoder>,
    track: u32,
    source: Arc<Source>,
    cancel: Arc<AtomicBool>,
    pub rate: u32,
    /// Frames to drop so that a seek lands exactly where it was asked to.
    skip: usize,
    /// Decoded while opening, to learn the real sample rate.
    first: Vec<f32>,
    scratch: Vec<f32>,
}

impl Decoder {
    /// `total_ms` is the song's length, used to judge how far a seek reaches.
    pub fn open(source: Arc<Source>, cancel: Arc<AtomicBool>, seek_ms: u64, total_ms: u64) -> Result<Self, Fail> {
        guarded(|| Self::open_inner(source, cancel, seek_ms, total_ms))
    }

    fn open_inner(source: Arc<Source>, cancel: Arc<AtomicBool>, seek_ms: u64, total_ms: u64) -> Result<Self, Fail> {
        let seekable = source.seekable(&cancel)?;
        let explain = |error| explain(&source, &cancel, error);
        let reader = Reader { source: source.clone(), cancel: cancel.clone(), seekable, at: 0 };
        let stream = MediaSourceStream::new(Box::new(reader), Default::default());
        let mut format = symphonia::default::get_probe()
            .probe(&Hint::new(), stream, FormatOptions::default(), MetadataOptions::default())
            .map_err(explain)?;
        let track = format.default_track(TrackType::Audio).ok_or(Fail::Unplayable)?;
        let id = track.id;
        let time_base = track.time_base;
        let params = track.codec_params.as_ref().and_then(|p| p.audio()).ok_or(Fail::Unplayable)?;
        let mp3 = params.codec == CODEC_ID_MP3;
        let mut decoder = symphonia::default::get_codecs()
            .make_audio_decoder(params, &AudioDecoderOptions::default())
            .map_err(explain)?;

        let mut late = 0.0;
        if seek_ms > 0 {
            // An exact seek in an MP3 reads everything before it. Only worth it
            // when that part is already here.
            let reach = seek_ms as f64 / total_ms.max(1) as f64;
            let mode = if mp3 && !source.has_up_to(reach) { SeekMode::Coarse } else { SeekMode::Accurate };
            let time = Time::try_new((seek_ms / 1000) as i64, (seek_ms % 1000) as u32 * 1_000_000)
                .ok_or(Fail::Unplayable)?;
            let landed = format.seek(mode, SeekTo::Time { time, track_id: Some(id) }).map_err(explain)?;
            decoder.reset();
            if let Some(base) = time_base {
                let ticks = landed.required_ts.get() - landed.actual_ts.get();
                late = ticks.max(0) as f64 * f64::from(base.numer.get()) / f64::from(base.denom.get());
            }
        }

        let mut this = Self {
            format, decoder, track: id, source, cancel, rate: 0, skip: 0, first: Vec::new(), scratch: Vec::new(),
        };
        let mut first = Vec::new();
        this.read(&mut first)?;
        this.skip = (late * f64::from(this.rate)).round() as usize;
        this.trim(&mut first, 0);
        this.first = first;
        if this.rate == 0 {
            return Err(Fail::Unplayable);
        }
        Ok(this)
    }

    /// Adds some stereo samples to `out`. False at the end of the song.
    pub fn next(&mut self, out: &mut Vec<f32>) -> Result<bool, Fail> {
        if !self.first.is_empty() {
            out.append(&mut self.first);
            return Ok(true);
        }
        let start = out.len();
        let more = guarded(|| self.read(out))?;
        self.trim(out, start);
        Ok(more)
    }

    fn trim(&mut self, out: &mut Vec<f32>, start: usize) {
        let drop = (self.skip * 2).min(out.len() - start);
        out.drain(start..start + drop);
        self.skip -= drop / 2;
    }

    fn read(&mut self, out: &mut Vec<f32>) -> Result<bool, Fail> {
        loop {
            let packet = match self.format.next_packet() {
                Ok(Some(packet)) => packet,
                Ok(None) | Err(Error::ResetRequired) => return Ok(false),
                Err(Error::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(false),
                Err(e) => return Err(explain(&self.source, &self.cancel, e)),
            };
            if packet.track_id != self.track {
                continue;
            }
            let audio = match self.decoder.decode(&packet) {
                Ok(audio) => audio,
                // One damaged packet is a click. It isn't worth stopping for.
                Err(Error::DecodeError(_)) => continue,
                Err(e) => return Err(explain(&self.source, &self.cancel, e)),
            };
            let channels = audio.spec().channels().count();
            self.rate = audio.spec().rate();
            self.scratch.resize(audio.samples_interleaved(), 0.0);
            audio.copy_to_slice_interleaved(&mut self.scratch);
            if self.scratch.is_empty() || channels == 0 {
                continue;
            }
            to_stereo(&self.scratch, channels, out);
            return Ok(true);
        }
    }
}

/// A decoder tripping over a strange file must not take the player down.
fn guarded<T>(work: impl FnOnce() -> Result<T, Fail>) -> Result<T, Fail> {
    catch_unwind(AssertUnwindSafe(work)).unwrap_or(Err(Fail::Unplayable))
}

fn explain(source: &Source, cancel: &AtomicBool, _: Error) -> Fail {
    if cancel.load(Ordering::Relaxed) {
        return Fail::Cancelled;
    }
    source.failed().unwrap_or(Fail::Unplayable)
}

fn to_stereo(samples: &[f32], channels: usize, out: &mut Vec<f32>) {
    match channels {
        1 => out.extend(samples.iter().flat_map(|s| [*s, *s])),
        2 => out.extend_from_slice(samples),
        // Front, center, bass, then surround, as FLAC, WAV and MP4 order them.
        _ => {
            for frame in samples.chunks_exact(channels) {
                let center = if channels == 4 { 0.0 } else { frame[2] * 0.707 };
                let back = if channels == 4 { 2 } else if channels == 5 { 3 } else { 4 };
                let side = |i: usize| frame.get(i).copied().unwrap_or(0.0) * 0.707;
                out.push((frame[0] + center + side(back)) * 0.42);
                out.push((frame[1] + center + side(back + 1)) * 0.42);
            }
        }
    }
}

const CHUNK: usize = 1024;

/// Converts sample rates. It keeps running across songs of the same rate, so
/// nothing is lost or added where they join.
pub struct Converter {
    from: u32,
    to: u32,
    engine: Option<Fft<f32>>,
    waiting: Vec<f32>,
    /// The filter's own delay, still to be cut from the front.
    skip: usize,
    frames_in: u64,
    frames_out: u64,
}

impl Converter {
    pub fn new(from: u32, to: u32) -> Result<Self, Fail> {
        let engine = if from == to {
            None
        } else {
            let made = Fft::new(from as usize, to as usize, CHUNK, 2, FixedSync::Input);
            Some(made.map_err(|_| Fail::Unplayable)?)
        };
        let skip = engine.as_ref().map_or(0, |e| e.output_delay());
        Ok(Self { from, to, engine, waiting: Vec::new(), skip, frames_in: 0, frames_out: 0 })
    }

    pub fn fits(&self, from: u32, to: u32) -> bool {
        self.from == from && self.to == to
    }

    fn due(&self) -> u64 {
        (self.frames_in as f64 * f64::from(self.to) / f64::from(self.from)).round() as u64
    }

    /// Output frames that belong to what went in, but haven't come out yet.
    pub fn owed(&self) -> u64 {
        self.due().saturating_sub(self.frames_out)
    }

    pub fn push(&mut self, samples: &[f32], out: &mut Vec<f32>) {
        self.frames_in += samples.len() as u64 / 2;
        if self.engine.is_none() {
            self.frames_out = self.frames_in;
            out.extend_from_slice(samples);
            return;
        }
        self.waiting.extend_from_slice(samples);
        self.run(out);
    }

    /// Brings out what is still inside. The converter is finished afterwards.
    pub fn finish(&mut self, out: &mut Vec<f32>) {
        let start = out.len();
        let owed = self.owed() as usize;
        while self.engine.is_some() && (out.len() - start) / 2 < owed {
            let padded = self.waiting.len() + CHUNK * 2;
            self.waiting.resize(padded, 0.0);
            self.run(out);
        }
        out.truncate(start + owed * 2);
    }

    fn run(&mut self, out: &mut Vec<f32>) {
        let Some(engine) = self.engine.as_mut() else { return };
        let mut used = 0;
        loop {
            let need = engine.input_frames_next();
            if self.waiting.len() / 2 - used < need {
                break;
            }
            let room = engine.output_frames_next();
            let start = out.len();
            out.resize(start + room * 2, 0.0);
            let input = &self.waiting[used * 2..(used + need) * 2];
            let made = match (
                InterleavedSlice::new(input, 2, need),
                InterleavedSlice::new_mut(&mut out[start..], 2, room),
            ) {
                (Ok(input), Ok(mut output)) => engine
                    .process_into_buffer(&input, &mut output, None::<&Indexing>)
                    .map_or(0, |(_, made)| made),
                _ => 0,
            };
            out.truncate(start + made * 2);
            let cut = self.skip.min(made);
            out.drain(start..start + cut * 2);
            self.skip -= cut;
            self.frames_out += (made - cut) as u64;
            used += need;
        }
        self.waiting.drain(..used * 2);
    }
}
