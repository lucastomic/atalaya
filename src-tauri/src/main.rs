// Atalaya — desktop app.
// Starts the local bridge (sidecar `atalaya-bridge`, the same server/bridge.ts compiled with Deno),
// waits for it to listen and opens the window on the UI it serves. On exit, stops the bridge
// (which in turn closes the SSH tunnel and the ticket channel).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::TcpStream;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use std::collections::HashMap;
use std::path::PathBuf;

use tauri::webview::{DownloadEvent, NewWindowResponse};
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Emitter, Listener, Manager, RunEvent, TitleBarStyle, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

/// App-specific ports: they don't clash with `npm run dev` (4317 / 19130).
const BRIDGE_PORT: u16 = 4319;
const TUNNEL_PORT: u16 = 19131;

struct Bridge(Mutex<Option<CommandChild>>);

fn wait_for_port(port: u16, timeout: Duration) -> bool {
    let start = Instant::now();
    while start.elapsed() < timeout {
        if TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(200)).is_ok() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(60));
    }
    false
}

/// The UI itself (the bridge) and in-page schemes stay in the window.
fn is_internal(url: &Url) -> bool {
    match url.scheme() {
        "http" | "https" => url.host_str() == Some("127.0.0.1") && url.port() == Some(BRIDGE_PORT),
        "about" | "blob" | "data" | "tauri" | "ipc" => true,
        _ => false,
    }
}

/// Links in the chat open in the default browser (or mail app). Only web and mail links, never
/// file:// or custom schemes, so a reply cannot launch arbitrary handlers on the Mac.
fn open_external(url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        let _ = std::process::Command::new("/usr/bin/open").arg(url.as_str()).spawn();
    }
}

/// Name for a download: the one the server suggests, else the `path` query's last segment.
fn download_name(url: &Url, suggested: &PathBuf) -> String {
    let from_query = url.query_pairs().find(|(k, _)| k == "path").and_then(|(_, v)| v.rsplit('/').next().map(str::to_string));
    let name = suggested.file_name().map(|n| n.to_string_lossy().to_string()).filter(|n| !n.is_empty() && n != "download" && n != "file")
        .or(from_query).unwrap_or_else(|| "download".into());
    // Never let a name climb out of ~/Downloads.
    name.replace(['/', '\\'], "_").trim_start_matches('.').to_string()
}

/// ~/Downloads/<name>, adding " (2)", " (3)"… instead of overwriting.
fn unique_in_downloads(name: &str) -> PathBuf {
    let dir = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(std::env::temp_dir).join("Downloads");
    let first = dir.join(name);
    if !first.exists() { return first; }
    let (stem, ext) = match name.rsplit_once('.') { Some((s, e)) if !s.is_empty() => (s.to_string(), format!(".{e}")), _ => (name.to_string(), String::new()) };
    (2..).map(|i| dir.join(format!("{stem} ({i}){ext}"))).find(|p| !p.exists()).unwrap()
}

/// Extra windows are labelled `w-<id>`; the main window is `main` and loads the UI root.
fn window_url(label: &str, query: &str) -> Url {
    let mut url = format!("http://127.0.0.1:{BRIDGE_PORT}/");
    if label != "main" {
        url.push_str("?w=");
        url.push_str(label);
        if !query.is_empty() { url.push('&'); url.push_str(query); }
    }
    url.parse().expect("valid url")
}

/// Every Atalaya window is built the same way (links, downloads, drag and drop).
fn build_window(app: &AppHandle, label: &str, query: &str) -> tauri::Result<WebviewWindow> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::External(window_url(label, query)))
        .title("Atalaya")
        .inner_size(1440.0, 900.0)
        .min_inner_size(900.0, 600.0)
        .title_bar_style(TitleBarStyle::Overlay)
        .hidden_title(true)
        // Let files dropped on the window reach the UI (drag and drop onto panels).
        // Otherwise Tauri intercepts them and the web page never gets the drop event.
        .disable_drag_drop_handler()
        // WKWebView ignores target=_blank and would load external pages inside the app:
        // hand both cases to the system browser.
        .on_navigation(|url| {
            if is_internal(url) { return true; }
            open_external(url);
            false
        })
        // New windows (target=_blank, including the bridge's own file URLs) go to the browser too.
        .on_new_window(|url, _features| {
            open_external(&url);
            NewWindowResponse::Deny
        })
        // WKWebView needs a destination for each download: save to ~/Downloads and show it in Finder.
        .on_download({
            let pending: Mutex<HashMap<String, PathBuf>> = Mutex::new(HashMap::new());
            move |_webview, event| {
                match event {
                    DownloadEvent::Requested { url, destination } => {
                        let target = unique_in_downloads(&download_name(&url, destination));
                        pending.lock().unwrap().insert(url.to_string(), target.clone());
                        *destination = target;
                    }
                    DownloadEvent::Finished { url, path, success } => {
                        let saved = path.or_else(|| pending.lock().unwrap().remove(url.as_str()));
                        if let (true, Some(p)) = (success, saved) {
                            let _ = std::process::Command::new("/usr/bin/open").arg("-R").arg(p).spawn();
                        }
                    }
                    _ => {}
                }
                true
            }
        })
