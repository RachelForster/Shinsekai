//! Corner resizing that keeps the window's proportions, so the chat stage scales as one piece.

use tauri::Window;

/// A window rectangle in physical pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct WindowRect {
    pub(crate) x: i32,
    pub(crate) y: i32,
    pub(crate) width: i32,
    pub(crate) height: i32,
}

/// The corner being dragged; the opposite corner stays where it is.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum ResizeCorner {
    NorthEast,
    NorthWest,
    SouthEast,
    SouthWest,
}

pub(crate) fn parse_resize_corner(direction: &str) -> Option<ResizeCorner> {
    match direction {
        "NorthEast" => Some(ResizeCorner::NorthEast),
        "NorthWest" => Some(ResizeCorner::NorthWest),
        "SouthEast" => Some(ResizeCorner::SouthEast),
        "SouthWest" => Some(ResizeCorner::SouthWest),
        _ => None,
    }
}

/// Size limits as the frontend sends them, in logical pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct LogicalLimits {
    pub(crate) min_width: f64,
    pub(crate) min_height: f64,
    /// Fixed chrome above the stage (the window top bar), which does not scale with the stage.
    pub(crate) chrome_height: f64,
}

/// The same limits in physical pixels at one display scale.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct PhysicalLimits {
    pub(crate) min_width: i32,
    pub(crate) min_height: i32,
    pub(crate) chrome_height: i32,
}

/// Converts logical limits to physical pixels at `dpi` (96 = 100%); an unknown DPI of 0 counts as 96.
pub(crate) fn physical_limits(logical: LogicalLimits, dpi: u32) -> PhysicalLimits {
    let scale = f64::from(if dpi == 0 { 96 } else { dpi }) / 96.0;
    let to_physical = |value: f64| (value.max(0.0) * scale).round() as i32;
    PhysicalLimits {
        min_width: to_physical(logical.min_width),
        min_height: to_physical(logical.min_height),
        chrome_height: to_physical(logical.chrome_height),
    }
}

/// The rectangle after dragging `corner` by (`dx`, `dy`): the stage below the fixed chrome keeps
/// the proportions it had in `start` (whose chrome was `start_chrome` tall), the opposite corner
/// stays fixed, and the window never gets smaller than the minimum. The axis the pointer moved
/// further along decides the size, so the corner follows the pointer whichever way it is pulled.
pub(crate) fn aspect_resize_rect(
    start: WindowRect,
    start_chrome: i32,
    corner: ResizeCorner,
    dx: i32,
    dy: i32,
    limits: PhysicalLimits,
) -> WindowRect {
    let start_width = f64::from(start.width.max(1));
    let stage_height = f64::from((start.height - start_chrome).max(1));
    let (grow_x, grow_y) = match corner {
        ResizeCorner::NorthEast => (dx, -dy),
        ResizeCorner::NorthWest => (-dx, -dy),
        ResizeCorner::SouthEast => (dx, dy),
        ResizeCorner::SouthWest => (-dx, dy),
    };
    let scale_x = (start_width + f64::from(grow_x)) / start_width;
    let scale_y = (stage_height + f64::from(grow_y)) / stage_height;
    let wanted = if (scale_x - 1.0).abs() >= (scale_y - 1.0).abs() {
        scale_x
    } else {
        scale_y
    };
    let min_stage_height = f64::from(limits.min_height - limits.chrome_height);
    let smallest = (f64::from(limits.min_width) / start_width).max(min_stage_height / stage_height);
    let scale = wanted.max(smallest).min(8.0);
    let width = (start_width * scale).round() as i32;
    let height = (stage_height * scale).round() as i32 + limits.chrome_height;
    let right = start.x + start.width;
    let bottom = start.y + start.height;
    let (x, y) = match corner {
        ResizeCorner::NorthEast => (start.x, bottom - height),
        ResizeCorner::NorthWest => (right - width, bottom - height),
        ResizeCorner::SouthEast => (start.x, start.y),
        ResizeCorner::SouthWest => (right - width, start.y),
    };
    WindowRect {
        x,
        y,
        width,
        height,
    }
}

/// The virtual key of the logical primary mouse button: the physical right button when the user
/// has swapped the buttons, because `GetAsyncKeyState` reads physical buttons.
pub(crate) fn primary_button_key(buttons_swapped: bool) -> i32 {
    const VK_LBUTTON: i32 = 0x01;
    const VK_RBUTTON: i32 = 0x02;
    if buttons_swapped {
        VK_RBUTTON
    } else {
        VK_LBUTTON
    }
}

#[cfg(target_os = "windows")]
mod platform {
    use std::{ffi::c_void, thread, time::Duration};

