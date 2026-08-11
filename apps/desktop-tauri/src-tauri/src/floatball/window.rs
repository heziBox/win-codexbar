//! Detached "FloatBall" window: a small always-on-top circular quota ball
//! that shows remaining capacity and expands to a detail card on click.
//! Runs as an auxiliary Tauri window labeled `floatball`, independent of the
//! main surface state machine and of the existing FloatBar strip.

use serde::{Deserialize, Serialize};
use tauri::{LogicalPosition, Manager, PhysicalPosition, PhysicalSize, WebviewUrl};

use crate::geometry_store;

pub const FLOATBALL_LABEL: &str = "floatball";
pub const FLOAT_BALL_CONFIG_CHANGED_EVENT: &str = "float-ball-config-changed";
const FLOATBALL_SIZE: f64 = 72.0;
const SNAP_THRESHOLD_LOGICAL: f64 = 4.0;
const WINDOWS_MINIMIZED_COORDINATE: i32 = -32_000;
const STORED_LOGICAL_PARK_THRESHOLD: i32 = -15_000;

/// Windows parks minimized windows at the exact physical coordinate pair
/// (-32000, -32000). Keep this strict so legitimate negative monitor origins
/// are never mistaken for minimized geometry.
fn is_windows_minimized_position(x: i32, y: i32) -> bool {
    x == WINDOWS_MINIMIZED_COORDINATE && y == WINDOWS_MINIMIZED_COORDINATE
}

/// Reject stored (logical) positions that came from a Windows park coordinate
/// at any common DPI scale.
fn is_unusable_stored_logical_position(x: i32, y: i32) -> bool {
    if is_windows_minimized_position(x, y) {
        return true;
    }
    x <= STORED_LOGICAL_PARK_THRESHOLD && y <= STORED_LOGICAL_PARK_THRESHOLD
}

