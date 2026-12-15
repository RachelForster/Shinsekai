"""Excluded windows never reach OCR, the vision model or any upload (plan §10.4)."""

from __future__ import annotations

import base64
from dataclasses import replace
import io
import time
from typing import Any

import pytest
from PIL import Image

from application.perception.privacy.capture_privacy import ShareTarget
from application.perception.privacy.frame_privacy import FramePrivacyGuard
from application.perception.privacy.window_inventory import WindowInfo
from config.models import ApiConfig, normalize_saved_api_config_dict
from test.unit.application.perception.privacy_fakes import (
    SHARED_WINDOW,
    FakeClient,
    FakeDesktop,
    FakeProbe,
    api_config,
    drag_select,
    dwell,
    make_coordinator,
    share,
)

VAULT = WindowInfo(handle=300, exe_name="KeePass.exe", title="Passwords - KeePass", rect=(960, 0, 1920, 1080))
RULES = ["keepass"]


def _two_tone_frame() -> str:
    """960x540 frame of a 1920x1080 screen: white left half, red right half (the vault)."""
    image = Image.new("RGB", (960, 540), (255, 255, 255))
    image.paste((220, 0, 0), (480, 0, 960, 540))
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", quality=95)
    return base64.b64encode(buffer.getvalue()).decode("ascii")


def _pixel(image_base64: str, x: int, y: int) -> tuple[int, int, int]:
    with Image.open(io.BytesIO(base64.b64decode(image_base64))) as image:
        return image.convert("RGB").getpixel((x, y))  # type: ignore[return-value]


def _is_black(rgb: tuple[int, int, int]) -> bool:
    return max(rgb) < 30


def _ingest(coord, image_base64: str) -> None:
    coord.ingest(
        {
            "source": "screen_share",
            "screenShareActive": True,
            "imageBase64": image_base64,
            "capturedAtMs": time.time() * 1000,
            "width": 960,
            "height": 540,
        }
    )


def _run_until_uploaded(coord, client: FakeClient, timeout: float = 5.0) -> None:
    coord.start()
    try:
        deadline = time.monotonic() + timeout
        while not (client.decisions and client.ocr_inputs) and time.monotonic() < deadline:
            time.sleep(0.02)
    finally:
        coord.stop()


def _uploads(client: FakeClient) -> list[str]:
    return [call["frame"].image_base64 for call in client.decisions] + list(client.ocr_inputs)


def test_an_excluded_window_is_blacked_out_before_ocr_and_the_vision_upload() -> None:
    desktop = FakeDesktop((VAULT, SHARED_WINDOW), focused=SHARED_WINDOW.handle)
    client = FakeClient()
    coord = make_coordinator(api_config(perception_excluded_windows=RULES), desktop=desktop, client=client)
    share(coord, surface="monitor", handle=None)
    _ingest(coord, _two_tone_frame())
    _run_until_uploaded(coord, client)

    uploads = _uploads(client)
    assert client.decisions and client.ocr_inputs
    for image in uploads:
        assert _is_black(_pixel(image, 700, 270)) and _is_black(_pixel(image, 476, 10))
        assert _pixel(image, 300, 270) > (240, 240, 240)
    assert coord.status_snapshot()["framePrivacy"] == {"blocked": False, "reason": "", "maskedRegions": 1}


def test_sharing_the_excluded_window_itself_sends_nothing() -> None:
    desktop = FakeDesktop((VAULT, SHARED_WINDOW), focused=VAULT.handle)
    client = FakeClient()
    coord = make_coordinator(api_config(perception_excluded_windows=RULES), desktop=desktop, client=client)
    share(coord, surface="window", handle=VAULT.handle)
    _ingest(coord, _two_tone_frame())
    _run_until_uploaded(coord, client, timeout=0.6)

    assert _uploads(client) == []
    assert coord._latest_screen_frame is None and not coord.raw_buffer.has_dirty()
    assert coord.status_snapshot()["framePrivacy"]["reason"] == "excluded_window_shared"


@pytest.mark.parametrize(
    ("surface", "handle", "local", "monitors"),
    [
        ("monitor", None, True, ((0, 0, 1920, 1080), (1920, 0, 3840, 1080))),
        ("browser", None, True, ((0, 0, 1920, 1080),)),
        ("unknown", None, True, ((0, 0, 1920, 1080),)),
        ("window", None, True, ((0, 0, 1920, 1080),)),
    ],
    ids=["two-monitors", "browser-tab", "unknown-surface", "window-without-id"],
)
def test_frames_that_cannot_be_placed_are_dropped_while_an_excluded_program_is_open(
    surface: str, handle: int | None, local: bool, monitors: tuple[Any, ...]
) -> None:
    minimized_vault = replace(VAULT, minimized=True)  # even a minimized vault could be the shared thing
    for windows, dropped in (((minimized_vault, SHARED_WINDOW), True), ((SHARED_WINDOW,), False)):
        desktop = FakeDesktop(windows, monitors=monitors)
        coord = make_coordinator(api_config(perception_excluded_windows=RULES), desktop=desktop)
        share(coord, surface=surface, handle=handle, local=local)
        _ingest(coord, _two_tone_frame())
        assert (coord._latest_screen_frame is None) is dropped