    use super::{
        aspect_resize_rect, physical_limits, primary_button_key, LogicalLimits, ResizeCorner,
        WindowRect,
    };

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct Point {
        x: i32,
        y: i32,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetAsyncKeyState(key: i32) -> i16;
        fn GetCursorPos(point: *mut Point) -> i32;
        fn GetDpiForWindow(hwnd: *mut c_void) -> u32;
        fn GetSystemMetrics(index: i32) -> i32;
        fn GetWindowRect(hwnd: *mut c_void, rect: *mut Rect) -> i32;
        fn IsZoomed(hwnd: *mut c_void) -> i32;
        fn SetWindowPos(
            hwnd: *mut c_void,
            insert_after: *mut c_void,
            x: i32,
            y: i32,
            width: i32,
            height: i32,
            flags: u32,
        ) -> i32;
    }

    const SM_SWAPBUTTON: i32 = 23;
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const POLL: Duration = Duration::from_millis(8);
    const MAX_POLLS: u32 = 60_000 / 8;

    fn key_down(key: i32) -> bool {
        // SAFETY: GetAsyncKeyState takes a virtual-key code and has no other preconditions.
        (unsafe { GetAsyncKeyState(key) } as u16 & 0x8000) != 0
    }

    fn cursor() -> Option<Point> {
        let mut point = Point::default();
        // SAFETY: `point` is a valid, writable POINT for the duration of the call.
        (unsafe { GetCursorPos(&mut point) } != 0).then_some(point)
    }

    fn window_dpi(hwnd: *mut c_void) -> u32 {
        // SAFETY: an invalid handle returns 0, which `physical_limits` treats as 96 DPI.
        unsafe { GetDpiForWindow(hwnd) }
    }

    /// Follows the pointer until the primary button is released, moving one corner of the window.
    pub(super) fn start(hwnd: isize, corner: ResizeCorner, logical: LogicalLimits) {
        thread::spawn(move || {
            let hwnd = hwnd as *mut c_void;
            let mut rect = Rect::default();
            // SAFETY: `hwnd` is the chat window's handle and `rect` is a valid, writable RECT.
            // A handle that has since been destroyed makes these calls fail, which ends the drag.
            let ready = unsafe { IsZoomed(hwnd) == 0 && GetWindowRect(hwnd, &mut rect) != 0 };
            let Some(origin) = cursor().filter(|_| ready) else {
                return;
            };
            let start = WindowRect {
                x: rect.left,
                y: rect.top,
                width: rect.right - rect.left,
                height: rect.bottom - rect.top,
            };
            let start_chrome = physical_limits(logical, window_dpi(hwnd)).chrome_height;
            // SAFETY: GetSystemMetrics only reads a system setting.
            let primary = primary_button_key(unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0);
            let mut last = start;
            for _ in 0..MAX_POLLS {
                if !key_down(primary) {
                    break;
                }
                let Some(now) = cursor() else {
                    break;
                };
                // Re-read every poll: the drag may carry the window onto a display with another scale.
                let limits = physical_limits(logical, window_dpi(hwnd));
                let next = aspect_resize_rect(
                    start,
                    start_chrome,
                    corner,
                    now.x - origin.x,
                    now.y - origin.y,
                    limits,
                );
                if next != last {
                    // SAFETY: plain move-and-size of a window handle; failure is reported as 0.
                    let moved = unsafe {
                        SetWindowPos(
                            hwnd,
                            std::ptr::null_mut(),
                            next.x,
                            next.y,
                            next.width,
                            next.height,
                            SWP_NOZORDER | SWP_NOACTIVATE,
                        )
                    };
                    if moved == 0 {
                        break;
                    }
                    last = next;
                }
                thread::sleep(POLL);
            }
        });
    }
}

