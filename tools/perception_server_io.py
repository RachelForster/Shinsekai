"""Process-safe stdin EOF watchdog and HTTP server defaults for perception."""

from __future__ import annotations

from collections.abc import Callable
import ctypes
from http.server import ThreadingHTTPServer
import io
import os
import select
import sys
import threading
import time
from typing import Any

PERCEPTION_REQUEST_QUEUE_SIZE = 64

_WIN_FILE_TYPE_UNKNOWN = 0x0000
_WIN_FILE_TYPE_DISK = 0x0001
_WIN_FILE_TYPE_PIPE = 0x0003
_WIN_EOF_ERRORS = frozenset({6, 109, 232, 233})


class PerceptionThreadingHTTPServer(ThreadingHTTPServer):
    """ThreadingHTTPServer configured with higher backlog and daemon worker threads."""

    request_queue_size = PERCEPTION_REQUEST_QUEUE_SIZE
    daemon_threads = True


def _load_win32_kernel32() -> Any:
    """Create a private kernel32 handle without mutating global ctypes.windll."""
    from ctypes import wintypes

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.GetFileType.argtypes = [wintypes.HANDLE]
    kernel32.GetFileType.restype = wintypes.DWORD
    kernel32.PeekNamedPipe.argtypes = [
        wintypes.HANDLE,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.POINTER(wintypes.DWORD),
        ctypes.POINTER(wintypes.DWORD),
        ctypes.POINTER(wintypes.DWORD),
    ]
    kernel32.PeekNamedPipe.restype = wintypes.BOOL
    return kernel32


def _wait_sleep(stop_event: threading.Event | None, interval: float) -> bool:
    if stop_event is not None:
        return stop_event.wait(interval)
    time.sleep(interval)
    return False


def _wait_for_windows_stdin_eof(
    *,
    fd: int,
    stop_event: threading.Event | None = None,
    poll_interval_sec: float = 0.25,
    kernel32: Any | None = None,
    get_osfhandle: Callable[[int], int] | None = None,
    read_fn: Callable[[int, int], bytes] = os.read,
    get_last_error: Callable[[], int] | None = None,
) -> bool:
    """Poll Windows stdin handle via PeekNamedPipe to avoid synchronous hStdin deadlocks.

    Blocking ReadFile/os.read on stdin acquires the kernel FILE_OBJECT lock, which
    deadlocks concurrent DLL initialization (e.g. numpy / OpenBLAS via RapidOCR).
    """
    if get_osfhandle is None:
        import msvcrt

        get_osfhandle = msvcrt.get_osfhandle
    try:
        handle = get_osfhandle(fd)
    except (OSError, ValueError):
        return True

    k32 = kernel32 or _load_win32_kernel32()
    last_err = get_last_error or getattr(ctypes, "get_last_error", lambda: 0)
    dword_type = ctypes.c_ulong if os.name == "nt" else ctypes.c_uint32

    file_type = k32.GetFileType(handle)
    if file_type == _WIN_FILE_TYPE_PIPE:
        while not (stop_event and stop_event.is_set()):
            avail = dword_type(0)
            ok = k32.PeekNamedPipe(handle, None, 0, None, ctypes.pointer(avail), None)
            if not ok:
                err = int(last_err())
                if err in _WIN_EOF_ERRORS or err != 0:
                    return True
                return True
            if avail.value > 0:
                try:
                    chunk = read_fn(fd, min(int(avail.value), 4096))
                except OSError:
                    return True
                if not chunk:
                    return True
            if _wait_sleep(stop_event, poll_interval_sec):
                return False
        return False

    if file_type == _WIN_FILE_TYPE_DISK:
        while not (stop_event and stop_event.is_set()):
            try:
                chunk = read_fn(fd, 4096)
            except OSError:
                return True
            if not chunk:
                return True
        return False

    if file_type == _WIN_FILE_TYPE_UNKNOWN and int(last_err()) != 0:
        return True

    if stop_event is not None:
        stop_event.wait()
    return False


def _wait_for_posix_stdin_eof(
    *,
    fd: int,
    stop_event: threading.Event | None = None,
    poll_interval_sec: float = 0.25,
    select_fn: Any | None = None,
    read_fn: Callable[[int, int], bytes] = os.read,
) -> bool:
    """Wait for EOF on POSIX stdin without holding an uninterruptible blocking read."""
    selector = select_fn or select.select
    while not (stop_event and stop_event.is_set()):
        try:
            ready, _, _ = selector([fd], [], [], poll_interval_sec)
        except (OSError, ValueError):
            return True
        if ready:
            try:
                chunk = read_fn(fd, 4096)
            except OSError:
                return True
            if not chunk:
                return True
    return False


def wait_for_stdin_eof(
    *,
    stdin_stream: Any = None,
    stop_event: threading.Event | None = None,
    poll_interval_sec: float = 0.25,
) -> bool:
    """Return True if stdin reaches EOF/broken pipe, or False if stopped early."""
    stream = sys.stdin if stdin_stream is None else stdin_stream
    if stream is None or getattr(stream, "closed", False):
        return True
    try:
        fd = stream.fileno()
    except (AttributeError, OSError, ValueError, io.UnsupportedOperation):
        return True

    if os.name == "nt":
        return _wait_for_windows_stdin_eof(
            fd=fd,
            stop_event=stop_event,
            poll_interval_sec=poll_interval_sec,
        )
    return _wait_for_posix_stdin_eof(
        fd=fd,
        stop_event=stop_event,
        poll_interval_sec=poll_interval_sec,
    )


def start_stdin_eof_watchdog(
    on_eof: Callable[[], None],
    *,
    stdin_stream: Any = None,
    stop_event: threading.Event | None = None,
    poll_interval_sec: float = 0.25,
) -> threading.Thread:
    """Start daemon thread invoking `on_eof` when parent closes stdin."""

    def _watch() -> None:
        eof = wait_for_stdin_eof(
            stdin_stream=stdin_stream,
            stop_event=stop_event,
            poll_interval_sec=poll_interval_sec,
        )
        if eof and not (stop_event and stop_event.is_set()):
            on_eof()

    thread = threading.Thread(
        target=_watch,
        name="perception-launcher-watch",
        daemon=True,
    )
    thread.start()
    return thread
