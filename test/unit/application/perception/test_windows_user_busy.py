"""Which open microphone or camera records mean a call is going on."""

from __future__ import annotations

import pytest

from application.perception.windows_user_busy import MAX_RECORDING_SEC, DeviceUse, recording_now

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
