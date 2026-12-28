//! A plain C interface to the decoder, called from src/player/web/worker.ts.
//!
//! The code that matters is src-tauri/src/audio/decode.rs, shared with the
//! desktop app. A browser can't pause a thread to wait for the network, so here
//! a read that finds nothing fails, and the caller tries again once more of the
//! file has arrived.

#[path = "../../src-tauri/src/audio/decode.rs"]
mod decode;
mod source;

use std::sync::{atomic::AtomicBool, Arc};

use decode::{Converter, Decoder};
use source::{Fail, Source};

const NEEDS_DATA: i32 = -1;
const UNPLAYABLE: i32 = -2;

fn code(fail: Fail) -> i32 {
    if fail == Fail::Network { NEEDS_DATA } else { UNPLAYABLE }
}

/// Everything here runs on one thread, and handles come from `Box` or `Arc`.
pub struct Playing {
    decoder: Decoder,
    source: Arc<Source>,
}

static mut OUT: Vec<f32> = Vec::new();

#[allow(static_mut_refs)]
fn out() -> &'static mut Vec<f32> {
    unsafe { &mut OUT }
}

#[no_mangle]
pub extern "C" fn out_ptr() -> *const f32 {
    out().as_ptr()
}

#[no_mangle]
pub extern "C" fn out_len() -> usize {
    out().len()
}

#[no_mangle]
pub extern "C" fn source_new() -> *const Source {
    Arc::into_raw(Arc::new(Source::default()))
}

/// The server has answered. `length` is below 0 if it didn't say.
#[no_mangle]
pub unsafe extern "C" fn source_start(source: *const Source, length: f64, ranges: bool) {
    (*source).start((length >= 0.0).then_some(length as u64), ranges);
}

/// Makes room for bytes and says where to put them.
#[no_mangle]
pub unsafe extern "C" fn source_room(source: *const Source, at: f64, count: usize) -> *mut u8 {
    (*source).room(at as usize, count)
}

/// The bytes are in place.
#[no_mangle]
pub unsafe extern "C" fn source_wrote(source: *const Source, at: f64, count: usize) {
    (*source).wrote(at as u64, count as u64);
}

#[no_mangle]
pub unsafe extern "C" fn source_finish(source: *const Source, length: f64) {
    (*source).finish(length as u64);
}

/// The next byte still missing at or after `from`, else the first one. -1 if none.
#[no_mangle]
pub unsafe extern "C" fn source_missing(source: *const Source, from: f64) -> f64 {
    (*source).missing(from as u64).map_or(-1.0, |at| at as f64)
}

/// Where the last failed read was.
#[no_mangle]
pub unsafe extern "C" fn source_wanted(source: *const Source) -> f64 {
    (*source).wanted() as f64
}

/// Whether `count` bytes from `at` are here, or all there are.
#[no_mangle]
pub unsafe extern "C" fn source_has(source: *const Source, at: f64, count: f64) -> bool {
    (*source).has(at as u64, count as u64)
}

#[no_mangle]
pub unsafe extern "C" fn source_free(source: *const Source) {
    drop(Arc::from_raw(source));
}

/// A decoder, or a negative code.
#[no_mangle]
pub unsafe extern "C" fn decoder_open(source: *const Source, seek_ms: f64, total_ms: f64) -> i32 {
    Arc::increment_strong_count(source);
    let source = Arc::from_raw(source);
    source.reset();
    match Decoder::open(source.clone(), Arc::new(AtomicBool::new(false)), seek_ms as u64, total_ms as u64) {
        Ok(decoder) => Box::into_raw(Box::new(Playing { decoder, source })) as i32,
        Err(fail) => code(fail),
    }
}

#[no_mangle]
pub unsafe extern "C" fn decoder_rate(playing: *const Playing) -> u32 {
    (*playing).decoder.rate
}

/// Whether the next packet can be read without running out.
#[no_mangle]
pub unsafe extern "C" fn decoder_ready(playing: *const Playing) -> bool {
    let source = &(*playing).source;
    source.has(source.place(), 256 * 1024)
}

#[no_mangle]
pub unsafe extern "C" fn decoder_place(playing: *const Playing) -> f64 {
    (*playing).source.place() as f64
}

#[no_mangle]
pub unsafe extern "C" fn decoder_free(playing: *mut Playing) {
    drop(Box::from_raw(playing));
}

/// Decodes a little into `out`. 1 for more to come, 0 at the end of the song.
#[no_mangle]
pub unsafe extern "C" fn decode(playing: *mut Playing, converter: *mut Converter) -> i32 {
    let mut samples = Vec::new();
    out().clear();
    let result = (*playing).decoder.next(&mut samples);
    (*converter).push(&samples, out());
    match result {
        Ok(more) => more.into(),
        Err(fail) => code(fail),
    }
}

/// Null if the rates can't be converted.
#[no_mangle]
pub extern "C" fn converter_new(from: u32, to: u32) -> *mut Converter {
    Converter::new(from, to).map_or(std::ptr::null_mut(), |c| Box::into_raw(Box::new(c)))
}

#[no_mangle]
pub unsafe extern "C" fn converter_fits(converter: *const Converter, from: u32, to: u32) -> bool {
    (*converter).fits(from, to)
}

#[no_mangle]
pub unsafe extern "C" fn converter_owed(converter: *const Converter) -> f64 {
    (*converter).owed() as f64
}

/// Puts what's left inside into `out`.
#[no_mangle]
pub unsafe extern "C" fn converter_finish(converter: *mut Converter) {
    out().clear();
    (*converter).finish(out());
}

#[no_mangle]
pub unsafe extern "C" fn converter_free(converter: *mut Converter) {
    drop(Box::from_raw(converter));
}
