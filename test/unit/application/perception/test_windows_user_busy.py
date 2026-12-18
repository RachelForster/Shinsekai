"""Which open microphone or camera records mean a call is going on, and which processes are the app's."""

from __future__ import annotations

import os
import sys

import pytest

from application.perception.user_busy import BUSY_CAMERA, BUSY_DO_NOT_DISTURB, BUSY_FULL_SCREEN, BUSY_MICROPHONE
from application.perception.windows_user_busy import (
    MAX_RECORDING_SEC,
    DeviceUse,
    own_process_tree,
    recording_now,
)

pytestmark = pytest.mark.unit

NOW = 1_000_000.0
ZOOM, OWN = r"C:\Zoom\Zoom.exe", r"D:\Shinsekai\runtime\pythonw.exe"


def _recording(*uses: DeviceUse, running: dict[str, float] | None = None) -> bool:
    return recording_now(
        list(uses), now=NOW, booted_at=NOW - 3600, own_python=OWN,
        running_since=lambda: {ZOOM.casefold(): NOW - 600} if running is None else running,
    )


def test_a_running_meeting_counts() -> None:
    assert _recording(DeviceUse(ZOOM, NOW - 60)) is True
    assert _recording(DeviceUse("MSTeams_8wekyb3d8bbwe", NOW - 60, packaged=True)) is True


@pytest.mark.parametrize(
    "use",
    [
        DeviceUse(ZOOM, NOW - 900),  # left open by an earlier run of the program
        DeviceUse(ZOOM, NOW - MAX_RECORDING_SEC - 1),
        DeviceUse("MSTeams_8wekyb3d8bbwe", NOW - 7200, packaged=True),  # before the last boot
        DeviceUse(OWN, NOW - 60),
        DeviceUse(r"C:\Shinsekai\shinsekai.exe", NOW - 60),
    ],
)
def test_leftovers_and_the_app_itself_do_not(use) -> None:
    assert _recording(use) is False


def test_a_program_that_is_gone_does_not_count() -> None:
    assert _recording(DeviceUse(ZOOM, NOW - 60), running={}) is False


WEBVIEW = r"C:\Program Files (x86)\Microsoft\EdgeWebView\Application\131.0\msedgewebview2.exe"


def test_the_web_view_records_are_the_apps_own_microphone_stream() -> None:
    # Windows search keeps a copy of the same runtime running outside the app, all day long.
    assert _recording(DeviceUse(WEBVIEW, NOW - 60), running={WEBVIEW.casefold(): NOW - 3600}) is False


APP_PROCESSES = {
    4: (0, "System"),
    100: (4, "explorer.exe"),
    200: (100, "Shinsekai.exe"),
    300: (200, "pythonw.exe"),
    310: (300, "ffmpeg.exe"),
    400: (200, "msedgewebview2.exe"),
    401: (400, "msedgewebview2.exe"),
    500: (100, "ms-teams.exe"),
    501: (500, "msedgewebview2.exe"),
}


def test_the_app_tree_starts_at_its_window() -> None:
    assert own_process_tree(APP_PROCESSES, 300) == {200, 300, 310, 400, 401}


def test_without_the_window_the_tree_starts_here() -> None:
    processes = {**APP_PROCESSES, 200: (100, "cmd.exe")}
    assert own_process_tree(processes, 300) == {300, 310}
    assert own_process_tree({}, 300) == {300}  # the process list could not be read


def test_a_parent_loop_from_reused_pids_ends() -> None:
    assert own_process_tree({1: (2, "a.exe"), 2: (1, "b.exe")}, 1) == {1, 2}


@pytest.mark.skipif(sys.platform != "win32", reason="Windows only")
def test_the_windows_probe_reads_this_computer() -> None:
    from application.perception.windows_user_busy import WindowsUserBusyProbe

    probe = WindowsUserBusyProbe()
    assert probe.busy_reason() in {"", BUSY_CAMERA, BUSY_DO_NOT_DISTURB, BUSY_FULL_SCREEN, BUSY_MICROPHONE}
    # busy_reason() hides failures, so each signal is read directly as well
    assert os.getpid() in probe._own_tree()
    assert all(isinstance(since, float) for since in probe._running_since().values())
    for check in (lambda: probe._recording("microphone"), probe._do_not_disturb, probe._full_screen):
        assert check() in (True, False)
