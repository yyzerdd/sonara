//! Songs and covers kept on this computer, and the lists that describe them.
//! src/offline/ decides what to keep. This side only moves files.

use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

use reqwest::{header, StatusCode};
use serde::Serialize;
use serde_json::Value;
use tauri::{async_runtime::spawn_blocking, plugin::TauriPlugin, AppHandle, Emitter, Manager, Runtime, State};

use crate::network::Http;

const TRIES: u32 = 5;

pub struct Offline {
    pub folder: PathBuf,
    /// Set to stop a download that's under way.
    jobs: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

/// A plugin, because those are set up before the window. Covers need the folder
/// as soon as there's a page to show them.
pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("offline")
        .setup(|app, _| {
            let folder = app.path().app_local_data_dir()?.join("downloads");
            app.manage(Offline { folder, jobs: Mutex::default() });
            Ok(())
        })
        .build()
}

/// The file behind "account/name". Names come from the server, so nothing that
/// could point outside the folder gets through.
pub fn locate(folder: &Path, address: &str) -> Option<PathBuf> {
    let (account, name) = address.split_once('/')?;
    let safe = |part: &str| {
        !part.is_empty() && part.len() < 200 && part.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
    };
    (safe(account) && safe(name)).then(|| folder.join(account).join(name))
}

fn find(folder: &Path, account: &str, name: &str) -> Result<PathBuf, String> {
    locate(folder, &format!("{account}/{name}")).ok_or_else(|| "bad name".into())
}

async fn on_disk<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    spawn_blocking(work).await.map_err(|e| e.to_string())?
}

/// Every finished file and its size.
#[tauri::command]
pub async fn offline_files(offline: State<'_, Offline>, account: String) -> Result<HashMap<String, u64>, String> {
    let marker = find(&offline.folder, &account, "x")?;
    on_disk(move || {
        let mut files = HashMap::new();
        let Some(Ok(entries)) = marker.parent().map(fs::read_dir) else { return Ok(files) };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.ends_with(".part") {
                // Left behind when Sonara closed in the middle of a download.
                let _ = fs::remove_file(entry.path());
            } else if let Ok(info) = entry.metadata() {
                files.insert(name, info.len());
            }
        }
        Ok(files)
    })
    .await
}

#[tauri::command]
pub async fn offline_read(offline: State<'_, Offline>, account: String, name: String) -> Result<Option<Value>, String> {
    let path = find(&offline.folder, &account, &name)?;
    on_disk(move || Ok(fs::read(path).ok().and_then(|text| serde_json::from_slice(&text).ok()))).await
}

