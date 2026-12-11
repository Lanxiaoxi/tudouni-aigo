//! The Workspace Dock's own window (`label: "dock"`), for the detached mode.
//!
//! The dock can live in two places: as a column of the main window (docked) or
//! in a window of its own (detached). This module owns the second window's
//! lifetime and the one piece of state the two windows share through Rust: the
//! **dock context** — which workspace the dock shows, plus the window-level dock
//! state — which the main window sets and the dock window pulls.
//!
//! Why the context goes through Rust rather than through a URL or an event
//! alone:
//!
//! - a remote workspace's target can carry an SSH password, so it must not be
//!   written into a URL (URLs end up in logs and history);
//! - events have no queue: one emitted before the new window has subscribed is
//!   lost (the splash learned this the hard way), so the first read has to be a
//!   pull (`dock_context_get`), and only later updates are pushed.
//!
//! **Event names are per direction, on purpose.** A JS `listen` subscribes with
//! target `Any`, and `emit_to` in tauri 2 only *filters* — an `Any` listener in
//! every webview still matches. So `dock://context` is only ever listened to by
//! the dock window, `dock://window-gone` only by the main one, and the dock's
//! own close request is `dock://close-requested`, never the main window's
//! `window://close-requested` (which would raise the quit prompt).
//!
//! The context lives in memory only. It holds the same remote target the main
//! window's JS heap already holds, and is never written to disk.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

/// The window label. One detached dock at most (decision D3).
pub(crate) const DOCK_LABEL: &str = "dock";

/// Pushed to the dock window whenever the main window updates the context.
const EVT_CONTEXT: &str = "dock://context";
/// The dock window's own close request (Alt+F4, taskbar close).
const EVT_CLOSE_REQUESTED: &str = "dock://close-requested";
/// Told to the main window when the dock window is gone, however it went.
const EVT_WINDOW_GONE: &str = "dock://window-gone";

/// How long the dock's front end has to finish its close flow (hand the
/// terminals back, tell the main window) before the window is destroyed anyway.
/// Same reasoning as `CLOSE_PROMPT_TIMEOUT`: a window that cannot be closed is
/// worse than a hand-over that is skipped — the main window's re-attach
/// overrides the host's state without the dock's cooperation.
const DOCK_CLOSE_TIMEOUT: Duration = Duration::from_secs(3);

/// Minimum inner size, logical pixels.
const MIN_WIDTH: f64 = 360.0;
const MIN_HEIGHT: f64 = 420.0;
/// Default width when there is no remembered rect, logical pixels.
const DEFAULT_WIDTH: f64 = 460.0;
/// How much of a remembered rect has to be on some screen for it to be kept.
const MIN_VISIBLE_W: i64 = 120;
const MIN_VISIBLE_H: i64 = 80;

/// Bumped every time a dock window is created, so a close watchdog armed for
/// one window can never destroy the next.
static DOCK_GENERATION: AtomicU64 = AtomicU64::new(0);

/// The last context the main window set. `None` until it sets one.
#[derive(Default)]
pub(crate) struct DockContextStore(Mutex<Option<serde_json::Value>>);

/// A window rectangle in physical pixels, the shape the front end remembers.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// One screen's work area, physical pixels.
#[derive(Clone, Copy, Debug)]
struct Area {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

/// Keep a remembered rect only if enough of it lands on some screen.
///
/// The screen it was saved on may be gone (a laptop undocked from its second
/// monitor), and a window restored there would be invisible and unreachable.
/// The size is clamped up to the minimum first, so a corrupted tiny rect does
/// not survive as a sliver.
fn validate_rect(rect: Rect, areas: &[Area], min: (u32, u32)) -> Option<Rect> {
    let rect = Rect {
        width: rect.width.max(min.0),
        height: rect.height.max(min.1),
        ..rect
    };
    let visible = areas.iter().any(|a| {
        let left = i64::from(rect.x).max(i64::from(a.x));
        let top = i64::from(rect.y).max(i64::from(a.y));
        let right = (i64::from(rect.x) + i64::from(rect.width)).min(i64::from(a.x) + i64::from(a.width));
        let bottom =
            (i64::from(rect.y) + i64::from(rect.height)).min(i64::from(a.y) + i64::from(a.height));
        right - left >= MIN_VISIBLE_W && bottom - top >= MIN_VISIBLE_H
    });
    visible.then_some(rect)
}

/// Where the dock goes without a usable remembered rect: just right of the main
/// window, as tall as it; centred on the main window's screen when that does not
/// fit.
fn default_rect(main: Rect, area: Option<Area>, width: u32) -> Rect {
    let beside = Rect {
        x: main.x + main.width as i32,
        y: main.y,
        width,
        height: main.height,
    };
    let Some(a) = area else { return beside };
    let fits = i64::from(beside.x) + i64::from(beside.width) <= i64::from(a.x) + i64::from(a.width);
    if fits {
        return beside;
    }
    let height = main.height.min(a.height);
    Rect {
        x: a.x + (a.width.saturating_sub(width) / 2) as i32,
        y: a.y + (a.height.saturating_sub(height) / 2) as i32,
        width,
        height,
    }
}

fn show_and_focus(window: &tauri::WebviewWindow) -> Result<(), String> {
    window
        .show()
        .and_then(|_| window.unminimize())
        .and_then(|_| window.set_focus())
        .map_err(|e| format!("could not show the window: {e}"))
}

/// Destroy the dock window if it exists. Used by every real exit path, before
/// the main window goes (decision D5: the dock only closes with the app).
pub(crate) fn destroy_dock(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(DOCK_LABEL) {
        let _ = window.destroy();
    }
}

/// Open the dock window, or focus it if it is already open.
///
/// **Async on purpose**: creating a window from a synchronous command runs on
/// the main thread and deadlocks on Windows (tauri's documented caveat).
#[tauri::command]
pub(crate) async fn dock_window_open(app: AppHandle, rect: Option<Rect>) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(DOCK_LABEL) {
        return show_and_focus(&window);
    }
    let main = app.get_webview_window("main");

