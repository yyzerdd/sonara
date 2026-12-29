//! Sign-in tokens live in Windows Credential Manager, or in KWallet or GNOME
//! Keyring on Linux, or in the keychain on iPhone. They are never written to a file.

use keyring::{Entry, Error};
use tauri::async_runtime::spawn_blocking;

/// Keychains can wait on the user to unlock them, and the Linux one starts its
/// own runtime. Both need a thread of their own, never an async worker.
async fn with_entry<T: Send + 'static>(
    account: String,
    work: impl FnOnce(Entry) -> Result<T, Error> + Send + 'static,
) -> Result<T, String> {
    spawn_blocking(move || Entry::new("Sonara", &account).and_then(work))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn token_save(account: String, token: String) -> Result<(), String> {
    with_entry(account, move |entry| entry.set_password(&token)).await
}

#[tauri::command]
pub async fn token_load(account: String) -> Result<Option<String>, String> {
    with_entry(account, |entry| match entry.get_password() {
        Ok(token) => Ok(Some(token)),
        Err(Error::NoEntry) => Ok(None),
        Err(e) => Err(e),
    })
    .await
}

#[tauri::command]
pub async fn token_delete(account: String) -> Result<(), String> {
    with_entry(account, |entry| match entry.delete_credential() {
        Ok(()) | Err(Error::NoEntry) => Ok(()),
        Err(e) => Err(e),
    })
    .await
}
