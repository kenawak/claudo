// claudo, as a desktop app.
//
// The app is a shell: the board itself is the same local daemon and the same
// page you get from `bun run board`. What the app adds is that the daemon is
// always up (started here, restarted from the tray) and that it comes back on
// its own after a reboot.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, RunEvent, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_autostart::MacosLauncher;

const PORT: u16 = 4747;
const BOARD_URL: &str = "http://127.0.0.1:4747";

/// The daemon this app started, so it can be stopped and restarted.
#[derive(Default)]
struct Daemon(Mutex<Option<Child>>);

fn address() -> SocketAddr {
    ([127, 0, 0, 1], PORT).into()
}

/// Something is already serving the board — this app's daemon, or one you
/// started in a terminal. Either is fine; the app never starts a second.
fn is_up() -> bool {
    TcpStream::connect_timeout(&address(), Duration::from_millis(400)).is_ok()
}

fn wait_until_up(limit: Duration) -> bool {
    let deadline = Instant::now() + limit;
    while Instant::now() < deadline {
        if is_up() {
            return true;
        }
        thread::sleep(Duration::from_millis(250));
    }
    false
}

/// A GUI app inherits almost no PATH, so bun has to be found by looking.
fn find_bun() -> Option<PathBuf> {
    let home = std::env::var("HOME").unwrap_or_default();
    let candidates = [
        std::env::var("CLAUDO_BUN_BIN").unwrap_or_default(),
        format!("{home}/.bun/bin/bun"),
        "/opt/homebrew/bin/bun".into(),
        "/usr/local/bin/bun".into(),
        format!("{home}/.local/bin/bun"),
    ];
    candidates
        .iter()
        .filter(|p| !p.is_empty())
        .map(PathBuf::from)
        .find(|p| p.is_file())
}

/// A folder is a claudo checkout if the daemon is in it.
fn is_checkout(path: &Path) -> bool {
    path.join("server/server.ts").is_file()
}

/// The daemon records where it was started from, so running the board once
/// from a terminal is all it takes to tell the app where the checkout is —
/// wherever on disk that happens to be.
fn root_from_daemon_note(home: &str) -> Option<PathBuf> {
    let claude =
        std::env::var("CLAUDE_CONFIG_DIR").unwrap_or_else(|_| format!("{home}/.claude"));
    let text = std::fs::read_to_string(PathBuf::from(claude).join("claudo/daemon.json")).ok()?;
    let note: serde_json::Value = serde_json::from_str(&text).ok()?;
    Some(PathBuf::from(note.get("root")?.as_str()?))
}

/// Where the checkout lives. An app someone downloaded has no idea, so it
/// looks: the environment, the note the daemon left, the folders people
/// actually keep repos in, and last the path this build was made from — which
/// exists only on the machine that built it.
fn project_root() -> Option<PathBuf> {
    let home = std::env::var("HOME").unwrap_or_default();
    let mut tried: Vec<PathBuf> = Vec::new();

    if let Ok(root) = std::env::var("CLAUDO_ROOT") {
        tried.push(PathBuf::from(root));
    }
    if let Some(noted) = root_from_daemon_note(&home) {
        tried.push(noted);
    }
    for folder in [
        "", "Work", "Work/Projects", "Projects", "src", "code", "dev", "Developer",
        "Documents", "repos", "git",
    ] {
        let mut path = PathBuf::from(&home);
        if !folder.is_empty() {
            path.push(folder);
        }
        path.push("claudo");
        tried.push(path);
    }
    if let Some(built) = option_env!("CLAUDO_ROOT") {
        tried.push(PathBuf::from(built));
    }

    tried.into_iter().find(|path| is_checkout(path))
}

fn start_daemon(root: &Path) -> Result<Child, String> {
    let bun = find_bun().ok_or_else(|| {
        "could not find bun — install it, or set CLAUDO_BUN_BIN to its path".to_string()
    })?;
    Command::new(bun)
        .arg("run")
        .arg("server/server.ts")
        .current_dir(root)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("could not start the board daemon: {e}"))
}