fn should_remember_physical_position(is_minimized: bool, x: i32, y: i32) -> bool {
    !is_minimized && !is_windows_minimized_position(x, y)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SnapEdge {
    Left,
    Right,
}

fn snap_edge_for_gaps(left_gap: i64, right_gap: i64, threshold: i64) -> Option<SnapEdge> {
    let nearest = left_gap.min(right_gap);
    if nearest > threshold {
        return None;
    }
    if left_gap <= right_gap {
        Some(SnapEdge::Left)
    } else {
        Some(SnapEdge::Right)
    }
}

/// Open the float-ball window, restoring a previously stored position.
/// On first launch the ball is placed near the top-right of the primary
/// monitor with a small margin, the classic floating-ball spot.
pub fn show(app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(FLOATBALL_LABEL) {
        window.show().map_err(|e| e.to_string())?;
        apply_always_on_top(&window);
        return Ok(());
    }

    let url = WebviewUrl::App("index.html?window=floatball".into());

    let builder = tauri::WebviewWindowBuilder::new(app, FLOATBALL_LABEL, url)
        .title("CodexBar Float Ball")
        .inner_size(FLOATBALL_SIZE, FLOATBALL_SIZE)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .theme(Some(tauri::Theme::Dark));

    #[cfg(windows)]
    let builder = builder.transparent(true);

    let win = builder
        .background_color(tauri::utils::config::Color(0, 0, 0, 0))
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;

    if let Some(g) = geometry_store::load_entry(FLOATBALL_LABEL)
        .filter(|g| !is_unusable_stored_logical_position(g.x, g.y))
    {
        let _ = win.set_position(LogicalPosition::new(g.x as f64, g.y as f64));
    } else if let Ok(Some(monitor)) = win.primary_monitor() {
        let scale = win.scale_factor().unwrap_or(1.0);
        let x = monitor.position().x as f64 / scale
            + monitor.size().width as f64 / scale
            - FLOATBALL_SIZE
            - 24.0;
        let y = monitor.position().y as f64 / scale + 24.0;
        let _ = win.set_position(LogicalPosition::new(x.max(0.0), y.max(0.0)));
    }

    clamp_to_work_area(&win);
    apply_no_activate(&win);
    apply_always_on_top(&win);
    win.show().map_err(|e| e.to_string())?;
    apply_always_on_top(&win);
    Ok(())
}

/// Hide / destroy the float ball, persisting its position first.
pub fn hide(app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(FLOATBALL_LABEL) {
        remember_geometry(&window);
        window.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Resize the float ball between its collapsed 60x60 ball shape and an
/// expanded detail card, then re-assert native interaction invariants.
pub fn resize(
    window: &tauri::WebviewWindow,
    width: f64,
    height: f64,
    restore_position: Option<(i32, i32)>,
) -> Result<(), String> {
    let width = width.ceil().clamp(1.0, u32::MAX as f64) as u32;
    let height = height.ceil().clamp(1.0, u32::MAX as f64) as u32;
    window
        .set_size(PhysicalSize::new(width, height))
        .map_err(|e| e.to_string())?;
    if let Some((x, y)) = restore_position {
        window
            .set_position(PhysicalPosition::new(x, y))
            .map_err(|e| e.to_string())?;
    }
    clamp_to_work_area(window);
    apply_no_activate(window);
    apply_always_on_top(window);
    Ok(())
}

/// Return an edge only when the dragged ball is touching that work-area edge.
/// Kept separate from docking so the frontend can play the 500 ms fade first.
pub fn nearby_snap_edge(window: &tauri::WebviewWindow) -> Result<Option<SnapEdge>, String> {
    let pos = window.outer_position().map_err(|e| e.to_string())?;
    let size = window.outer_size().map_err(|e| e.to_string())?;
    let Some(monitor) = window.current_monitor().map_err(|e| e.to_string())? else {
        return Ok(None);
    };
    let work = monitor.work_area();
    let left = i64::from(work.position.x);
    let right = left + i64::from(work.size.width);
    let left_gap = (i64::from(pos.x) - left).max(0);
    let right_gap = (right - (i64::from(pos.x) + i64::from(size.width))).max(0);
    let scale = window.scale_factor().unwrap_or(1.0).max(0.1);
    let threshold = (SNAP_THRESHOLD_LOGICAL * scale).round() as i64;
    let Some(edge) = snap_edge_for_gaps(left_gap, right_gap, threshold) else {
        return Ok(None);
    };

    Ok(Some(edge))
}

/// Resize and pin the progress bar flush to the requested work-area edge.
pub fn dock_to_edge(
    window: &tauri::WebviewWindow,
    edge: SnapEdge,
    docked_width: f64,
    docked_height: f64,
) -> Result<(), String> {
    let pos = window.outer_position().map_err(|e| e.to_string())?;
    let Some(monitor) = window.current_monitor().map_err(|e| e.to_string())? else {
        return Ok(());
    };
    let work = monitor.work_area();
    let left = i64::from(work.position.x);
    let top = i64::from(work.position.y);
    let right = left + i64::from(work.size.width);
    let bottom = top + i64::from(work.size.height);

    let width = docked_width.ceil().clamp(1.0, u32::MAX as f64) as u32;
    let height = docked_height.ceil().clamp(1.0, u32::MAX as f64) as u32;
    window
        .set_size(PhysicalSize::new(width, height))
        .map_err(|e| e.to_string())?;
    let x = match edge {
        SnapEdge::Left => left,
        SnapEdge::Right => right - i64::from(width),
    };
    let y = i64::from(pos.y).clamp(top, (bottom - i64::from(height)).max(top));
    window
        .set_position(PhysicalPosition::new(x as i32, y as i32))
        .map_err(|e| e.to_string())?;
    apply_no_activate(window);
    apply_always_on_top(window);
    Ok(())
}

/// Capture current position into the geometry store under the floatball key.
///
/// Accepts any Tauri window handle (`Window` from event callbacks or
/// `WebviewWindow` from `get_webview_window`).
pub fn remember_geometry<R: tauri::Runtime, M: WindowGeometry<R>>(window: &M) {
    let Ok(pos) = window.outer_position() else {
        return;
    };
    let is_minimized = window.is_minimized().unwrap_or(false);
    if !should_remember_physical_position(is_minimized, pos.x, pos.y) {
        return;
    }
    let Ok(size) = window.outer_size() else {
        return;
    };
    let scale = window.scale_factor().unwrap_or(1.0);
    geometry_store::save_entry(
        FLOATBALL_LABEL,
        geometry_store::StoredGeometry {
            x: (pos.x as f64 / scale).round() as i32,
            y: (pos.y as f64 / scale).round() as i32,
            width: Some((size.width as f64 / scale).round() as u32),
            height: Some((size.height as f64 / scale).round() as u32),
        },
    );
}

/// Clamp the window so it stays fully inside the current monitor's work
/// area — the user can never drag the ball into the taskbar strip or off
/// the visible desktop. No-op when geometry cannot be read.
pub fn clamp_to_work_area<R: tauri::Runtime, M: WindowGeometry<R>>(window: &M) {
    let (Ok(pos), Ok(size)) = (window.outer_position(), window.outer_size()) else {
        return;
    };
    let Ok(Some(monitor)) = window.current_monitor() else {
        return;
    };
    let work = monitor.work_area();
    let left = i64::from(work.position.x);
    let top = i64::from(work.position.y);
    let right = left + i64::from(work.size.width);
    let bottom = top + i64::from(work.size.height);

    let x = i64::from(pos.x);
    let y = i64::from(pos.y);
    let w = i64::from(size.width);
    let h = i64::from(size.height);

    // Ball must be fully inside the work area; if it is larger than the
    // work area (never for the 60x60 ball, possible for an expanded card
    // on a tiny screen) pin it to the top-left so at least it stays visible.
    let clamped_x = if w >= right - left {
        left
    } else {
        x.clamp(left, right - w)
    };
    let clamped_y = if h >= bottom - top {
        top
    } else {
        y.clamp(top, bottom - h)
    };

    if clamped_x != x || clamped_y != y {
        let _ = window.set_physical_position(PhysicalPosition::new(
            clamped_x as i32,
            clamped_y as i32,
        ));
    }
}

/// Re-assert native topmost ordering without activating the window.
pub fn apply_always_on_top(window: &tauri::WebviewWindow) {
    let _ = window;
    #[cfg(windows)]
    {
        use raw_window_handle::HasWindowHandle;
        let Ok(handle) = window.window_handle() else {
            return;
        };
        let raw_window_handle::RawWindowHandle::Win32(h) = handle.as_raw() else {
            return;
        };
        unsafe {
            const HWND_TOPMOST: isize = -1;
            const SWP_NOSIZE: u32 = 0x0001;
            const SWP_NOMOVE: u32 = 0x0002;
            const SWP_NOACTIVATE: u32 = 0x0010;
            let flags = SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE;
            if SetWindowPos(h.hwnd.get(), HWND_TOPMOST, 0, 0, 0, 0, flags) == 0 {
                tracing::warn!(
                    error = %std::io::Error::last_os_error(),
                    "failed to restore floatball topmost z-order"
                );
            }
        }
    }
}

/// Keep the float ball from activating when it is shown or clicked.
pub fn apply_no_activate(window: &tauri::WebviewWindow) {
    let _ = window;
    #[cfg(windows)]
    {
        use raw_window_handle::HasWindowHandle;
        let Ok(handle) = window.window_handle() else {
            return;
        };
        let raw_window_handle::RawWindowHandle::Win32(h) = handle.as_raw() else {
            return;
        };
        unsafe {
            const WS_EX_NOACTIVATE: isize = 0x08000000;
            let ex = GetWindowLongPtrW(h.hwnd.get(), GWL_EXSTYLE);
            if ex & WS_EX_NOACTIVATE == 0 {
                set_extended_style(h.hwnd.get(), ex | WS_EX_NOACTIVATE);
            }
        }
    }
}

/// Subset of `tauri::WebviewWindow` / `tauri::Window` used by the geometry
/// helpers. Both types implement the underlying methods but don't share a
/// public trait — this private trait bridges them.
pub trait WindowGeometry<R: tauri::Runtime> {
    fn outer_position(&self) -> tauri::Result<tauri::PhysicalPosition<i32>>;
    fn outer_size(&self) -> tauri::Result<tauri::PhysicalSize<u32>>;
    fn scale_factor(&self) -> tauri::Result<f64>;
    fn is_minimized(&self) -> tauri::Result<bool>;
    fn current_monitor(&self) -> tauri::Result<Option<tauri::Monitor>>;
    fn set_physical_position(&self, position: PhysicalPosition<i32>) -> tauri::Result<()>;
}

impl<R: tauri::Runtime> WindowGeometry<R> for tauri::WebviewWindow<R> {
    fn outer_position(&self) -> tauri::Result<tauri::PhysicalPosition<i32>> {
        tauri::WebviewWindow::outer_position(self)
    }
    fn outer_size(&self) -> tauri::Result<tauri::PhysicalSize<u32>> {
        tauri::WebviewWindow::outer_size(self)
    }
    fn scale_factor(&self) -> tauri::Result<f64> {
        tauri::WebviewWindow::scale_factor(self)
    }
    fn is_minimized(&self) -> tauri::Result<bool> {
        tauri::WebviewWindow::is_minimized(self)
    }
    fn current_monitor(&self) -> tauri::Result<Option<tauri::Monitor>> {
        tauri::WebviewWindow::current_monitor(self)
    }
    fn set_physical_position(&self, position: PhysicalPosition<i32>) -> tauri::Result<()> {
        tauri::WebviewWindow::set_position(self, position)
    }
}

impl<R: tauri::Runtime> WindowGeometry<R> for tauri::Window<R> {
    fn outer_position(&self) -> tauri::Result<tauri::PhysicalPosition<i32>> {
        tauri::Window::outer_position(self)
    }
    fn outer_size(&self) -> tauri::Result<tauri::PhysicalSize<u32>> {
        tauri::Window::outer_size(self)
    }
    fn scale_factor(&self) -> tauri::Result<f64> {
        tauri::Window::scale_factor(self)
    }
    fn is_minimized(&self) -> tauri::Result<bool> {
        tauri::Window::is_minimized(self)
    }
    fn current_monitor(&self) -> tauri::Result<Option<tauri::Monitor>> {
        tauri::Window::current_monitor(self)
    }
    fn set_physical_position(&self, position: PhysicalPosition<i32>) -> tauri::Result<()> {
        tauri::Window::set_position(self, position)
    }
}

#[cfg(windows)]
const GWL_EXSTYLE: i32 = -20;

#[cfg(windows)]
unsafe fn set_extended_style(hwnd: isize, ex_style: isize) {
    unsafe {
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex_style);
        const SWP_NOSIZE: u32 = 0x0001;
        const SWP_NOMOVE: u32 = 0x0002;
        const SWP_NOZORDER: u32 = 0x0004;
        const SWP_NOACTIVATE: u32 = 0x0010;
        const SWP_FRAMECHANGED: u32 = 0x0020;
        let flags = SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED;
        SetWindowPos(hwnd, 0, 0, 0, 0, 0, flags);
    }
}

#[cfg(windows)]
#[link(name = "user32")]
unsafe extern "system" {
    fn GetWindowLongPtrW(hwnd: isize, index: i32) -> isize;
    fn SetWindowLongPtrW(hwnd: isize, index: i32, new: isize) -> isize;
    fn SetWindowPos(
        hwnd: isize,
        hwnd_insert_after: isize,
        x: i32,
        y: i32,
        cx: i32,
        cy: i32,
        flags: u32,
    ) -> i32;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unusable_park_positions_are_rejected() {
        assert!(is_unusable_stored_logical_position(-32_000, -32_000));
        assert!(is_unusable_stored_logical_position(-16_000, -16_000));
        assert!(!is_unusable_stored_logical_position(-3840, 0));
        assert!(!is_unusable_stored_logical_position(100, 200));
    }

    #[test]
    fn snap_edge_prefers_nearest_edge_inside_threshold() {
        assert_eq!(snap_edge_for_gaps(8, 80, 28), Some(SnapEdge::Left));
        assert_eq!(snap_edge_for_gaps(80, 8, 28), Some(SnapEdge::Right));
        assert_eq!(snap_edge_for_gaps(8, 8, 28), Some(SnapEdge::Left));
        assert_eq!(snap_edge_for_gaps(29, 40, 28), None);
    }
}