@pytest.mark.parametrize("inventory", ["remote", "no-window-list"])
def test_frames_are_dropped_when_windows_cannot_be_checked(inventory: str) -> None:
    desktop = FakeDesktop((SHARED_WINDOW,), available=inventory != "no-window-list")
    coord = make_coordinator(api_config(perception_excluded_windows=RULES), desktop=desktop)
    share(coord, surface="monitor", handle=None, local=inventory != "remote")
    _ingest(coord, _two_tone_frame())
    assert coord._latest_screen_frame is None
    assert coord.status_snapshot()["framePrivacy"] == {
        "blocked": True,
        "reason": "cannot_check_windows",
        "maskedRegions": 0,
    }


def test_without_exclusions_frames_are_untouched_even_where_windows_are_unknown() -> None:
    frame = _two_tone_frame()
    coord = make_coordinator(api_config(), desktop=FakeDesktop(available=False))
    share(coord, surface="unknown", handle=None, local=False)
    _ingest(coord, frame)
    assert coord._latest_screen_frame is not None and coord._latest_screen_frame.image_base64 == frame


def test_a_window_that_just_closed_or_moved_stays_masked_for_a_moment() -> None:
    now = [100.0]
    desktop = FakeDesktop((VAULT, SHARED_WINDOW))
    guard = FramePrivacyGuard(desktop, clock=lambda: now[0])
    target = ShareTarget(surface="monitor", local_desktop=True)
    rules = ("keepass",)
    assert guard.filter(_two_tone_frame(), target=target, rules=rules).masked == 1

    desktop.window_list = (SHARED_WINDOW,)  # closed before this frame arrived
    now[0] = 101.0
    verdict = guard.filter(_two_tone_frame(), target=target, rules=rules)
    assert verdict.masked == 1 and _is_black(_pixel(verdict.image_base64 or "", 700, 270))
    now[0] = 103.5
    assert guard.filter(_two_tone_frame(), target=target, rules=rules).masked == 0


def test_a_frame_that_is_not_the_whole_monitor_is_dropped() -> None:
    image = Image.new("RGB", (800, 600), (255, 255, 255))
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG")
    guard = FramePrivacyGuard(FakeDesktop((VAULT, SHARED_WINDOW)))
    verdict = guard.filter(
        base64.b64encode(buffer.getvalue()).decode("ascii"),
        target=ShareTarget(surface="monitor", local_desktop=True),
        rules=("keepass",),
    )
    assert verdict.image_base64 is None and verdict.reason == "cannot_place_windows"


def test_the_cursor_reader_never_reads_an_excluded_window() -> None:
    """Upload masking does not cover local grabs, so the cursor path checks exclusions too."""
    desktop = FakeDesktop((VAULT, SHARED_WINDOW), focused=VAULT.handle)
    probe = FakeProbe(desktop, {VAULT.handle: "vault entry: hunter2", SHARED_WINDOW.handle: "player text"})
    coord = make_coordinator(api_config(perception_excluded_windows=RULES), desktop=desktop, probe=probe)
    share(coord, surface="monitor", handle=None)

    assert drag_select(coord, probe, (1100, 400), (1400, 404), at=100.0) is None
    assert probe.selection_calls == []
    # Focus back on the player; a hover patch that would reach into the vault is not grabbed.
    desktop.focused = SHARED_WINDOW.handle
    assert dwell(coord, probe, (900, 600), at=110.0) is None
    assert probe.patch_calls == []
    assert dwell(coord, probe, (300, 600), at=120.0) is not None
    assert all(right <= VAULT.rect[0] for _l, _t, right, _b in probe.patch_calls)


def test_the_setting_defaults_to_nothing_and_old_saves_load() -> None:
    assert ApiConfig().perception_excluded_windows == []
    restored = ApiConfig.model_validate(normalize_saved_api_config_dict({"perception_enabled": True}))
    assert restored.perception_excluded_windows == [] and restored.perception_cursor_reading_enabled is False
    assert ApiConfig(perception_excluded_windows=None).perception_excluded_windows == []  # type: ignore[arg-type]
