//! Self-contained "Float Ball" feature module.
//!
//! Owns the auxiliary `floatball` Tauri window, the Tauri commands that
//! mutate it, the settings-patch surface and the startup restore hook. It
//! exists to bring the Codex quota float ball to the desktop shell while
//! keeping the existing FloatBar pill strip untouched.

mod commands;
mod window;

pub use commands::*;
pub use window::{FLOAT_BALL_CONFIG_CHANGED_EVENT, FLOATBALL_LABEL};

use codexbar::settings::Settings;
use tauri::{Emitter, Manager};
use std::sync::atomic::{AtomicU64, Ordering};

pub const FLOAT_BALL_EDGE_TOUCHED_EVENT: &str = "float-ball-edge-touched";
static MOVE_GENERATION: AtomicU64 = AtomicU64::new(0);

/// Reopen the float ball on app start if it was enabled previously.
///
/// Called once from `main.rs::setup`.
pub fn install(app: &tauri::AppHandle) {
    let persisted = Settings::load();
    if persisted.float_ball_enabled {
        let _ = window::show(app);
    }
}

/// Handle a `WindowEvent` targeting the float ball window. Returns `true`
/// when the event was for the float ball (and was handled), `false`
/// otherwise so the caller can fall through to its own handling.
pub fn handle_window_event(window: &tauri::Window, event: &tauri::WindowEvent) -> bool {
    if window.label() != FLOATBALL_LABEL {
        return false;
    }
    match event {
        tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => {
            // Clamp back into the work area so the ball can't be dragged off
            // screen or into the taskbar strip, then reassert topmost.
            window::clamp_to_work_area(window);
            if let Some(ball) = window.app_handle().get_webview_window(FLOATBALL_LABEL) {
                window::apply_always_on_top(&ball);
                if matches!(event, tauri::WindowEvent::Moved(_)) {
                    let generation = MOVE_GENERATION.fetch_add(1, Ordering::Relaxed) + 1;
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(std::time::Duration::from_millis(60)).await;
                        if MOVE_GENERATION.load(Ordering::Relaxed) != generation {
                            return;
                        }
                        if let Ok(Some(edge)) = window::nearby_snap_edge(&ball) {
                            let _ = ball.emit(FLOAT_BALL_EDGE_TOUCHED_EVENT, edge);
                        }
                    });
                }
            }
        }
        tauri::WindowEvent::CloseRequested { .. } => window::remember_geometry(window),
        _ => {}
    }
    true
}

/// Bring the float ball in line with persisted settings: open or close.
/// Used after a settings patch is saved.
pub fn apply_state(app: &tauri::AppHandle, settings: &Settings) {
    let open = app.get_webview_window(FLOATBALL_LABEL).is_some();
    if settings.float_ball_enabled && !open {
        let _ = window::show(app);
    } else if !settings.float_ball_enabled && open {
        let _ = window::hide(app);
    }
}

/// Single-field settings patch owned by this module, mirroring the FloatBar
/// `SettingsPatch` so the desktop command surface can stay self-contained.
#[derive(Debug, Default)]
pub struct SettingsPatch {
    pub enabled: Option<bool>,
}

impl SettingsPatch {
    pub fn is_empty(&self) -> bool {
        self.enabled.is_none()
    }
}

/// React to a saved settings patch: emit the live-config event and bring the
/// window in line. No-op when nothing in the patch was float-ball related.
pub fn after_settings_saved(
    app: &tauri::AppHandle,
    patch: &SettingsPatch,
    settings: &Settings,
    notify_live_config: bool,
) {
    if notify_live_config || !patch.is_empty() {
        notify_settings_changed(app);
    }
    if !patch.is_empty() {
        apply_state(app, settings);
    }
}

pub fn notify_settings_changed(app: &tauri::AppHandle) {
    let _ = app.emit(FLOAT_BALL_CONFIG_CHANGED_EVENT, ());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_patch_is_empty_by_default() {
        assert!(SettingsPatch::default().is_empty());
    }
}