fn ensure_daemon(state: &State<'_, Daemon>) -> Result<(), String> {
    if is_up() {
        return Ok(());
    }
    let root = project_root().ok_or_else(|| {
        "no claudo checkout found — clone it, or set CLAUDO_ROOT to where it lives".to_string()
    })?;
    let child = start_daemon(&root)?;
    *state.0.lock().unwrap() = Some(child);
    Ok(())
}

fn stop_daemon(state: &State<'_, Daemon>) {
    if let Some(mut child) = state.0.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// The board window, or focus the one already open.
fn show_board(app: &AppHandle) {
    let up = is_up();
    if let Some(window) = app.get_webview_window("board") {
        // A window that opened on the placeholder has to be sent to the board
        // once the daemon answers, or it sits on the placeholder forever.
        if up {
            let _ = window.navigate(BOARD_URL.parse().expect("the board URL is a constant"));
        }
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        return;
    }
    // Until the daemon answers, the bundled page explains itself — and says
    // something different when there is no checkout for it to answer from.
    let url = if up {
        WebviewUrl::External(BOARD_URL.parse().expect("the board URL is a constant"))
    } else if project_root().is_some() {
        WebviewUrl::App("index.html".into())
    } else {
        WebviewUrl::App("index.html?setup".into())
    };
    let built = WebviewWindowBuilder::new(app, "board", url)
        .title("claudo")
        .inner_size(1360.0, 900.0)
        .min_inner_size(720.0, 480.0)
        .build();
    if let Ok(window) = built {
        let _ = window.set_focus();
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .manage(Daemon::default())
        .setup(|app| {
            let handle = app.handle().clone();
            let state: State<'_, Daemon> = app.state();

            // Opening at login is the point of the app, so it is on unless the
            // person turns it off; asking once would just be a dialog in the way.
            use tauri_plugin_autostart::ManagerExt;
            let _ = app.autolaunch().enable();

            if let Err(problem) = ensure_daemon(&state) {
                eprintln!("[claudo] {problem}");
            }

            let open = MenuItem::with_id(app, "open", "Open board", true, None::<&str>)?;
            let restart = MenuItem::with_id(app, "restart", "Restart the daemon", true, None::<&str>)?;
            let separator = PredefinedMenuItem::separator(app)?;
            let quit = MenuItem::with_id(app, "quit", "Quit claudo", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &restart, &separator, &quit])?;

            TrayIconBuilder::with_id("claudo")
                .icon_templated(
                    Image::from_bytes(include_bytes!("../icons/tray.png")).expect("tray icon"),
                )
                .tooltip("claudo — the board")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_board(app),
                    "restart" => {
                        let state: State<'_, Daemon> = app.state();
                        stop_daemon(&state);
                        if let Err(problem) = ensure_daemon(&state) {
                            eprintln!("[claudo] {problem}");
                        }
                    }
                    "quit" => {
                        let state: State<'_, Daemon> = app.state();
                        stop_daemon(&state);
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_board(tray.app_handle());
                    }
                })
                .build(app)?;

            // Open the window once the daemon answers, so the first paint is
            // the board itself rather than the placeholder. With no checkout
            // to start there is nothing to wait for: say so straight away.
            let startable = project_root().is_some();
            thread::spawn(move || {
                if startable {
                    wait_until_up(Duration::from_secs(25));
                }
                let opener = handle.clone();
                let _ = handle.run_on_main_thread(move || show_board(&opener));
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("claudo failed to start")
        .run(|app, event| match event {
            // Closing the window leaves the app in the tray, the way a status
            // app should behave; Quit is how you actually leave. A requested
            // exit carries a code, so that one is allowed through.
            RunEvent::ExitRequested { api, code, .. } => {
                if code.is_none() {
                    api.prevent_exit();
                }
            }
            RunEvent::Exit => {
                let state: State<'_, Daemon> = app.state();
                stop_daemon(&state);
            }
            _ => {}
        });
}
