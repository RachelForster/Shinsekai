use serde::Serialize;
use tauri::{PhysicalPosition, PhysicalSize, State, WebviewWindow};

use crate::state::DesktopState;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DesktopMonitorBounds {
    pub(crate) x: i32,
    pub(crate) y: i32,
    pub(crate) width: u32,
    pub(crate) height: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct SavedScreenshotOverlayWindow {
    pub(crate) label: String,
    pub(crate) position: Option<PhysicalPosition<i32>>,
    pub(crate) size: Option<PhysicalSize<u32>>,
    pub(crate) maximized: bool,
    pub(crate) fullscreen: bool,
    pub(crate) always_on_top: bool,
    pub(crate) decorated: bool,
    pub(crate) resizable: bool,
}

#[derive(Default)]
pub(crate) struct ScreenshotOverlayState {
    pub(crate) active: Option<SavedScreenshotOverlayWindow>,
}

impl ScreenshotOverlayState {
    pub(crate) fn store_if_absent(&mut self, saved: SavedScreenshotOverlayWindow) {
        let should_replace = match &self.active {
            Some(existing) => existing.label != saved.label,
            None => true,
        };
        if should_replace {
            self.active = Some(saved);
        }
    }

    pub(crate) fn take_for_label(&mut self, label: &str) -> Option<SavedScreenshotOverlayWindow> {
        let matches = self
            .active
            .as_ref()
            .is_some_and(|saved| saved.label == label);
        if matches {
            self.active.take()
        } else {
            None
        }
    }

    pub(crate) fn clear_for_label(&mut self, label: &str) {
        let _ = self.take_for_label(label);
    }
}

pub(crate) fn min_inner_size_for_label(label: &str) -> Option<tauri::LogicalSize<f64>> {
    match label {
        "chat" => Some(tauri::LogicalSize::new(960.0, 620.0)),
        "main" => Some(tauri::LogicalSize::new(860.0, 620.0)),
        _ => None,
    }
}

pub(crate) fn resolve_monitor_bounds(window: &WebviewWindow) -> Option<DesktopMonitorBounds> {
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten())?;
    let position = monitor.position();
    let size = monitor.size();
    if size.width == 0 || size.height == 0 {
        return None;
    }
    Some(DesktopMonitorBounds {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
    })
}

#[tauri::command]
pub(crate) fn desktop_window_current_monitor_bounds(
    window: WebviewWindow,
) -> Result<Option<DesktopMonitorBounds>, String> {
    Ok(resolve_monitor_bounds(&window))
}

#[tauri::command]
pub(crate) fn desktop_window_set_screenshot_overlay(
    window: WebviewWindow,
    state: State<'_, DesktopState>,
    active: bool,
) -> Result<Option<DesktopMonitorBounds>, String> {
    let label = window.label().to_string();
    if active {
        let Some(bounds) = resolve_monitor_bounds(&window) else {
            return Ok(None);
        };
        let saved = SavedScreenshotOverlayWindow {
            label: label.clone(),
            position: window.outer_position().ok(),
            size: window.inner_size().ok(),
            maximized: window.is_maximized().unwrap_or(false),
            fullscreen: window.is_fullscreen().unwrap_or(false),
            always_on_top: window.is_always_on_top().unwrap_or(label == "chat"),
            decorated: window.is_decorated().unwrap_or(false),
            resizable: window.is_resizable().unwrap_or(true),
        };
        {
            let mut overlay = state
                .screenshot_overlay
                .lock()
                .map_err(|error| error.to_string())?;
            overlay.store_if_absent(saved);
        }

        if window.is_fullscreen().unwrap_or(false) {
            let _ = window.set_fullscreen(false);
        }
        if window.is_maximized().unwrap_or(false) {
            let _ = window.unmaximize();
        }
        let _ = window.set_ignore_cursor_events(false);
        let _ = window.set_always_on_top(true);
        let _ = window.set_decorations(false);
        let _ = window.set_resizable(true);
        let _ = window.set_min_size(None::<tauri::LogicalSize<f64>>);
        let _ = window.set_position(PhysicalPosition::new(bounds.x, bounds.y));
        let _ = window.set_size(PhysicalSize::new(bounds.width, bounds.height));
        let _ = window.set_resizable(false);
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        return Ok(Some(bounds));
    }

    let restored = {
        let mut overlay = state
            .screenshot_overlay
            .lock()
            .map_err(|error| error.to_string())?;
        overlay.take_for_label(&label)
    };
    if let Some(saved) = restored {
        let _ = window.set_resizable(true);
        let _ = window.set_decorations(saved.decorated);
        let _ = window.set_always_on_top(saved.always_on_top);
        let _ = window.set_min_size(min_inner_size_for_label(&label));
        if !saved.fullscreen && !saved.maximized {
            if let Some(size) = saved.size {
                let _ = window.set_size(size);
            }
            if let Some(position) = saved.position {
                let _ = window.set_position(position);
            }
        }
        if saved.maximized {
            let _ = window.maximize();
        }
        if saved.fullscreen {
            let _ = window.set_fullscreen(true);
        }
        let _ = window.set_resizable(saved.resizable);
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_saved(label: &str) -> SavedScreenshotOverlayWindow {
        SavedScreenshotOverlayWindow {
            label: label.to_string(),
            position: Some(PhysicalPosition::new(100, 80)),
            size: Some(PhysicalSize::new(1280, 820)),
            maximized: false,
            fullscreen: false,
            always_on_top: label == "chat",
            decorated: false,
            resizable: true,
        }
    }

    #[test]
    fn min_inner_size_matches_window_role() {
        assert_eq!(
            min_inner_size_for_label("chat"),
            Some(tauri::LogicalSize::new(960.0, 620.0))
        );
        assert_eq!(
            min_inner_size_for_label("main"),
            Some(tauri::LogicalSize::new(860.0, 620.0))
        );
        assert_eq!(min_inner_size_for_label("reminders"), None);
    }

    #[test]
    fn overlay_state_preserves_initial_bounds_until_restored_or_cleared() {
        let mut state = ScreenshotOverlayState::default();
        let initial = sample_saved("chat");
        let mut second = sample_saved("chat");
        second.size = Some(PhysicalSize::new(1920, 1080));

        state.store_if_absent(initial.clone());
        state.store_if_absent(second);

        assert!(state.take_for_label("main").is_none());
        assert_eq!(state.take_for_label("chat"), Some(initial.clone()));
        assert!(state.take_for_label("chat").is_none());

        state.store_if_absent(initial);
        state.clear_for_label("chat");
        assert!(state.active.is_none());
    }
}
