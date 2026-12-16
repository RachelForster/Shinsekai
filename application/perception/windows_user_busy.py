"""Windows signals that the user is occupied (see :mod:`application.perception.user_busy`).

Microphone and camera use comes from the same records the tray icon is drawn from. A program that
crashed while recording leaves its record open for good, so an open record only counts while that
program is still running, started before the recording did, and the recording is recent.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
import ntpath
import sys
import time

from application.perception.user_busy import (
    BUSY_CAMERA,
    BUSY_DO_NOT_DISTURB,
    BUSY_FULL_SCREEN,
    BUSY_MICROPHONE,
)
from sdk.logging import get_logger

logger = get_logger(__name__)

MAX_RECORDING_SEC = 4 * 60 * 60.0
"""A recording older than this is taken for a program that always listens, not for a call."""
OWN_PROGRAMS: frozenset[str] = frozenset({"shinsekai.exe", "msedgewebview2.exe"})
"""The app's window and its web view; its own Python is recognised by path."""
FULL_SCREEN_STATES: frozenset[int] = frozenset({2, 3, 4})
"""``SHQueryUserNotificationState``: busy (full screen), full-screen game, presentation."""

_FILETIME_PER_SEC = 10_000_000
_FILETIME_UNIX_EPOCH = 116_444_736_000_000_000


@dataclass(frozen=True, slots=True)
class DeviceUse:
    """An open "in use" record: the program (a path, or a package name) and when it began."""

    program: str
    started_at: float
    packaged: bool = False


def recording_now(
    uses: Iterator[DeviceUse] | list[DeviceUse],
    *,
    now: float,
    booted_at: float,
    running_since: Callable[[], Mapping[str, float]],
    own_python: str = "",
) -> bool:
    """Whether one of the open records is a real recording by another program."""
    processes: Mapping[str, float] | None = None
    for use in uses:
        if not 0 <= now - use.started_at <= MAX_RECORDING_SEC:
            continue
        if use.packaged:
            if use.started_at >= booted_at:
                return True
            continue
        path = use.program.casefold()
        if ntpath.basename(path) in OWN_PROGRAMS or (own_python and path == own_python.casefold()):
            continue
        if processes is None:
            processes = running_since()
        since = processes.get(path)
        if since is not None and since <= use.started_at + 1.0:
            return True
    return False


