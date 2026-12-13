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

/// The rectangle after dragging `corner` by (`dx`, `dy`): same proportions as `start`, opposite
/// corner fixed, never smaller than the minimum. The axis the pointer moved further along decides
/// the size, so the corner follows the pointer whichever way it is pulled.
pub(crate) fn aspect_resize_rect(
    start: WindowRect,
    corner: ResizeCorner,
    dx: i32,
    dy: i32,
    min_width: i32,
    min_height: i32,
) -> WindowRect {
    let start_width = f64::from(start.width.max(1));
    let start_height = f64::from(start.height.max(1));
    let (grow_x, grow_y) = match corner {
        ResizeCorner::NorthEast => (dx, -dy),
        ResizeCorner::NorthWest => (-dx, -dy),
        ResizeCorner::SouthEast => (dx, dy),
        ResizeCorner::SouthWest => (-dx, dy),
    };
    let scale_x = (start_width + f64::from(grow_x)) / start_width;
    let scale_y = (start_height + f64::from(grow_y)) / start_height;
    let wanted = if (scale_x - 1.0).abs() >= (scale_y - 1.0).abs() {
        scale_x
    } else {
        scale_y
    };
    let smallest = (f64::from(min_width) / start_width).max(f64::from(min_height) / start_height);
    let scale = wanted.max(smallest).min(8.0);
    let width = (start_width * scale).round() as i32;
    let height = (start_height * scale).round() as i32;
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

#[cfg(target_os = "windows")]
mod platform {
    use std::{ffi::c_void, thread, time::Duration};

    use super::{aspect_resize_rect, ResizeCorner, WindowRect};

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

    const VK_LBUTTON: i32 = 0x01;
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const POLL: Duration = Duration::from_millis(8);
    const MAX_POLLS: u32 = 60_000 / 8;

    fn left_button_down() -> bool {
        // SAFETY: GetAsyncKeyState takes a virtual-key code and has no other preconditions.
        (unsafe { GetAsyncKeyState(VK_LBUTTON) } as u16 & 0x8000) != 0
    }

    fn cursor() -> Option<Point> {
        let mut point = Point::default();
        // SAFETY: `point` is a valid, writable POINT for the duration of the call.
        (unsafe { GetCursorPos(&mut point) } != 0).then_some(point)
    }

    /// Follows the pointer until the left button is released, moving one corner of the window.
    pub(super) fn start(hwnd: isize, corner: ResizeCorner, min_logical: (f64, f64)) {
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
            // SAFETY: see above; an invalid handle returns 0 and the default DPI is used.
            let dpi = match unsafe { GetDpiForWindow(hwnd) } {
                0 => 96,
                value => value,
            };
            let to_physical = f64::from(dpi) / 96.0;
            let min_width = (min_logical.0 * to_physical).round() as i32;
            let min_height = (min_logical.1 * to_physical).round() as i32;
            let mut last = start;
            for _ in 0..MAX_POLLS {
                if !left_button_down() {
                    break;
                }
                let Some(now) = cursor() else {
                    break;
                };
                let next = aspect_resize_rect(
                    start,
                    corner,
                    now.x - origin.x,
                    now.y - origin.y,
                    min_width,
                    min_height,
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
) -> Result<(), String> {
    let corner = parse_resize_corner(direction.trim())
        .ok_or_else(|| format!("not a corner: {direction}"))?;
    #[cfg(target_os = "windows")]
    {
        let hwnd = window.hwnd().map_err(|error| error.to_string())?;
        platform::start(hwnd.0 as isize, corner, (min_width, min_height));
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (min_width, min_height);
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

    #[test]
    fn keeps_proportions_and_the_opposite_corner() {
        let grown = aspect_resize_rect(START, ResizeCorner::SouthEast, 640, 10, 960, 620);
        assert_eq!((grown.x, grown.y), (100, 100));
        assert_eq!((grown.width, grown.height), (1920, 1230));

        let from_top_left = aspect_resize_rect(START, ResizeCorner::NorthWest, -640, 0, 960, 620);
        assert_eq!((from_top_left.width, from_top_left.height), (1920, 1230));
        assert_eq!(from_top_left.x + from_top_left.width, START.x + START.width);
        assert_eq!(from_top_left.y + from_top_left.height, START.y + START.height);
    }

    #[test]
    fn follows_the_axis_pulled_further_and_stops_at_the_minimum() {
        let by_height = aspect_resize_rect(START, ResizeCorner::SouthWest, 0, 410, 960, 620);
        assert_eq!((by_height.width, by_height.height), (1920, 1230));
        assert_eq!(by_height.x + by_height.width, START.x + START.width);

        let smallest = aspect_resize_rect(START, ResizeCorner::SouthEast, -2000, -2000, 960, 620);
        assert_eq!((smallest.width, smallest.height), (968, 620));
    }

    #[test]
    fn only_corners_are_accepted() {
        assert_eq!(parse_resize_corner("NorthWest"), Some(ResizeCorner::NorthWest));
        assert_eq!(parse_resize_corner("North"), None);
    }
}