#[tauri::command]
pub async fn offline_write(
    offline: State<'_, Offline>, account: String, name: String, value: Value,
) -> Result<(), String> {
    let path = find(&offline.folder, &account, &name)?;
    on_disk(move || {
        // Written beside the old one first, so a crash can't leave half a list.
        let part = path.with_extension("part");
        path.parent().map_or(Ok(()), fs::create_dir_all).map_err(|e| e.to_string())?;
        fs::write(&part, value.to_string()).map_err(|e| e.to_string())?;
        fs::rename(&part, &path).map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn offline_delete(offline: State<'_, Offline>, account: String, names: Vec<String>) -> Result<(), String> {
    let paths = names.iter().map(|n| find(&offline.folder, &account, n)).collect::<Result<Vec<_>, _>>()?;
    on_disk(move || {
        for path in paths {
            let _ = fs::remove_file(path);
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub fn offline_cancel(offline: State<Offline>, name: String) {
    if let Some(stop) = offline.jobs.lock().unwrap_or_else(|e| e.into_inner()).get(&name) {
        stop.store(true, Ordering::Relaxed);
    }
}

#[derive(Clone, Serialize)]
struct Progress {
    name: String,
    /// 0 to 1.
    done: f64,
}

/// Downloads a file and returns its size. Fails with a one-word reason:
/// network, gone, signedOut, refused, disk or cancelled.
#[tauri::command]
pub async fn offline_fetch(
    app: AppHandle, http: State<'_, Http>, offline: State<'_, Offline>, account: String, name: String, url: String,
    authorization: Option<String>,
) -> Result<u64, String> {
    let path = find(&offline.folder, &account, &name)?;
    let stop = Arc::new(AtomicBool::new(false));
    offline.jobs.lock().unwrap_or_else(|e| e.into_inner()).insert(name.clone(), stop.clone());
    let part = path.with_extension("part");
    let result = fetch(&app, &http, &part, &name, &url, authorization.as_deref(), &stop).await;
    offline.jobs.lock().unwrap_or_else(|e| e.into_inner()).remove(&name);
    let finished = result.and_then(|size| fs::rename(&part, &path).map(|()| size).map_err(|_| "disk"));
    if finished.is_err() {
        let _ = fs::remove_file(&part);
    }
    finished.map_err(String::from)
}

async fn fetch(
    app: &AppHandle, http: &Http, part: &Path, name: &str, url: &str, authorization: Option<&str>, stop: &AtomicBool,
) -> Result<u64, &'static str> {
    part.parent().map_or(Ok(()), fs::create_dir_all).map_err(|_| "disk")?;
    let mut file = fs::File::create(part).map_err(|_| "disk")?;
    let mut done: u64 = 0;
    let mut total: Option<u64> = None;
    let mut told = Instant::now();
    let mut tries = 0;
    'request: loop {
        if tries > 0 {
            if tries >= TRIES {
                return Err("network");
            }
            tokio::time::sleep(Duration::from_millis(400 << tries)).await;
        }
        tries += 1;
        if stop.load(Ordering::Relaxed) {
            return Err("cancelled");
        }
        // Compressing music saves nothing and hides how much is left.
        let mut request = http.0.get(url).header(header::ACCEPT_ENCODING, "identity");
        if let Some(value) = authorization {
            request = request.header(header::AUTHORIZATION, value);
        }
        if done > 0 {
            request = request.header(header::RANGE, format!("bytes={done}-"));
        }
        let Ok(Ok(mut response)) = tokio::time::timeout(Duration::from_secs(60), request.send()).await else {
            continue;
        };
        match response.status() {
            StatusCode::OK if done > 0 => {
                // It starts from the top again, as with files the server converts.
                file = fs::File::create(part).map_err(|_| "disk")?;
                done = 0;
            }
            StatusCode::OK | StatusCode::PARTIAL_CONTENT => {}
            StatusCode::UNAUTHORIZED => return Err("signedOut"),
            StatusCode::NOT_FOUND => return Err("gone"),
            status if status.is_server_error() => continue,
            _ => return Err("refused"),
        }
        let kind = response.headers().get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or_default();
        if kind.starts_with("text/") || kind.contains("json") {
            // The sign-in page of a hotel's wifi, most likely. Not music.
            return Err("network");
        }
        let expected = response.content_length().map(|left| done + left);
        if total.is_some() && expected != total {
            // The file was replaced halfway. Start over.
            file = fs::File::create(part).map_err(|_| "disk")?;
            (done, total) = (0, None);
            continue;
        }
        total = expected;
        loop {
            if stop.load(Ordering::Relaxed) {
                return Err("cancelled");
            }
            match tokio::time::timeout(Duration::from_secs(30), response.chunk()).await {
                Ok(Ok(Some(bytes))) => {
                    tries = 0;
                    file.write_all(&bytes).map_err(|_| "disk")?;
                    done += bytes.len() as u64;
                    if told.elapsed() > Duration::from_millis(250) {
                        told = Instant::now();
                        let fraction = total.map_or(0.0, |t| done as f64 / t.max(1) as f64);
                        let _ = app.emit("offline-progress", Progress { name: name.into(), done: fraction });
                    }
                }
                Ok(Ok(None)) if total.is_none_or(|t| done == t) && done > 0 => break 'request,
                _ => {
                    tries = tries.max(1);
                    continue 'request;
                }
            }
        }
    }
    file.sync_all().map_err(|_| "disk")?;
    Ok(done)
}