.build()
}

/// Extra windows open at the next launch (each on the screen it was on: window-state keys by label).
struct Windows { quitting: AtomicBool, open: Mutex<Vec<String>>, file: PathBuf }

impl Windows {
    fn save(&self) {
        let list = self.open.lock().unwrap().clone();
        if let Some(dir) = self.file.parent() { let _ = std::fs::create_dir_all(dir); }
        let _ = std::fs::write(&self.file, serde_json::to_string(&list).unwrap_or_else(|_| "[]".into()));
    }
}

fn open_extra_window(app: &AppHandle, label: String, query: String) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Some(w) = app.get_webview_window(&label) { let _ = w.set_focus(); return; }
        match build_window(&app, &label, &query) {
            Ok(w) => {
                let _ = w.set_focus();
                let windows = app.state::<Windows>();
                let mut open = windows.open.lock().unwrap();
                if !open.contains(&label) { open.push(label); }
                drop(open);
                windows.save();
            }
            Err(e) => eprintln!("[atalaya] could not open window {label}: {e}"),
        }
    });
}

#[derive(serde::Deserialize)]
struct OpenWindow { query: Option<String> }
#[derive(serde::Deserialize)]
struct FocusWindow { label: String }

fn main() {
    let app = tauri::Builder::default()
        // Single instance: opening it again brings the window to the front.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main").or_else(|| app.webview_windows().into_values().next()) {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .manage(Bridge(Mutex::new(None)))
        .on_window_event(|window, event| {
            if let WindowEvent::Destroyed = event {
                let label = window.label().to_string();
                if !label.starts_with("w-") { return; }
                let windows = window.app_handle().state::<Windows>();
                if windows.quitting.load(Ordering::SeqCst) { return; }
                windows.open.lock().unwrap().retain(|l| l != &label);
                windows.save();
                let _ = window.app_handle().emit("atalaya:window-closed", label);
            }
        })
        .setup(|app| {
            let dist = app.path().resource_dir()?.join("dist");
            let (mut rx, child) = app
                .shell()
                .sidecar("atalaya-bridge")?
                .env("ATALAYA_DIST", dist.to_string_lossy().to_string())
                .env("ATALAYA_BRIDGE_PORT", BRIDGE_PORT.to_string())
                .env("ATALAYA_TUNNEL_PORT", TUNNEL_PORT.to_string())
                .spawn()?;
            app.state::<Bridge>().0.lock().unwrap().replace(child);

            // Pipe the bridge output to the app log (macOS Console / terminal).
            tauri::async_runtime::spawn(async move {
                while let Some(event) = rx.recv().await {
                    match event {
                        CommandEvent::Stdout(line) | CommandEvent::Stderr(line) => eprint!("{}", String::from_utf8_lossy(&line)),
                        CommandEvent::Terminated(t) => eprintln!("[atalaya] the bridge exited: {:?}", t.code),
                        _ => {}
                    }
                }
            });

            if !wait_for_port(BRIDGE_PORT, Duration::from_secs(15)) {
                eprintln!("[atalaya] the bridge did not start on port {BRIDGE_PORT}");
            }

            let windows_file = app.path().app_config_dir()?.join("windows.json");
            let saved: Vec<String> = std::fs::read_to_string(&windows_file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
            app.manage(Windows { quitting: AtomicBool::new(false), open: Mutex::new(Vec::new()), file: windows_file });
            build_window(app.handle(), "main", "")?;
            for label in saved.into_iter().filter(|l| l.starts_with("w-") && l[2..].chars().all(|c| c.is_ascii_alphanumeric())) {
                open_extra_window(app.handle(), label, String::new());
            }

            // The UI asks for windows through events (they work for the bridge origin without app commands).
            let handle = app.handle().clone();
            app.listen_any("atalaya:open-window", move |event| {
                let req: OpenWindow = serde_json::from_str(event.payload()).unwrap_or(OpenWindow { query: None });
                let id = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
                // Only our own query keys travel to the new window's URL.
                let query = req.query.unwrap_or_default().split('&')
                    .filter(|kv| ["open=", "profile=", "title="].iter().any(|k| kv.starts_with(k)))
                    .collect::<Vec<_>>().join("&");
                open_extra_window(&handle, format!("w-{id}"), query);
            });
            let handle = app.handle().clone();
            app.listen_any("atalaya:focus-window", move |event| {
                if let Ok(req) = serde_json::from_str::<FocusWindow>(event.payload()) {
                    if let Some(w) = handle.get_webview_window(&req.label) {
                        let _ = w.unminimize();
                        let _ = w.show();
                        let _ = w.set_focus();
                    }
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to start Atalaya");

    app.run(|handle, event| {
        if let RunEvent::ExitRequested { .. } = event {
            handle.state::<Windows>().quitting.store(true, Ordering::SeqCst);
        }
        if let RunEvent::Exit = event {
            // Graceful shutdown: the bridge closes the SSH tunnel and ticket channel before exiting.

            if let Some(mut child) = handle.state::<Bridge>().0.lock().unwrap().take() {
                let _ = child.write(b"quit\n");
                std::thread::sleep(Duration::from_millis(400));
            }
        }
    });
}
