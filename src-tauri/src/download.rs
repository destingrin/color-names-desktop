//! The full database: every picture the app can show, kept in a folder of the user's - beside
//! the exe by default - so it is all there with the internet off. Rust does the fetching and
//! writing (the page cannot reach the bucket), and the settings page reads the progress.
//!
//! What goes in: the museum and cover catalogs (which name every picture) and every picture
//! they name, under the same paths the bucket keeps them. The pixel art is the app's own, kept
//! in its profile by `src/pixel-mode.js` and cleared with the settings' Cache. An existing file
//! is never fetched again, so a stopped download continues where it was.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

const MEDIA: &str = "https://media.color.pizza/";

const CATALOGS: [&str; 18] = [
    "chicago-art",
    "cleveland-art",
    "met-art",
    "pdia-art",
    "bhl-art",
    "albums",
    "games",
    "games-sfc",
    "games-boxes",
    "movies",
    "movies-japan",
    "movies-b",
    "movies-italian",
    "movies-hongkong",
    "movies-horror",
    "vhs",
    "vhs-anime",
    "wikimedia-art",
];

/// The folder beside the exe, when none was chosen.
const FOLDER_NAME: &str = "Color Names Data";

/// How many files are fetched at once: the pictures are small, the requests many.
const WORKERS: usize = 6;

#[derive(Default)]
struct Progress {
    running: AtomicBool,
    stop: AtomicBool,
    done: AtomicU64,
    total: AtomicU64,
    failed: AtomicU64,
    bytes: AtomicU64,
    base: AtomicU64,
    last: AtomicU64,
    phase: Mutex<String>,
}

fn progress() -> &'static Progress {
    static P: OnceLock<Progress> = OnceLock::new();
    P.get_or_init(Progress::default)
}

fn stopped() -> bool {
    progress().stop.load(Ordering::Relaxed)
}

fn set_phase(text: impl Into<String>) {
    if let Ok(mut phase) = progress().phase.lock() {
        *phase = text.into();
    }
}

fn phase() -> String {
    progress().phase.lock().map(|p| p.clone()).unwrap_or_default()
}

fn folder_file(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_local_data_dir().ok().map(|d| d.join("download-folder"))
}

/// Where the database goes: the chosen folder, or one beside the exe.
fn folder(app: &tauri::AppHandle) -> PathBuf {
    if let Some(file) = folder_file(app) {
        if let Ok(text) = std::fs::read_to_string(&file) {
            // a folder written by another program may carry a byte order mark
            let text = text.trim().trim_start_matches('\u{feff}');
            if !text.is_empty() {
                return PathBuf::from(text);
            }
        }
    }
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join(FOLDER_NAME)))
        .unwrap_or_else(|| PathBuf::from(FOLDER_NAME))
}

#[derive(serde::Serialize)]
pub struct Info {
    folder: String,
    bytes: u64,
    running: bool,
    done: u64,
    total: u64,
    failed: u64,
    phase: String,
}

/// What the settings show: the folder, what it weighs now (or how far a download is), and
/// whether one runs. `fresh` asks for a new walk of the folder; the polls in between reuse it.
#[tauri::command]
pub fn download_info(app: tauri::AppHandle, fresh: bool) -> Info {
    let p = progress();
    let folder = folder(&app);
    let running = p.running.load(Ordering::Relaxed);
    let bytes = if running {
        p.base.load(Ordering::Relaxed) + p.bytes.load(Ordering::Relaxed)
    } else if fresh {
        let size = crate::dir_size(&folder);
        p.last.store(size, Ordering::Relaxed);
        size
    } else {
        p.last.load(Ordering::Relaxed)
    };
    Info {
        folder: folder.display().to_string(),
        bytes,
        running,
        done: p.done.load(Ordering::Relaxed),
        total: p.total.load(Ordering::Relaxed),
        failed: p.failed.load(Ordering::Relaxed),
        phase: phase(),
    }
}

/// Starts the download on a thread of its own; false if one already runs.
#[tauri::command]
pub fn download_start(app: tauri::AppHandle) -> bool {
    let p = progress();
    if p.running.swap(true, Ordering::SeqCst) {
        return false;
    }
    p.stop.store(false, Ordering::Relaxed);
    p.done.store(0, Ordering::Relaxed);
    p.total.store(0, Ordering::Relaxed);
    p.failed.store(0, Ordering::Relaxed);
    p.bytes.store(0, Ordering::Relaxed);
    let folder = folder(&app);
    set_phase("catalogs");
    tauri::async_runtime::spawn(async move {
        let p = progress();
        p.base.store(crate::dir_size(&folder), Ordering::Relaxed);
        let result = pull(&folder).await;
        let phase = match result {
            Err(e) => format!("error: {e}"),
            Ok(_) if stopped() => "stopped".to_string(),
            Ok(_) => "done".to_string(),
        };
        set_phase(&phase);
        p.bytes.store(0, Ordering::Relaxed);
        p.last.store(crate::dir_size(&folder), Ordering::Relaxed);
        p.running.store(false, Ordering::SeqCst);
    });
    true
}