    let mut areas = Vec::new();
    let monitors = match &main {
        Some(m) => m.available_monitors().unwrap_or_default(),
        None => app.available_monitors().unwrap_or_default(),
    };
    for m in &monitors {
        let wa = m.work_area();
        areas.push(Area {
            x: wa.position.x,
            y: wa.position.y,
            width: wa.size.width,
            height: wa.size.height,
        });
    }
    let scale = main
        .as_ref()
        .and_then(|m| m.scale_factor().ok())
        .unwrap_or(1.0);
    let min = ((MIN_WIDTH * scale) as u32, (MIN_HEIGHT * scale) as u32);

    let placed = rect.and_then(|r| validate_rect(r, &areas, min)).unwrap_or_else(|| {
        let main_rect = main
            .as_ref()
            .and_then(|m| {
                let p = m.outer_position().ok()?;
                let s = m.outer_size().ok()?;
                Some(Rect { x: p.x, y: p.y, width: s.width, height: s.height })
            })
            .unwrap_or(Rect { x: 100, y: 100, width: 1280, height: 800 });
        let area = main
            .as_ref()
            .and_then(|m| m.current_monitor().ok().flatten())
            .map(|m| {
                let wa = m.work_area();
                Area { x: wa.position.x, y: wa.position.y, width: wa.size.width, height: wa.size.height }
            });
        default_rect(main_rect, area, (DEFAULT_WIDTH * scale) as u32)
    });

    let (r, g, b) = crate::window_theme::WINDOW_BG_DARK;
    let window = WebviewWindowBuilder::new(&app, DOCK_LABEL, WebviewUrl::App("dock.html".into()))
        .title("tudouni-aigo · Workspace")
        .decorations(false)
        .resizable(true)
        .maximizable(true)
        .min_inner_size(MIN_WIDTH, MIN_HEIGHT)
        .background_color(tauri::window::Color(r, g, b, 255))
        .visible(false)
        .build()
        .map_err(|e| format!("could not create the dock window: {e}"))?;
    DOCK_GENERATION.fetch_add(1, Ordering::SeqCst);

    let _ = crate::window_theme::correct_window_colour(&window);
    let _ = window.set_size(tauri::PhysicalSize::new(placed.width, placed.height));
    let _ = window.set_position(tauri::PhysicalPosition::new(placed.x, placed.y));
    show_and_focus(&window)
}

/// Bring the dock window to the front.
#[tauri::command]
pub(crate) fn dock_window_focus(app: AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window(DOCK_LABEL)
        .ok_or("the dock window does not exist")?;
    show_and_focus(&window)
}

/// Bring the **main** window to the front — from the tray too. Used when a
/// pick started in the main window completes in the dock (decision D4).
#[tauri::command]
pub(crate) fn dock_window_focus_main(app: AppHandle) -> Result<(), String> {
    crate::tray::tray_show_inner(&app)
}

/// Destroy the dock window. `destroy`, not `close`: `close` would raise
/// `CloseRequested` again and land back in the dock's close flow.
#[tauri::command]
pub(crate) fn dock_window_close(app: AppHandle) -> Result<(), String> {
    destroy_dock(&app);
    Ok(())
}

