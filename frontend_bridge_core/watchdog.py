"""Parent-process watchdog monitoring desktop shell liveness (stdlib-only top level)."""

from __future__ import annotations

import os
import sys
import threading
import time
from collections.abc import Callable

from .runtime_context import restart_debug_log


def exit_bridge_after_parent_loss(
    detail: str,
    *,
    shutdown: Callable[[str], None],
) -> None:
    restart_debug_log(f"parent watchdog exit reason={detail}")
    shutdown(f"parent watchdog {detail}")
    os._exit(0)


def watch_posix_parent(
    parent_pid: int,
    *,
    on_parent_loss: Callable[[str], None],
) -> None:
    while True:
        time.sleep(0.25)
        if os.getppid() != parent_pid:
            on_parent_loss(
                f"ppid_changed expected={parent_pid} actual={os.getppid()}"
            )
        try:
            os.kill(parent_pid, 0)
        except ProcessLookupError:
            on_parent_loss(f"parent_missing parent_pid={parent_pid}")
        except PermissionError:
            continue


def watch_windows_parent(
    parent_pid: int,
    *,
    on_parent_loss: Callable[[str], None],
) -> None:
    import ctypes

    synchronize = 0x00100000
    wait_timeout = 0x00000102
    kernel32 = ctypes.windll.kernel32
    handle = kernel32.OpenProcess(synchronize, False, parent_pid)
    if not handle:
        on_parent_loss(f"open_process_failed parent_pid={parent_pid}")
    try:
        while True:
            time.sleep(0.25)
            if kernel32.WaitForSingleObject(handle, 0) != wait_timeout:
                on_parent_loss(f"parent_signaled parent_pid={parent_pid}")
    finally:
        kernel32.CloseHandle(handle)


def start_parent_watchdog(
    parent_pid: int | None,
    *,
    on_parent_loss: Callable[[str], None],
) -> None:
    if not parent_pid or parent_pid <= 0:
        restart_debug_log("parent watchdog disabled")
        return

    restart_debug_log(f"parent watchdog start parent_pid={parent_pid}")

    def watch_parent() -> None:
        if sys.platform == "win32":
            watch_windows_parent(parent_pid, on_parent_loss=on_parent_loss)
            return
        watch_posix_parent(parent_pid, on_parent_loss=on_parent_loss)

    thread = threading.Thread(
        target=watch_parent,
        name="shinsekai-parent-watchdog",
        daemon=True,
    )
    thread.start()