if sys.platform == "win32":
    import ctypes
    import ctypes.wintypes as wt
    import winreg

    _CONSENT_STORE = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore"
    _PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    _WNF_QUIET_HOURS = 0x0D83063EA3BF1C75
    """State name of the do-not-disturb profile: 0 is off. Undocumented, so any failure reads as off."""

    def _unix_time(filetime: int) -> float:
        return (filetime - _FILETIME_UNIX_EPOCH) / _FILETIME_PER_SEC

    def _open_uses(device: str) -> Iterator[DeviceUse]:
        for sub, packaged in ((device, True), (rf"{device}\NonPackaged", False)):
            try:
                key = winreg.OpenKey(winreg.HKEY_CURRENT_USER, rf"{_CONSENT_STORE}\{sub}")
            except OSError:
                continue
            with key:
                for index in range(winreg.QueryInfoKey(key)[0]):
                    try:
                        name = winreg.EnumKey(key, index)
                        with winreg.OpenKey(key, name) as record:
                            started = int(winreg.QueryValueEx(record, "LastUsedTimeStart")[0])
                            stopped = int(winreg.QueryValueEx(record, "LastUsedTimeStop")[0])
                    except (OSError, TypeError, ValueError):
                        continue
                    if started and not stopped:
                        yield DeviceUse(name.replace("#", "\\"), _unix_time(started), packaged)

    class WindowsUserBusyProbe:
        """Reads the signals on demand; every one that cannot be read counts as "not busy"."""

        def __init__(self) -> None:
            self._kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
            self._user32 = ctypes.WinDLL("user32")
            self._shell32 = ctypes.WinDLL("shell32")
            self._psapi = ctypes.WinDLL("psapi")
            self._ntdll = ctypes.WinDLL("ntdll")
            self._kernel32.OpenProcess.argtypes = [wt.DWORD, wt.BOOL, wt.DWORD]
            self._kernel32.OpenProcess.restype = wt.HANDLE
            self._kernel32.CloseHandle.argtypes = [wt.HANDLE]
            self._kernel32.QueryFullProcessImageNameW.argtypes = [
                wt.HANDLE, wt.DWORD, wt.LPWSTR, ctypes.POINTER(wt.DWORD),
            ]
            self._kernel32.GetProcessTimes.argtypes = [wt.HANDLE, *[ctypes.POINTER(wt.FILETIME)] * 4]
            self._kernel32.GetTickCount64.restype = ctypes.c_ulonglong
            self._user32.GetForegroundWindow.restype = wt.HWND
            self._user32.GetWindowThreadProcessId.argtypes = [wt.HWND, ctypes.POINTER(wt.DWORD)]

        def busy_reason(self) -> str:
            for reason, check in (
                (BUSY_MICROPHONE, lambda: self._recording("microphone")),
                (BUSY_CAMERA, lambda: self._recording("webcam")),
                (BUSY_DO_NOT_DISTURB, self._do_not_disturb),
                (BUSY_FULL_SCREEN, self._full_screen),
            ):
                try:
                    if check():
                        return reason
                except Exception:  # noqa: BLE001 - an unreadable signal must not silence her
                    logger.debug("Busy signal unavailable: %s", reason, exc_info=True)
            return ""

        def _recording(self, device: str) -> bool:
            now = time.time()
            return recording_now(
                _open_uses(device),
                now=now,
                booted_at=now - self._kernel32.GetTickCount64() / 1000.0,
                running_since=self._running_since,
                own_python=sys.executable or "",
            )

        def _do_not_disturb(self) -> bool:
            name = ctypes.c_ulonglong(_WNF_QUIET_HOURS)
            stamp, size = wt.ULONG(), wt.ULONG(4)
            value = wt.DWORD()
            status = self._ntdll.NtQueryWnfStateData(
                ctypes.byref(name), None, None, ctypes.byref(stamp), ctypes.byref(value), ctypes.byref(size)
            )
            return status == 0 and size.value == 4 and value.value != 0

        def _full_screen(self) -> bool:
            state = ctypes.c_int()
            if self._shell32.SHQueryUserNotificationState(ctypes.byref(state)) != 0:
                return False
            if state.value not in FULL_SCREEN_STATES:
                return False
            pid = wt.DWORD()
            self._user32.GetWindowThreadProcessId(self._user32.GetForegroundWindow(), ctypes.byref(pid))
            path, _since = self._process(pid.value)
            return ntpath.basename(path) not in OWN_PROGRAMS  # the app itself may be full screen

        def _running_since(self) -> dict[str, float]:
            """When the first running process of each program started, by lower-case path."""
            pids = (wt.DWORD * 8192)()
            used = wt.DWORD()
            if not self._psapi.EnumProcesses(pids, ctypes.sizeof(pids), ctypes.byref(used)):
                return {}
            since: dict[str, float] = {}
            for pid in pids[: used.value // ctypes.sizeof(wt.DWORD)]:
                path, started = self._process(pid)
                if path:
                    since[path] = min(started, since.get(path, started))
            return since

        def _process(self, pid: int) -> tuple[str, float]:
            handle = self._kernel32.OpenProcess(_PROCESS_QUERY_LIMITED_INFORMATION, False, pid) if pid else None
            if not handle:
                return "", 0.0
            try:
                path = ctypes.create_unicode_buffer(1024)
                size = wt.DWORD(1024)
                times = [wt.FILETIME() for _ in range(4)]
                if not self._kernel32.QueryFullProcessImageNameW(handle, 0, path, ctypes.byref(size)):
                    return "", 0.0
                if not self._kernel32.GetProcessTimes(handle, *[ctypes.byref(item) for item in times]):
                    return "", 0.0
                created = (times[0].dwHighDateTime << 32) | times[0].dwLowDateTime
                return path.value.casefold(), _unix_time(created)
            finally:
                self._kernel32.CloseHandle(handle)


__all__ = ["DeviceUse", "MAX_RECORDING_SEC", "recording_now"]
if sys.platform == "win32":
    __all__.append("WindowsUserBusyProbe")
