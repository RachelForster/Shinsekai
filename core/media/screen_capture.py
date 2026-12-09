from __future__ import annotations

import ctypes
import io
import sys
from dataclasses import dataclass

from sdk.exception import AppError


@dataclass(frozen=True, slots=True)
class ScreenCaptureBounds:
    x: int
    y: int
    width: int
    height: int


@dataclass(frozen=True, slots=True)
class CapturedScreen:
    png_bytes: bytes
    width: int
    height: int


_DPI_AWARENESS_PER_MONITOR_AWARE_V2 = -4
_MONITOR_DEFAULTTOPRIMARY = 1
_MONITOR_DEFAULTTONEAREST = 2


def _enable_windows_dpi_awareness() -> None:
    if sys.platform != "win32":
        return
    try:
        user32 = ctypes.windll.user32
        set_dpi_ctx = getattr(user32, "SetProcessDpiAwarenessContext", None)
        if set_dpi_ctx is not None:
            if set_dpi_ctx(ctypes.c_void_p(_DPI_AWARENESS_PER_MONITOR_AWARE_V2)):
                return
        set_dpi_aware = getattr(user32, "SetProcessDPIAware", None)
        if set_dpi_aware is not None:
            set_dpi_aware()
    except Exception:
        return


def _resolve_windows_monitor_bbox(point: tuple[int, int] | None) -> tuple[int, int, int, int] | None:
    if sys.platform != "win32":
        return None
    try:
        class _Point(ctypes.Structure):
            _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]

        class _Rect(ctypes.Structure):
            _fields_ = [
                ("left", ctypes.c_long),
                ("top", ctypes.c_long),
                ("right", ctypes.c_long),
                ("bottom", ctypes.c_long),
            ]

        class _MonitorInfo(ctypes.Structure):
            _fields_ = [
                ("cbSize", ctypes.c_ulong),
                ("rcMonitor", _Rect),
                ("rcWork", _Rect),
                ("dwFlags", ctypes.c_ulong),
            ]

        user32 = ctypes.windll.user32
        pt = _Point()
        if point is not None:
            pt.x = int(point[0])
            pt.y = int(point[1])
            flags = _MONITOR_DEFAULTTONEAREST
        elif user32.GetCursorPos(ctypes.byref(pt)):
            flags = _MONITOR_DEFAULTTONEAREST
        else:
            pt.x = 0
            pt.y = 0
            flags = _MONITOR_DEFAULTTOPRIMARY

        hmon = user32.MonitorFromPoint(pt, flags)
        if not hmon:
            return None
        info = _MonitorInfo()
        info.cbSize = ctypes.sizeof(_MonitorInfo)
        if not user32.GetMonitorInfoW(hmon, ctypes.byref(info)):
            return None
        left = int(info.rcMonitor.left)
        top = int(info.rcMonitor.top)
        right = int(info.rcMonitor.right)
        bottom = int(info.rcMonitor.bottom)
        if right <= left or bottom <= top:
            return None
        return (left, top, right, bottom)
    except Exception:
        return None


def capture_screen(
    *,
    bbox: ScreenCaptureBounds | None = None,
    point: tuple[int, int] | None = None,
    all_screens: bool = False,
    max_side: int = 4096,
) -> CapturedScreen:
    """Capture a desktop display screenshot and return PNG bytes plus image size."""
    try:
        from PIL import Image, ImageGrab

        if sys.platform == "win32":
            _enable_windows_dpi_awareness()
            if bbox is not None and bbox.width > 0 and bbox.height > 0:
                img = ImageGrab.grab(
                    bbox=(bbox.x, bbox.y, bbox.x + bbox.width, bbox.y + bbox.height),
                    all_screens=True,
                )
            elif all_screens:
                img = ImageGrab.grab(all_screens=True)
            else:
                mon_bbox = _resolve_windows_monitor_bbox(point)
                if mon_bbox is not None:
                    img = ImageGrab.grab(bbox=mon_bbox, all_screens=True)
                else:
                    img = ImageGrab.grab()
        else:
            if bbox is not None and bbox.width > 0 and bbox.height > 0:
                try:
                    img = ImageGrab.grab(
                        bbox=(bbox.x, bbox.y, bbox.x + bbox.width, bbox.y + bbox.height),
                    )
                except (TypeError, OSError):
                    img = ImageGrab.grab()
            else:
                img = ImageGrab.grab()

        if img.mode != "RGB":
            img = img.convert("RGB")
        if img.width <= 0 or img.height <= 0:
            raise OSError("Captured screen image has empty dimensions")

        if max_side > 0 and max(img.width, img.height) > max_side:
            scale = max_side / max(img.width, img.height)
            new_width = max(1, int(round(img.width * scale)))
            new_height = max(1, int(round(img.height * scale)))
            img = img.resize((new_width, new_height), Image.Resampling.LANCZOS)

        buf = io.BytesIO()
        img.save(buf, format="PNG", compress_level=1)
        return CapturedScreen(
            png_bytes=buf.getvalue(),
            width=int(img.width),
            height=int(img.height),
        )
    except AppError:
        raise
    except (ImportError, OSError, NotImplementedError, RuntimeError, ValueError) as exc:
        raise AppError(
            "screen_capture_unavailable",
            fallback_message="Direct screen capture is unavailable on this host.",
            http_status=501,
        ) from exc
