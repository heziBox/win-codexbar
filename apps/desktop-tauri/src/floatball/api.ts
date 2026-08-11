/**
 * Tauri command wrappers for the float-ball window.
 *
 * Kept inside the module so the rest of the desktop shell doesn't see
 * these — the Settings UI uses the regular `update_settings` bridge to
 * mutate the ball-enabled field, while these commands drive the native
 * window directly: show/hide for tray/back paths plus `resizeFloatBall`,
 * which lets the ball webview hand a size change to the native layer so
 * the resize and the Win32 interaction state are applied together.
 */

import { invoke } from "@tauri-apps/api/core";

export function showFloatBall(): Promise<void> {
  return invoke<void>("show_float_ball");
}

export function hideFloatBall(): Promise<void> {
  return invoke<void>("hide_float_ball");
}

export function resizeFloatBall(
  width: number,
  height: number,
  restorePosition: { x: number; y: number } | null = null,
): Promise<void> {
  return invoke<void>("resize_float_ball", {
    width,
    height,
    restoreX: restorePosition?.x ?? null,
    restoreY: restorePosition?.y ?? null,
  });
}

export type DockedEdge = "left" | "right";

export function dockFloatBall(
  edge: DockedEdge,
  dockedWidth: number,
  dockedHeight: number,
): Promise<void> {
  return invoke<void>("dock_float_ball", { edge, dockedWidth, dockedHeight });
}

/** Window label used by the floatball webview. */
export const FLOATBALL_WINDOW_LABEL = "floatball";

/** Tauri event emitted when float-ball settings change. */
export const FLOAT_BALL_CONFIG_CHANGED_EVENT = "float-ball-config-changed";
export const FLOAT_BALL_EDGE_TOUCHED_EVENT = "float-ball-edge-touched";
