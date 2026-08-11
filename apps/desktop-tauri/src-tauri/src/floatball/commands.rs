//! Tauri commands that drive the float-ball window.
//!
//! Thin wrappers around the local `window` module. User-initiated changes
//! keep persisted settings in sync; the resize command applies a new size
//! and re-asserts the native interaction state together.

use codexbar::settings::Settings;
use tauri::{AppHandle, Manager};

use super::window as floatball_window;

#[tauri::command]
pub async fn show_float_ball(app: AppHandle) -> Result<(), String> {
    let mut settings = Settings::load();
    settings.float_ball_enabled = true;
    settings.save().map_err(|e| e.to_string())?;
    floatball_window::show(&app)
}

#[tauri::command]
pub fn hide_float_ball(app: AppHandle) -> Result<(), String> {
    let mut settings = Settings::load();
    settings.float_ball_enabled = false;
    settings.save().map_err(|e| e.to_string())?;
    floatball_window::hide(&app)
}

#[tauri::command]
pub fn resize_float_ball(
    app: AppHandle,
    width: f64,
    height: f64,
    restore_x: Option<i32>,
    restore_y: Option<i32>,
) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(floatball_window::FLOATBALL_LABEL) {
        let restore_position = restore_x.zip(restore_y);
        floatball_window::resize(&window, width, height, restore_position)?;
    }
    Ok(())
}

#[tauri::command]
pub fn dock_float_ball(
    app: AppHandle,
    edge: floatball_window::SnapEdge,
    docked_width: f64,
    docked_height: f64,
) -> Result<(), String> {
    let Some(window) = app.get_webview_window(floatball_window::FLOATBALL_LABEL) else {
        return Ok(());
    };
    floatball_window::dock_to_edge(&window, edge, docked_width, docked_height)
}
