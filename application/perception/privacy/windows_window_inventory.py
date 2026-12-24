"""Windows top-level window inventory (`EnumWindows` + DWM frame bounds) in physical pixels."""

from __future__ import annotations

from contextlib import contextmanager
import ntpath
import sys
import threading
import time
from collections.abc import Iterator

from application.perception.privacy.window_inventory import Rect, WindowInfo

if sys.platform == "win32":
    import ctypes
    import ctypes.wintypes as wt

    from application.perception.privacy.windows_cursor_probe import discover_self_pids

    _GA_ROOT = 2
    _GWL_EXSTYLE = -20
    _WS_EX_TRANSPARENT = 0x00000020
    _DWMWA_EXTENDED_FRAME_BOUNDS = 9
    _DWMWA_CLOAKED = 14
    _PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    _PER_MONITOR_AWARE_V2 = ctypes.c_void_p(-4)
    _EXE_CACHE_SEC = 30.0

    _EnumWindowsProc = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
    _MonitorEnumProc = ctypes.WINFUNCTYPE(
        wt.BOOL, wt.HMONITOR, wt.HDC, ctypes.POINTER(wt.RECT), wt.LPARAM
    )

    class WindowsWindowInventory:
        """Lists visible, uncloaked top-level windows from the top of the z-order down."""

        def __init__(self) -> None:
            self._user32 = ctypes.windll.user32
            self._kernel32 = ctypes.windll.kernel32
            self._dwmapi = ctypes.windll.dwmapi
            self._self_pids = discover_self_pids()
            self._exe_cache: dict[int, tuple[float, str]] = {}
            self._lock = threading.Lock()
            self._user32.GetAncestor.argtypes = [wt.HWND, wt.UINT]
            self._user32.GetAncestor.restype = wt.HWND
            self._user32.WindowFromPoint.argtypes = [wt.POINT]
            self._user32.WindowFromPoint.restype = wt.HWND
            self._user32.GetForegroundWindow.restype = wt.HWND
            self._user32.GetWindowLongW.argtypes = [wt.HWND, ctypes.c_int]
            self._user32.GetWindowLongW.restype = wt.LONG

        def available(self) -> bool:
            return True

        @contextmanager
        def _physical_pixels(self) -> Iterator[None]:
            previous = None
            try:
                setter = self._user32.SetThreadDpiAwarenessContext
                setter.argtypes = [ctypes.c_void_p]
                setter.restype = ctypes.c_void_p
                previous = setter(_PER_MONITOR_AWARE_V2)
            except Exception:
                setter = None
            try:
                yield
            finally:
                if setter is not None and previous:
                    setter(ctypes.c_void_p(previous))

        def _exe_name(self, pid: int) -> str:
            now = time.monotonic()
            cached = self._exe_cache.get(pid)
            if cached is not None and now - cached[0] < _EXE_CACHE_SEC:
                return cached[1]
            name = ""
            handle = self._kernel32.OpenProcess(_PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
            if handle:
                try:
                    size = wt.DWORD(1024)
                    buffer = ctypes.create_unicode_buffer(size.value)
                    if self._kernel32.QueryFullProcessImageNameW(handle, 0, buffer, ctypes.byref(size)):
                        name = ntpath.basename(buffer.value)
                finally:
                    self._kernel32.CloseHandle(handle)
            self._exe_cache[pid] = (now, name)
            return name

        def _rect(self, hwnd: int) -> Rect | None:
            rect = wt.RECT()
            hr = self._dwmapi.DwmGetWindowAttribute(
                wt.HWND(hwnd), _DWMWA_EXTENDED_FRAME_BOUNDS, ctypes.byref(rect), ctypes.sizeof(rect)
            )
            if hr != 0 and not self._user32.GetWindowRect(wt.HWND(hwnd), ctypes.byref(rect)):
                return None
            if rect.right <= rect.left or rect.bottom <= rect.top:
                return None
            return (int(rect.left), int(rect.top), int(rect.right), int(rect.bottom))

        def _cloaked(self, hwnd: int) -> bool:
            cloaked = wt.DWORD(0)
            hr = self._dwmapi.DwmGetWindowAttribute(
                wt.HWND(hwnd), _DWMWA_CLOAKED, ctypes.byref(cloaked), ctypes.sizeof(cloaked)
            )
            return hr == 0 and cloaked.value != 0

        def _describe(self, hwnd: int) -> WindowInfo | None:
            if not self._user32.IsWindowVisible(wt.HWND(hwnd)) or self._cloaked(hwnd):
                return None
            rect = self._rect(hwnd)
            if rect is None:
                return None
            pid = wt.DWORD(0)
            self._user32.GetWindowThreadProcessId(wt.HWND(hwnd), ctypes.byref(pid))
            title = ctypes.create_unicode_buffer(256)
            self._user32.GetWindowTextW(wt.HWND(hwnd), title, 256)
            ex_style = int(self._user32.GetWindowLongW(wt.HWND(hwnd), _GWL_EXSTYLE))
            return WindowInfo(
                handle=int(hwnd),
                exe_name=self._exe_name(int(pid.value)),
                title=title.value,
                rect=rect,
                minimized=bool(self._user32.IsIconic(wt.HWND(hwnd))),
                click_through=bool(ex_style & _WS_EX_TRANSPARENT),
                is_self=int(pid.value) in self._self_pids,
            )

        def windows(self) -> tuple[WindowInfo, ...]:
            handles: list[int] = []

            def collect(hwnd: int, _lparam: int) -> bool:
                handles.append(int(hwnd or 0))
                return True

            with self._lock, self._physical_pixels():
                self._user32.EnumWindows(_EnumWindowsProc(collect), 0)
                described = (self._describe(hwnd) for hwnd in handles if hwnd)
                return tuple(info for info in described if info is not None)

        def foreground_handle(self) -> int:
            hwnd = self._user32.GetForegroundWindow()
            if not hwnd:
                return 0
            return int(self._user32.GetAncestor(hwnd, _GA_ROOT) or hwnd)

        def root_handle_at(self, x: int, y: int) -> int:
            with self._physical_pixels():
                hwnd = self._user32.WindowFromPoint(wt.POINT(int(x), int(y)))
            if not hwnd:
                return 0
            return int(self._user32.GetAncestor(hwnd, _GA_ROOT) or hwnd)

        def monitors(self) -> tuple[Rect, ...]:
            found: list[Rect] = []

            def collect(_monitor: int, _hdc: int, rect_ptr, _lparam: int) -> bool:
                rect = rect_ptr.contents
                found.append((int(rect.left), int(rect.top), int(rect.right), int(rect.bottom)))
                return True

            with self._physical_pixels():
                self._user32.EnumDisplayMonitors(None, None, _MonitorEnumProc(collect), 0)
            return tuple(found)


__all__ = ["WindowsWindowInventory"] if sys.platform == "win32" else []
