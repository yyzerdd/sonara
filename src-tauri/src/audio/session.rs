//! Sharing the iPhone's sound with other apps.
//!
//! An app that holds on to the sound keeps others from using the speaker and the
//! microphone. So Sonara only holds it while music plays, and never takes it back
//! by itself while paused.

use std::{
    ptr::NonNull,
    sync::{atomic::Ordering, Arc, Mutex, Once},
};

use block2::RcBlock;
use objc2_avf_audio::{
    AVAudioSession, AVAudioSessionCategoryPlayback, AVAudioSessionInterruptionNotification,
    AVAudioSessionInterruptionOptionKey, AVAudioSessionInterruptionOptions, AVAudioSessionInterruptionType,
    AVAudioSessionInterruptionTypeKey, AVAudioSessionSetActiveOptions,
};
use objc2_foundation::{NSNotification, NSNotificationCenter, NSNumber, NSString};

use super::output::Shared;

/// Says this is music: it plays with the screen locked and the ring switch off,
/// and stops other apps' sound.
pub fn claim() {
    static ONCE: Once = Once::new();
    let result = unsafe {
        let session = AVAudioSession::sharedInstance();
        // Once, because setting it counts as a device change, which builds a new stream.
        ONCE.call_once(|| {
            if let Some(category) = AVAudioSessionCategoryPlayback {
                let _ = session.setCategory_error(category);
            }
        });
        session.setActive_error(true)
    };
    note("claimed", result.is_ok());
}

/// Lets other apps have the sound. The stream has to be stopped before this.
pub fn release() {
    let result = unsafe {
        AVAudioSession::sharedInstance()
            .setActive_withOptions_error(false, AVAudioSessionSetActiveOptions::NotifyOthersOnDeactivation)
    };
    note("released", result.is_ok());
}

static HISTORY: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Kept in test builds only, for tour.ts.
fn note(what: &str, worked: bool) {
    if cfg!(debug_assertions) {
        HISTORY.lock().unwrap_or_else(|e| e.into_inner()).push(format!("{what} {worked}"));
    }
}

#[cfg(debug_assertions)]
#[tauri::command]
pub fn sound_history() -> Vec<String> {
    HISTORY.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

/// Listens for calls, Siri and other apps that take over.
pub fn watch(shared: Arc<Shared>) {
    let block = RcBlock::new(move |notice: NonNull<NSNotification>| {
        let notice = unsafe { notice.as_ref() };
        let Some(kind) = number(notice, unsafe { AVAudioSessionInterruptionTypeKey }) else { return };
        if AVAudioSessionInterruptionType(kind) == AVAudioSessionInterruptionType::Began {
            shared.interrupted.store(true, Ordering::Relaxed);
            return;
        }
        let options = number(notice, unsafe { AVAudioSessionInterruptionOptionKey }).unwrap_or(0);
        if AVAudioSessionInterruptionOptions(options).contains(AVAudioSessionInterruptionOptions::ShouldResume) {
            shared.returned.store(true, Ordering::Relaxed);
        }
    });
    if let Some(name) = unsafe { AVAudioSessionInterruptionNotification } {
        let center = NSNotificationCenter::defaultCenter();
        // Never taken down: the player lives as long as the app.
        std::mem::forget(unsafe { center.addObserverForName_object_queue_usingBlock(Some(name), None, None, &block) });
    }
}

fn number(notice: &NSNotification, key: Option<&NSString>) -> Option<usize> {
    let value = notice.userInfo()?.objectForKey(key?)?;
    Some(value.downcast::<NSNumber>().ok()?.unsignedIntegerValue())
}
