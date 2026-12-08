// claudo, as a desktop app.
//
// The app is a shell around the board, and it carries the board with it: the
// daemon is compiled into a single binary that sits beside this one inside the
// bundle, so an app someone downloaded needs nothing else installed — no bun,
// no checkout, no `bun install`. What the app adds on top is that the daemon
// is always up (started here, restarted from the tray) and that it comes back
// on its own after a reboot.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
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
const DAEMON: &str = "claudod";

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

/// The daemon, which ships inside this bundle: `externalBin` in
/// tauri.conf.json puts it next to this executable in `Contents/MacOS`.
/// Nothing is looked up on the machine, which is the point — the only thing
/// the board needs on a Mac that has never seen it is this app.
fn daemon_binary() -> Option<PathBuf> {
    if let Ok(path) = std::env::var("CLAUDO_DAEMON") {
        let path = PathBuf::from(path);
        if path.is_file() {
            return Some(path);
        }
    }
    let beside = std::env::current_exe().ok()?.parent()?.join(DAEMON);
    beside.is_file().then_some(beside)
}

fn start_daemon() -> Result<Child, String> {
    let daemon = daemon_binary()
        .ok_or_else(|| format!("{DAEMON} is missing from this build — rebuild the app"))?;
    Command::new(daemon)
        // The daemon reads ~/.claude and shells out to git in other people's
        // repos; it has no use for a working directory of its own, and home is
        // the one directory that is certain to exist.
        .current_dir(std::env::var("HOME").unwrap_or_else(|_| "/".into()))
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("could not start the board daemon: {e}"))
}

/// Start the daemon unless something already answers on the port — which it
/// will when the board is being run from a checkout in a terminal, and that
/// one should win, because it is the one being worked on.
fn ensure_daemon(state: &State<'_, Daemon>) -> Result<(), String> {
    if is_up() {
        return Ok(());
    }
    let child = start_daemon()?;
    *state.0.lock().unwrap() = Some(child);
    Ok(())
}

fn stop_daemon(state: &State<'_, Daemon>) {
    if let Some(mut child) = state.0.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// The board window, or focus the one already open. `stalled` is the window
/// opening after the wait ran out, which is the one case worth saying out loud.
fn show_board(app: &AppHandle, stalled: bool) {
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
    // Until the daemon answers, the bundled page stands in: waiting for it, or
    // saying that it never came up and what the tray can do about that.
    let url = if up {
        WebviewUrl::External(BOARD_URL.parse().expect("the board URL is a constant"))
    } else if stalled {
        WebviewUrl::App("index.html?stalled".into())
    } else {
        WebviewUrl::App("index.html".into())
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
                    "open" => show_board(app, false),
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
                        show_board(tray.app_handle(), false);
                    }
                })
                .build(app)?;

            // Open the window once the daemon answers, so the first paint is
            // the board itself rather than the placeholder.
            thread::spawn(move || {
                let came_up = wait_until_up(Duration::from_secs(25));
                let opener = handle.clone();
                let _ = handle.run_on_main_thread(move || show_board(&opener, !came_up));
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
