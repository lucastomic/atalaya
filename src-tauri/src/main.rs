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
use tauri::{Manager, RunEvent, TitleBarStyle, Url, WebviewUrl, WebviewWindowBuilder};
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

fn main() {
    let app = tauri::Builder::default()
        // Single instance: opening it again brings the window to the front.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .manage(Bridge(Mutex::new(None)))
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

            let url = format!("http://127.0.0.1:{BRIDGE_PORT}/").parse().expect("valid url");
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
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
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to start Atalaya");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            // Graceful shutdown: the bridge closes the SSH tunnel and ticket channel before exiting.

            if let Some(mut child) = handle.state::<Bridge>().0.lock().unwrap().take() {
                let _ = child.write(b"quit\n");
                std::thread::sleep(Duration::from_millis(400));
            }
        }
    });
}
