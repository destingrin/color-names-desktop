// release: без лишнего окна консоли рядом с приложением
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod download;
mod pick;
mod pixel_pack;

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{WebviewUrl, WebviewWindowBuilder};

use std::path::{Path, PathBuf};

/// The webview's caches under the profile: what the day's cleanup and the settings' Clear
/// throw away.
const CACHE_DIRS: [&str; 7] = [
    "Default\\Cache",
    "Default\\Code Cache",
    "Default\\GPUCache",
    "GPUCache",
    "GrShaderCache",
    "ShaderCache",
    "DawnCache",
];

/// The app's own folder: the webview's profile, the caches and the stamp of the day.
fn app_folder(app: &tauri::AppHandle) -> Option<PathBuf> {
    use tauri::Manager;
    app.path().app_local_data_dir().ok()
}

/// What everything under a folder weighs now, in bytes.
pub(crate) fn dir_size(path: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(path) else {
        return 0;
    };
    let mut total = 0;
    for entry in entries.flatten() {
        match entry.metadata() {
            Ok(meta) if meta.is_dir() => total += dir_size(&entry.path()),
            Ok(meta) if meta.is_file() => total += meta.len(),
            _ => {}
        }
    }
    total
}

/// A folder's files thrown away, going on past the ones the webview holds open: what stays is
/// tried again at the next launch.
fn clear_dir(path: &Path) {
    let Ok(entries) = std::fs::read_dir(path) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        match entry.file_type() {
            Ok(t) if t.is_dir() => {
                clear_dir(&p);
                let _ = std::fs::remove_dir(&p);
            }
            _ => {
                let _ = std::fs::remove_file(&p);
            }
        }
    }
}



/// The online mode, off at every launch: while it is off, no request leaves for the internet.
static ONLINE: AtomicBool = AtomicBool::new(false);


/// The pixel sheets and tiles are pictures the webview may not read itself (media.color.pizza
/// allows only the site's origin): the bytes are handed over through here.
#[tauri::command]
async fn fetch_media_bytes(url: String) -> Result<tauri::ipc::Response, String> {
    if !ONLINE.load(Ordering::Relaxed) {
        return Err("the online mode is off".into());
    }
    if !url.starts_with("https://media.color.pizza/") {
        return Err("only media.color.pizza is read".into());
    }
    let res = reqwest::get(&url).await.map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(res.status().to_string());
    }
    let bytes = res.bytes().await.map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes.to_vec()))
}

/// A link from the page: opened by the system browser, never in this window.
#[tauri::command]
fn open_external(app: tauri::AppHandle, url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("not a link".into());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

/// The picture just dropped: its bytes, only while the card is made. The extension and the
/// size are checked here, since the page may ask for any path.
#[tauri::command]
fn read_image(path: String) -> Result<tauri::ipc::Response, String> {
    let p = std::path::PathBuf::from(&path);
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp" | "avif") {
        return Err("not a picture".into());
    }
    let len = std::fs::metadata(&p).map_err(|e| e.to_string())?.len();
    if len > 50 * 1024 * 1024 {
        return Err("too large".into());
    }
    let bytes = std::fs::read(&p).map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// The folder of the file, with the file selected.
#[tauri::command]
fn show_in_folder(path: String) -> Result<(), String> {
    let p = std::path::PathBuf::from(&path);
    if !p.is_file() {
        return Err("no such file".into());
    }
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg("/select,")
            .arg(&p)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[allow(unreachable_code)]
    Err("not on this system".into())
}

#[tauri::command]
fn set_online(on: bool) {
    ONLINE.store(on, Ordering::Relaxed);
}
use tauri_plugin_opener::OpenerExt;

/// The art list lives on media.color.pizza, which allows only the site's own origin: a
/// fetch from tauri.localhost is refused, so the webview asks for it through here.
#[tauri::command]
async fn fetch_media(url: String) -> Result<String, String> {
    if !ONLINE.load(Ordering::Relaxed) {
        return Err("the online mode is off".into());
    }
    if !url.starts_with("https://media.color.pizza/") {
        return Err("only media.color.pizza is read".into());
    }
    let res = reqwest::get(&url).await.map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(res.status().to_string());
    }
    res.text().await.map_err(|e| e.to_string())
}

/// DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2: GDI hands back device pixels while a thread that is
/// not DPI aware gets virtualized coordinates, and the two disagree on any screen not at 100%.
pub(crate) const DPI_PER_MONITOR_V2: isize = -4;

/// POINT, shared by the pipette's commands.
#[repr(C)]
#[derive(Clone, Copy)]
pub(crate) struct Point {
    pub x: i32,
    pub y: i32,
}

/// Остаётся ли приложение на своих адресах.
///
/// В сборке это `http://tauri.localhost` (Windows) или `tauri://localhost`,
/// в разработке — dev-сервер Vite. `about:blank` — стартовый документ WebView2.
fn is_app_url(url: &tauri::Url) -> bool {
    if url.scheme() == "about" {
        return true;
    }
    matches!(url.scheme(), "tauri" | "http" | "https")
        && matches!(
            url.host_str(),
            Some("tauri.localhost") | Some("localhost") | Some("127.0.0.1")
        )
}

/// The app's own version, as the bundle was built: the settings page shows it.
#[tauri::command]
fn app_version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

#[derive(serde::Serialize)]
struct CacheInfo {
    path: String,
    bytes: u64,
}

/// Where the app's files are and what they weigh now, for the settings' cache reading.
#[tauri::command]
fn cache_info(app: tauri::AppHandle) -> CacheInfo {
    let root = app_folder(&app).unwrap_or_default();
    CacheInfo {
        path: root.display().to_string(),
        bytes: dir_size(&root),
    }
}

/// The profile's caches thrown away now, and the day's stamp with them so the next launch
/// starts the day over; the bytes left are told back for the reading.
#[tauri::command]
fn cache_clear(app: tauri::AppHandle) -> u64 {
    let Some(root) = app_folder(&app) else {
        return 0;
    };
    let web = root.join("EBWebView");
    for dir in CACHE_DIRS {
        clear_dir(&web.join(dir));
    }
    dir_size(&root)
}


/// The folder in the system's file manager, from the settings' path.
#[tauri::command]
fn open_cache_folder(app: tauri::AppHandle) -> Result<(), String> {
    let Some(root) = app_folder(&app) else {
        return Err("no app folder".into());
    };
    let _ = std::fs::create_dir_all(&root);
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg(&root)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[allow(unreachable_code)]
    Err("not on this system".into())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let links = app.handle().clone();
            let popups = app.handle().clone();

            let win = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Color Names Desktop")
                .inner_size(1280.0, 860.0)
                .min_inner_size(900.0, 600.0)
                // Skia Graphite rasterises through Dawn/D3D12 and builds its pipeline states on the
                // first big composite; on a fresh profile that one flush stalls the window ~500 ms.
                // Ganesh (the older path) does not.
                .additional_browser_args(
                    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,SkiaGraphite",
                )
                .center()
                // всё, что не наш адрес, уходит в системный браузер, а окно остаётся на сайте
                .on_navigation(move |url| {
                    if is_app_url(url) {
                        return true;
                    }
                    let _ = links
                        .opener()
                        .open_url(url.as_str().to_string(), None::<&str>);
                    false
                })
                // target="_blank": тоже в браузер, окно не открываем
                .on_new_window(move |url, _features| {
                    let _ = popups
                        .opener()
                        .open_url(url.as_str().to_string(), None::<&str>);
                    tauri::webview::NewWindowResponse::Deny
                })
                .build()?;

            // The pipette must know which window is its own, but asking for the handle here would
            // dispatch to the loop that has not started yet, and asking from a command dispatches
            // to the main thread from inside a main-thread task: both can wait forever. A thread of
            // its own asks once, and the loop answers as soon as it runs.
            let own = win.clone();
            std::thread::spawn(move || {
                if let Ok(handle) = own.hwnd() {
                    pick::set_target(handle.0 as isize);
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            pick::pick_start,
            pick::pick_stop,
            pick::pick_probe,
            fetch_media,
            set_online,
            fetch_media_bytes,
            pixel_pack::pixel_read,
            open_external,
            read_image,
            show_in_folder,
            app_version,
            cache_info,
            cache_clear,
            open_cache_folder,
            download::download_info,
            download::download_start,
            download::download_stop,
            download::download_clear,
            download::download_choose,
            download::open_download_folder
        ])
        .run(tauri::generate_context!())
        .expect("error while running the app");
}
