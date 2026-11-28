// Atalaya — app de escritorio.
// Arranca el puente local (sidecar `atalaya-bridge`, el mismo server/bridge.ts compilado con Deno),
// espera a que escuche y abre la ventana sobre la interfaz que sirve. Al salir, para el puente
// (que a su vez cierra el túnel SSH y el canal de tickets).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::TcpStream;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{Manager, RunEvent, TitleBarStyle, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

/// Puertos propios de la app: no chocan con `npm run dev` (4317 / 19130).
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

fn main() {
    let app = tauri::Builder::default()
        // Una sola instancia: abrirla otra vez trae la ventana al frente.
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

            // Volcar la salida del puente al log de la app (Consola de macOS / terminal).
            tauri::async_runtime::spawn(async move {
                while let Some(event) = rx.recv().await {
                    match event {
                        CommandEvent::Stdout(line) | CommandEvent::Stderr(line) => eprint!("{}", String::from_utf8_lossy(&line)),
                        CommandEvent::Terminated(t) => eprintln!("[atalaya] el puente terminó: {:?}", t.code),
                        _ => {}
                    }
                }
            });

            if !wait_for_port(BRIDGE_PORT, Duration::from_secs(15)) {
                eprintln!("[atalaya] el puente no arrancó en el puerto {BRIDGE_PORT}");
            }

            let url = format!("http://127.0.0.1:{BRIDGE_PORT}/").parse().expect("url válida");
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("Atalaya")
                .inner_size(1440.0, 900.0)
                .min_inner_size(900.0, 600.0)
                .title_bar_style(TitleBarStyle::Overlay)
                .hidden_title(true)
                // Que los archivos que se sueltan en la ventana lleguen a la interfaz (arrastrar y soltar
                // en los paneles). Si no, Tauri los intercepta y la web nunca recibe el evento drop.
                .disable_drag_drop_handler()
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("no se pudo iniciar Atalaya");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            // Apagado ordenado: el puente cierra el túnel SSH y el canal de tickets antes de salir.
            if let Some(mut child) = handle.state::<Bridge>().0.lock().unwrap().take() {
                let _ = child.write(b"quit\n");
                std::thread::sleep(Duration::from_millis(400));
            }
        }
    });
}