/// Store the context and push it to the dock window if it is open.
///
/// `push: false` only refreshes the stored copy: the main window uses it for
/// changes that *came from* the dock window (echoing them back would fight a
/// splitter mid-drag), while a reload of the dock window still has to find the
/// latest state here.
#[tauri::command]
pub(crate) fn dock_context_set(
    app: AppHandle,
    store: tauri::State<'_, DockContextStore>,
    payload: serde_json::Value,
    push: Option<bool>,
) -> Result<(), String> {
    *store.0.lock().map_err(|_| "the dock context lock is poisoned")? = Some(payload.clone());
    if push.unwrap_or(true) && app.get_webview_window(DOCK_LABEL).is_some() {
        let _ = app.emit_to(DOCK_LABEL, EVT_CONTEXT, payload);
    }
    Ok(())
}

/// The last context the main window set, for the dock window's first read.
#[tauri::command]
pub(crate) fn dock_context_get(
    store: tauri::State<'_, DockContextStore>,
) -> Result<Option<serde_json::Value>, String> {
    Ok(store.0.lock().map_err(|_| "the dock context lock is poisoned")?.clone())
}

/// The dock window's share of the window event handler.
///
/// - A close request is refused and handed to the front end, which runs the
///   same flow as the title bar's X (hand the terminals back, tell the main
///   window). A watchdog destroys the window if that does not finish.
/// - Destruction, however it happened (including a crashed renderer), is told
///   to the main window so it can take the terminals back.
/// - The main window being destroyed takes the dock with it, so the app can
///   exit when its last window closes.
pub(crate) fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    match (window.label(), event) {
        (DOCK_LABEL, tauri::WindowEvent::CloseRequested { api, .. }) => {
            api.prevent_close();
            let app = window.app_handle().clone();
            let _ = app.emit_to(DOCK_LABEL, EVT_CLOSE_REQUESTED, ());
            let generation = DOCK_GENERATION.load(Ordering::SeqCst);
            thread::spawn(move || {
                thread::sleep(DOCK_CLOSE_TIMEOUT);
                if DOCK_GENERATION.load(Ordering::SeqCst) == generation {
                    destroy_dock(&app);
                }
            });
        }
        (DOCK_LABEL, tauri::WindowEvent::Destroyed) => {
            let _ = window.app_handle().emit_to("main", EVT_WINDOW_GONE, ());
        }
        ("main", tauri::WindowEvent::Destroyed) => {
            destroy_dock(window.app_handle());
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: Area = Area { x: 0, y: 0, width: 1920, height: 1040 };
    const MIN: (u32, u32) = (360, 420);

    #[test]
    fn a_rect_entirely_off_screen_is_dropped() {
        let r = Rect { x: 2500, y: 100, width: 500, height: 700 };
        assert_eq!(validate_rect(r, &[SCREEN], MIN), None);
    }

    #[test]
    fn a_rect_with_no_screens_at_all_is_dropped() {
        let r = Rect { x: 0, y: 0, width: 500, height: 700 };
        assert_eq!(validate_rect(r, &[], MIN), None);
    }

    #[test]
    fn a_partly_visible_rect_with_enough_overlap_is_kept() {
        let r = Rect { x: 1700, y: 100, width: 500, height: 700 };
        assert_eq!(validate_rect(r, &[SCREEN], MIN), Some(r));
    }

    #[test]
    fn a_sliver_on_screen_is_not_enough() {
        let r = Rect { x: 1850, y: 100, width: 500, height: 700 };
        assert_eq!(validate_rect(r, &[SCREEN], MIN), None);
    }

    #[test]
    fn a_rect_on_the_second_screen_is_kept() {
        let second = Area { x: 1920, y: 0, width: 1920, height: 1040 };
        let r = Rect { x: 2500, y: 100, width: 500, height: 700 };
        assert_eq!(validate_rect(r, &[SCREEN, second], MIN), Some(r));
    }

    #[test]
    fn a_rect_below_the_minimum_is_clamped() {
        let r = Rect { x: 100, y: 100, width: 10, height: 20 };
        assert_eq!(
            validate_rect(r, &[SCREEN], MIN),
            Some(Rect { x: 100, y: 100, width: 360, height: 420 })
        );
    }

    #[test]
    fn the_default_goes_beside_the_main_window_when_it_fits() {
        let main = Rect { x: 100, y: 50, width: 1200, height: 800 };
        assert_eq!(
            default_rect(main, Some(SCREEN), 460),
            Rect { x: 1300, y: 50, width: 460, height: 800 }
        );
    }

    #[test]
    fn the_default_is_centred_when_there_is_no_room_beside() {
        let main = Rect { x: 0, y: 0, width: 1920, height: 1040 };
        assert_eq!(
            default_rect(main, Some(SCREEN), 460),
            Rect { x: 730, y: 0, width: 460, height: 1040 }
        );
    }
}