/// Starts a corner drag that keeps the window's proportions. Where that is not implemented the
/// system's own corner resize is used.
#[tauri::command]
pub(crate) fn desktop_window_start_aspect_resize(
    window: Window,
    direction: String,
    min_width: f64,
    min_height: f64,
    chrome_height: Option<f64>,
) -> Result<(), String> {
    let corner = parse_resize_corner(direction.trim())
        .ok_or_else(|| format!("not a corner: {direction}"))?;
    #[cfg(target_os = "windows")]
    {
        let hwnd = window.hwnd().map_err(|error| error.to_string())?;
        let limits = LogicalLimits {
            min_width,
            min_height,
            chrome_height: chrome_height.unwrap_or(0.0),
        };
        platform::start(hwnd.0 as isize, corner, limits);
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (min_width, min_height, chrome_height);
        let native = match corner {
            ResizeCorner::NorthEast => tauri_runtime::ResizeDirection::NorthEast,
            ResizeCorner::NorthWest => tauri_runtime::ResizeDirection::NorthWest,
            ResizeCorner::SouthEast => tauri_runtime::ResizeDirection::SouthEast,
            ResizeCorner::SouthWest => tauri_runtime::ResizeDirection::SouthWest,
        };
        window
            .start_resize_dragging(native)
            .map_err(|error| error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const START: WindowRect = WindowRect {
        x: 100,
        y: 100,
        width: 1280,
        height: 820,
    };

    const NO_CHROME: PhysicalLimits = PhysicalLimits {
        min_width: 960,
        min_height: 620,
        chrome_height: 0,
    };

    const TOP_BAR: PhysicalLimits = PhysicalLimits {
        chrome_height: 38,
        ..NO_CHROME
    };

    fn resize(corner: ResizeCorner, dx: i32, dy: i32) -> WindowRect {
        aspect_resize_rect(START, 0, corner, dx, dy, NO_CHROME)
    }

    #[test]
    fn keeps_proportions_and_the_opposite_corner() {
        let grown = resize(ResizeCorner::SouthEast, 640, 10);
        assert_eq!((grown.x, grown.y), (100, 100));
        assert_eq!((grown.width, grown.height), (1920, 1230));

        let from_top_left = resize(ResizeCorner::NorthWest, -640, 0);
        assert_eq!((from_top_left.width, from_top_left.height), (1920, 1230));
        assert_eq!(from_top_left.x + from_top_left.width, START.x + START.width);
        assert_eq!(from_top_left.y + from_top_left.height, START.y + START.height);
    }

    #[test]
    fn follows_the_axis_pulled_further_and_stops_at_the_minimum() {
        let by_height = resize(ResizeCorner::SouthWest, 0, 410);
        assert_eq!((by_height.width, by_height.height), (1920, 1230));
        assert_eq!(by_height.x + by_height.width, START.x + START.width);

        let smallest = resize(ResizeCorner::SouthEast, -2000, -2000);
        assert_eq!((smallest.width, smallest.height), (968, 620));
    }

    #[test]
    fn keeps_the_stage_proportions_below_a_fixed_top_bar() {
        // 1280x820 with a 38px top bar is a 1280x782 stage; it scales, the bar does not.
        let grown = aspect_resize_rect(START, 38, ResizeCorner::SouthEast, 640, 0, TOP_BAR);
        assert_eq!((grown.width, grown.height), (1920, 1173 + 38));

        let by_height = aspect_resize_rect(START, 38, ResizeCorner::NorthEast, 0, -391, TOP_BAR);
        assert_eq!((by_height.width, by_height.height), (1920, 1173 + 38));
        assert_eq!(by_height.y + by_height.height, START.y + START.height);

        let smallest = aspect_resize_rect(START, 38, ResizeCorner::SouthEast, -2000, 0, TOP_BAR);
        assert_eq!((smallest.width, smallest.height), (960, 587 + 38));
    }

    #[test]
    fn the_top_bar_keeps_its_size_when_the_display_scale_changes_mid_drag() {
        // Started at 100%; now on a 200% display the bar is 76px tall while the stage still scales.
        let at_double = physical_limits(
            LogicalLimits {
                min_width: 960.0,
                min_height: 620.0,
                chrome_height: 38.0,
            },
            192,
        );
        let grown = aspect_resize_rect(START, 38, ResizeCorner::SouthEast, 1280, 0, at_double);
        assert_eq!((grown.width, grown.height), (2560, 1564 + 76));
    }

    #[test]
    fn limits_follow_the_window_dpi() {
        let logical = LogicalLimits {
            min_width: 960.0,
            min_height: 620.0,
            chrome_height: 38.0,
        };
        assert_eq!(
            physical_limits(logical, 96),
            PhysicalLimits {
                min_width: 960,
                min_height: 620,
                chrome_height: 38,
            }
        );
        assert_eq!(
            physical_limits(logical, 144),
            PhysicalLimits {
                min_width: 1440,
                min_height: 930,
                chrome_height: 57,
            }
        );
        assert_eq!(physical_limits(logical, 0), physical_limits(logical, 96));

        // Dragged from a 200% display onto a 100% one: the floor drops back to the logical minimum.
        let bare = LogicalLimits {
            chrome_height: 0.0,
            ..logical
        };
        let shrunk = |dpi| {
            let limits = physical_limits(bare, dpi);
            aspect_resize_rect(START, 0, ResizeCorner::SouthEast, -2000, 0, limits)
        };
        assert_eq!(shrunk(192).width, 1936);
        assert_eq!(shrunk(96).width, 968);
    }

    #[test]
    fn swapped_mouse_buttons_track_the_right_button() {
        assert_eq!(primary_button_key(false), 0x01);
        assert_eq!(primary_button_key(true), 0x02);
    }

    #[test]
    fn only_corners_are_accepted() {
        assert_eq!(parse_resize_corner("NorthWest"), Some(ResizeCorner::NorthWest));
        assert_eq!(parse_resize_corner("North"), None);
    }
}
