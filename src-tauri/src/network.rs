//! All traffic to the media server goes through here instead of the webview.
//! Webviews put rules on pages that call plain-http or home-network addresses,
//! and a music server is often both.

use std::{
    collections::HashSet,
    fs,
    hash::{DefaultHasher, Hash, Hasher},
    net::UdpSocket,
    path::PathBuf,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};

use reqwest::{Client, Method};
use serde::Serialize;
use serde_json::Value;
use crate::offline;
use tauri::{
    http::{Request, Response},
    State,
};

pub struct Http(pub Client);

impl Http {
    pub fn new() -> Self {
        let client = Client::builder()
            .user_agent(concat!("Sonara/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(10))
            .build()
            .expect("could not set up networking");
        Self(client)
    }
}

#[derive(Serialize)]
pub struct Reply {
    status: u16,
    /// Where the request ended up, after any redirects.
    url: String,
    body: Value,
}

/// The reason a server couldn't be reached. The UI turns these into sentences.
fn reason(error: &reqwest::Error) -> String {
    let detail = format!("{error:?}").to_lowercase();
    if error.is_timeout() {
        "timeout"
    } else if detail.contains("certificate") {
        "certificate"
    } else {
        "unreachable"
    }
    .into()
}

#[tauri::command]
pub async fn http_request(
    http: State<'_, Http>,
    method: String,
    url: String,
    authorization: Option<String>,
    body: Option<Value>,
    timeout_ms: u64,
) -> Result<Reply, String> {
    let method = Method::from_bytes(method.as_bytes()).map_err(|_| "unreachable")?;
    let mut request = http
        .0
        .request(method, &url)
        .timeout(Duration::from_millis(timeout_ms))
        .header("Accept", "application/json");
    if let Some(value) = authorization {
        request = request.header("Authorization", value);
    }
    if let Some(value) = body {
        request = request.json(&value);
    }
    let response = request.send().await.map_err(|e| reason(&e))?;
    let status = response.status().as_u16();
    let url = response.url().to_string();
    let text = response.text().await.map_err(|e| reason(&e))?;
    let body = serde_json::from_str(&text).unwrap_or(Value::Null);
    Ok(Reply { status, url, body })
}

/// Serves cover://localhost/<encoded image url> to <img> tags. An address like
/// offline:account/name is a cover kept on this computer.
pub async fn cover(client: Client, folder: PathBuf, cache: Option<PathBuf>, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let empty = |status: u16| Response::builder().status(status).body(Vec::new()).unwrap();
    let path = request.uri().path().trim_start_matches('/');
    let Ok(url) = percent_encoding::percent_decode_str(path).decode_utf8() else {
        return empty(400);
    };
    if let Some(address) = url.strip_prefix("offline:") {
        let Some(bytes) = offline::locate(&folder, address).and_then(|path| fs::read(path).ok()) else {
            return empty(404);
        };
        return picture(bytes);
    }
    let kept = cache.map(|dir| dir.join(cover_name(&url)));
    let old = kept.as_ref().and_then(|path| fs::read(path).ok()).filter(|bytes| !bytes.is_empty());
    if let Some(bytes) = &old {
        // An address with a tag changes when the picture does, so it's good for ever.
        let fresh = || fs::metadata(kept.as_ref()?).ok()?.modified().ok()?.elapsed().ok();
        if url.contains("tag=") || fresh().is_some_and(|age| age < Duration::from_secs(7 * 86_400)) {
            return picture(bytes.clone());
        }
    }
    let missing = MISSING.lock().unwrap_or_else(|e| e.into_inner()).contains(url.as_ref());
    if missing {
        return empty(404);
    }
    let failed = |status: u16| old.clone().map_or_else(|| empty(status), picture);
    let Ok(response) = client.get(url.as_ref()).timeout(Duration::from_secs(30)).send().await else {
        return failed(502);
    };
    let status = response.status().as_u16();
    let kind = response.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or_default();
    if status == 404 {
        // Artists often have no picture. Asking once per run is enough.
        MISSING.lock().unwrap_or_else(|e| e.into_inner()).insert(url.into_owned());
        return empty(404);
    }
    if status != 200 || !kind.starts_with("image/") {
        return failed(if status == 200 { 415 } else { status });
    }
    let Ok(bytes) = response.bytes().await else { return failed(502) };
    if let Some(path) = kept {
        let (part, bytes) = (path.with_extension("part"), bytes.clone());
        tauri::async_runtime::spawn_blocking(move || {
            let _ = path.parent().map(fs::create_dir_all);
            let _ = fs::write(&part, &bytes).and_then(|()| fs::rename(&part, &path));
        });
    }
    picture(bytes.to_vec())
}

static MISSING: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Mutex::default);

fn picture(bytes: Vec<u8>) -> Response<Vec<u8>> {
    let kind = match bytes.as_slice() {
        [0x89, b'P', b'N', b'G', ..] => "image/png",
        [b'R', b'I', b'F', b'F', ..] => "image/webp",
        [b'G', b'I', b'F', ..] => "image/gif",
        [b'<', ..] => "image/svg+xml",
        _ => "image/jpeg",
    };
    Response::builder()
        .header("Content-Type", kind)
        .header("Cache-Control", "max-age=604800")
        .body(bytes)
        .unwrap()
}

/// The same for every address of a server, since the home and outside ones lead
/// to the same picture. Items have worldwide unique ids.
fn cover_name(url: &str) -> String {
    let path = url.split_once("://").and_then(|(_, rest)| rest.split_once('/')).map_or(url, |(_, path)| path);
    let mut hasher = DefaultHasher::new();
    path.hash(&mut hasher);
    let first = hasher.finish();
    path.len().hash(&mut hasher);
    format!("{first:016x}{:016x}", hasher.finish())
}

/// Keeps the pictures under a few hundred megabytes, oldest out first.
pub fn trim_covers(folder: PathBuf) {
    const MOST: u64 = 400_000_000;
    std::thread::spawn(move || {
        let Ok(entries) = fs::read_dir(folder) else { return };
        let mut files: Vec<_> = entries
            .flatten()
            .filter_map(|entry| {
                let info = entry.metadata().ok()?;
                Some((info.modified().ok()?, info.len(), entry.path()))
            })
            .collect();
        let mut total: u64 = files.iter().map(|(_, size, _)| size).sum();
        if total <= MOST {
            return;
        }
        files.sort();
        for (_, size, path) in files {
            if total <= MOST * 3 / 4 {
                break;
            }
            let _ = fs::remove_file(path);
            total -= size;
        }
    });
}

/// Jellyfin servers on this network answer a broadcast on UDP port 7359.
#[tauri::command]
pub async fn discover_servers() -> Vec<Value> {
    tauri::async_runtime::spawn_blocking(listen_for_servers)
        .await
        .unwrap_or_default()
}

fn listen_for_servers() -> Vec<Value> {
    let mut found: Vec<Value> = Vec::new();
    let Ok(socket) = UdpSocket::bind("0.0.0.0:0") else {
        return found;
    };
    let _ = socket.set_broadcast(true);
    let _ = socket.set_read_timeout(Some(Duration::from_millis(250)));
    if socket
        .send_to(b"who is JellyfinServer?", "255.255.255.255:7359")
        .is_err()
    {
        return found;
    }
    let started = Instant::now();
    let mut buffer = [0u8; 4096];
    while started.elapsed() < Duration::from_millis(1500) {
        let Ok((length, _)) = socket.recv_from(&mut buffer) else {
            continue;
        };
        if let Ok(server) = serde_json::from_slice::<Value>(&buffer[..length]) {
            if !found.iter().any(|known| known["Id"] == server["Id"]) {
                found.push(server);
            }
        }
    }
    found
}