#[tauri::command]
pub fn download_stop() {
    progress().stop.store(true, Ordering::Relaxed);
}

/// Everything in the database's folder thrown away (a download in flight is stopped first):
/// the folder itself stays, and its path with it. Zero is what is left.
#[tauri::command]
pub fn download_clear(app: tauri::AppHandle) -> u64 {
    let p = progress();
    p.stop.store(true, Ordering::Relaxed);
    let folder = folder(&app);
    if let Ok(entries) = std::fs::read_dir(&folder) {
        for entry in entries.flatten() {
            let path = entry.path();
            match entry.file_type() {
                Ok(t) if t.is_dir() => {
                    let _ = std::fs::remove_dir_all(&path);
                }
                _ => {
                    let _ = std::fs::remove_file(&path);
                }
            }
        }
    }
    p.done.store(0, Ordering::Relaxed);
    p.total.store(0, Ordering::Relaxed);
    p.failed.store(0, Ordering::Relaxed);
    p.last.store(0, Ordering::Relaxed);
    0
}

/// The folder picked by the user, kept for the next launch; None when the dialog was closed.
#[tauri::command]
pub async fn download_choose(app: tauri::AppHandle) -> Option<String> {
    let picked = app
        .dialog()
        .file()
        .set_directory(folder(&app))
        .blocking_pick_folder()?;
    let path = picked.into_path().ok()?;
    if let Some(file) = folder_file(&app) {
        if let Some(dir) = file.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(file, path.display().to_string());
    }
    Some(path.display().to_string())
}

/// The folder in the system's file manager.
#[tauri::command]
pub fn open_download_folder(app: tauri::AppHandle) -> Result<(), String> {
    let folder = folder(&app);
    let _ = std::fs::create_dir_all(&folder);
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg(&folder)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[allow(unreachable_code)]
    Err("not on this system".into())
}

async fn pull(folder: &Path) -> Result<(), String> {
    let client = reqwest::Client::new();
    let p = progress();

    // 1. the catalogs, which name every picture
    set_phase("catalogs");
    let mut files = Vec::new();
    for name in CATALOGS {
        files.push((
            format!("{MEDIA}data/{name}.json"),
            folder.join("data").join(format!("{name}.json")),
        ));
    }
    p.total.fetch_add(files.len() as u64, Ordering::Relaxed);
    fetch_all(&client, files).await;
    if stopped() {
        return Ok(());
    }

    // 2. every picture the catalogs name, once each
    set_phase("pictures");
    let mut seen = HashSet::new();
    let mut files = Vec::new();
    for name in CATALOGS {
        let path = folder.join("data").join(format!("{name}.json"));
        let Ok(text) = std::fs::read_to_string(&path) else {
            continue;
        };
        let Ok(list) = serde_json::from_str::<serde_json::Value>(&text) else {
            continue;
        };
        for work in list.as_array().into_iter().flatten() {
            if let Some(thumb) = work["thumb"].as_str() {
                if seen.insert(thumb.to_string()) {
                    files.push((format!("{MEDIA}{thumb}"), folder.join(thumb)));
                }
            }
        }
    }
    p.total.fetch_add(files.len() as u64, Ordering::Relaxed);
    fetch_all(&client, files).await;
    Ok(())
}

/// Fetches a list of (url, path) a few at a time; an existing file is skipped, a failed one
/// counted and left for the next run.
async fn fetch_all(client: &reqwest::Client, files: Vec<(String, PathBuf)>) {
    let queue = std::sync::Arc::new(Mutex::new(files));
    let mut tasks = Vec::new();
    for _ in 0..WORKERS {
        let queue = queue.clone();
        let client = client.clone();
        tasks.push(tauri::async_runtime::spawn(async move {
            loop {
                if stopped() {
                    break;
                }
                let next = queue.lock().ok().and_then(|mut q| q.pop());
                let Some((url, path)) = next else {
                    break;
                };
                if path.exists() {
                    progress().done.fetch_add(1, Ordering::Relaxed);
                    continue;
                }
                let got = async {
                    let res = client.get(&url).send().await.map_err(|e| e.to_string())?;
                    if !res.status().is_success() {
                        return Err(res.status().to_string());
                    }
                    let bytes = res.bytes().await.map_err(|e| e.to_string())?;
                    if let Some(dir) = path.parent() {
                        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
                    }
                    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
                    Ok::<usize, String>(bytes.len())
                }
                .await;
                match got {
                    Ok(bytes) => {
                        progress().bytes.fetch_add(bytes as u64, Ordering::Relaxed);
                        progress().done.fetch_add(1, Ordering::Relaxed);
                    }
                    Err(_) => {
                        progress().failed.fetch_add(1, Ordering::Relaxed);
                    }
                }
            }
        }));
    }
    for task in tasks {
        let _ = task.await;
    }
}
