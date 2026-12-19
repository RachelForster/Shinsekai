"""Cursor and selection reading stay inside the surface the user shared (review item S01).

The cursor reader looks at the local desktop directly, not at the shared stream. Sharing
window A while the focus is in window B must not read B's selection, grab B's pixels for
OCR, or put B's text anywhere the chat model or the logs can see it.
"""

from __future__ import annotations

import logging
import time

import pytest

from application.perception.cursor_reader import CursorSample
from application.perception.privacy.capture_privacy import ShareTarget
from application.perception.privacy.cursor_scope import resolve_probe_scope
from application.perception.privacy.window_inventory import NullWindowInventory, WindowInfo
from test.unit.application.perception.privacy_fakes import (
    OTHER_WINDOW,
    SECRET,
    SHARED_WINDOW,
    FakeClient,
    FakeDesktop,
    FakeProbe,
    api_config,
    drag_select,
    dwell,
    make_coordinator,
    share,
    text_frame,
)

SHARED_TEXT = "lyrics shown in the shared player"


def _everything_the_model_could_see(coord, client: FakeClient) -> str:
    rendered = coord.rp_input_cache.format_for_rp_context(consume=False, include_recent_events=True)
    return "\n".join(
        [
            rendered,
            coord._latest_highlight[1],
            coord._latest_cursor_ocr[1],
            *client.ocr_results,
            *(str(call.get("screen_text") or "") for call in client.decisions),
        ]
    )


def _assert_secret_absent(coord, client: FakeClient, caplog: pytest.LogCaptureFixture) -> None:
    assert SECRET not in _everything_the_model_could_see(coord, client)
    assert SECRET not in caplog.text


def test_focus_in_another_window_reads_nothing_from_it(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG)
    desktop = FakeDesktop(focused=OTHER_WINDOW.handle)
    probe = FakeProbe(desktop, {SHARED_WINDOW.handle: SHARED_TEXT, OTHER_WINDOW.handle: SECRET})
    client = FakeClient()
    coord = make_coordinator(api_config(), desktop=desktop, probe=probe, client=client)
    share(coord, surface="window", handle=SHARED_WINDOW.handle)

    # Select text in window B, then rest the pointer on it.
    assert drag_select(coord, probe, (1100, 400), (1400, 404), at=100.0) is None
    assert dwell(coord, probe, (1300, 600), at=110.0) is None

    assert probe.selection_calls == []
    assert probe.patch_calls == []
    _assert_secret_absent(coord, client, caplog)


def test_pointer_over_the_shared_window_while_focus_is_elsewhere_reads_nothing(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    desktop = FakeDesktop(focused=OTHER_WINDOW.handle)
    probe = FakeProbe(desktop, {SHARED_WINDOW.handle: SHARED_TEXT, OTHER_WINDOW.handle: SECRET})
    client = FakeClient()
    coord = make_coordinator(api_config(), desktop=desktop, probe=probe, client=client)
    share(coord, surface="window", handle=SHARED_WINDOW.handle)

    # UI Automation reads the focused element first, so B's selection would leak from here.
    assert drag_select(coord, probe, (100, 400), (400, 404), at=100.0) is None
    assert dwell(coord, probe, (300, 600), at=110.0) is None

    assert probe.selection_calls == []
    assert probe.patch_calls == []
    _assert_secret_absent(coord, client, caplog)


def test_focus_in_the_shared_window_still_reads_it_and_grabs_stay_inside() -> None:
    desktop = FakeDesktop(focused=SHARED_WINDOW.handle)
    probe = FakeProbe(desktop, {SHARED_WINDOW.handle: SHARED_TEXT, OTHER_WINDOW.handle: SECRET})
    client = FakeClient()
    coord = make_coordinator(api_config(), desktop=desktop, probe=probe, client=client)
    share(coord, surface="window", handle=SHARED_WINDOW.handle)

    observed = drag_select(coord, probe, (100, 400), (400, 404), at=100.0)
    assert observed is not None and observed.text == SHARED_TEXT

    # A hover patch next to the border is clipped to the shared window before the grab.
    probe.texts = {SHARED_WINDOW.handle: SHARED_TEXT}
    hovered = dwell(coord, probe, (900, 600), at=110.0)
    assert hovered is not None
    assert probe.patch_calls and all(right <= SHARED_WINDOW.rect[2] for _l, _t, right, _b in probe.patch_calls)
    assert SECRET not in _everything_the_model_could_see(coord, client)


def test_a_window_stacked_above_the_shared_one_blocks_grabs_that_touch_it() -> None:
    popup = WindowInfo(handle=300, exe_name="popup.exe", title="Popup", rect=(700, 500, 1100, 700))
    desktop = FakeDesktop((popup, SHARED_WINDOW, OTHER_WINDOW), focused=SHARED_WINDOW.handle)
    probe = FakeProbe(desktop, {SHARED_WINDOW.handle: SHARED_TEXT})
    coord = make_coordinator(api_config(), desktop=desktop, probe=probe)
    share(coord, surface="window", handle=SHARED_WINDOW.handle)

    assert dwell(coord, probe, (600, 560), at=100.0) is None
    assert probe.patch_calls == []


def test_the_reading_switch_is_off_by_default_and_turns_every_read_off() -> None:
    from config.models import ApiConfig

    assert ApiConfig().perception_cursor_reading_enabled is False
    desktop = FakeDesktop(focused=SHARED_WINDOW.handle)
    probe = FakeProbe(desktop, {SHARED_WINDOW.handle: SHARED_TEXT})
    coord = make_coordinator(api_config(perception_cursor_reading_enabled=False), desktop=desktop, probe=probe)
    share(coord, surface="window", handle=SHARED_WINDOW.handle)

    assert drag_select(coord, probe, (100, 400), (400, 404), at=100.0) is None
    assert dwell(coord, probe, (300, 600), at=110.0) is None
    assert probe.selection_calls == [] and probe.patch_calls == []


@pytest.mark.parametrize(
    ("surface", "handle", "local", "monitors"),
    [
        ("monitor", None, True, ((0, 0, 1920, 1080), (1920, 0, 3840, 1080))),
        ("browser", None, True, ((0, 0, 1920, 1080),)),
        ("unknown", None, True, ((0, 0, 1920, 1080),)),
        ("window", None, True, ((0, 0, 1920, 1080),)),
        ("window", SHARED_WINDOW.handle, False, ((0, 0, 1920, 1080),)),
        ("monitor", None, False, ((0, 0, 1920, 1080),)),
    ],
    ids=["two-monitors", "browser-tab", "unknown-surface", "window-without-id", "remote-window", "remote-screen"],
)
def test_shares_that_cannot_be_tied_to_the_focus_read_nothing(surface, handle, local, monitors) -> None:
    desktop = FakeDesktop(focused=SHARED_WINDOW.handle, monitors=monitors)
    probe = FakeProbe(desktop, {SHARED_WINDOW.handle: SHARED_TEXT})
    coord = make_coordinator(api_config(), desktop=desktop, probe=probe)
    share(coord, surface=surface, handle=handle, local=local)

    assert drag_select(coord, probe, (100, 400), (400, 404), at=100.0) is None
    assert dwell(coord, probe, (300, 600), at=110.0) is None
    assert probe.selection_calls == [] and probe.patch_calls == []


def test_whole_screen_on_one_monitor_reads_the_focused_window_only() -> None:
    desktop = FakeDesktop(focused=OTHER_WINDOW.handle)
    probe = FakeProbe(desktop, {SHARED_WINDOW.handle: SHARED_TEXT, OTHER_WINDOW.handle: "notes on screen"})
    coord = make_coordinator(api_config(), desktop=desktop, probe=probe)
    share(coord, surface="monitor", handle=None)

    # The pointer rests on a window that does not have the focus: nothing is read.
    assert drag_select(coord, probe, (100, 400), (400, 404), at=100.0) is None
    assert probe.selection_calls == []
    # Over the focused window, which is on the only (shared) monitor, the selection is read.
    observed = drag_select(coord, probe, (1100, 400), (1400, 404), at=110.0)
    assert observed is not None and observed.text == "notes on screen"


def test_no_window_inventory_means_no_cursor_reading() -> None:
    target = ShareTarget(surface="monitor", local_desktop=True)
    assert resolve_probe_scope(target, NullWindowInventory(), ()) is None


def test_a_later_share_forgets_the_earlier_window() -> None:
    desktop = FakeDesktop(focused=SHARED_WINDOW.handle)
    probe = FakeProbe(desktop, {SHARED_WINDOW.handle: SHARED_TEXT})
    coord = make_coordinator(api_config(), desktop=desktop, probe=probe)
    share(coord, surface="window", handle=SHARED_WINDOW.handle)
    coord.ingest({"screenShareActive": False, "source": "screen_share"})
    coord.ingest({"screenShareActive": True, "source": "screen_share"})

    assert drag_select(coord, probe, (100, 400), (400, 404), at=100.0) is None
    assert probe.selection_calls == []


def test_the_main_screen_ocr_only_sees_the_shared_stream(caplog: pytest.LogCaptureFixture) -> None:
    """The stream itself only holds the shared window; the decision upload carries no B text."""
    caplog.set_level(logging.DEBUG)
    desktop = FakeDesktop(focused=OTHER_WINDOW.handle)
    probe = FakeProbe(desktop, {SHARED_WINDOW.handle: SHARED_TEXT, OTHER_WINDOW.handle: SECRET})
    client = FakeClient()
    coord = make_coordinator(api_config(), desktop=desktop, probe=probe, client=client)
    share(coord, surface="window", handle=SHARED_WINDOW.handle)
    drag_select(coord, probe, (1100, 400), (1400, 404), at=100.0)
    frame = text_frame(SHARED_TEXT, mode="bottom")
    coord.ingest(
        {
            "source": "screen_share",
            "screenShareActive": True,
            "imageBase64": frame.image_base64,
            "capturedAtMs": time.time() * 1000,
            "width": 64,
            "height": 36,
        }
    )
    coord.start()
    try:
        deadline = time.monotonic() + 5.0
        while not client.decisions and time.monotonic() < deadline:
            time.sleep(0.02)
    finally:
        coord.stop()
    assert client.decisions, "the shared frame should still reach the model"
    _assert_secret_absent(coord, client, caplog)


def test_focus_switch_to_unshared_window_during_uia_selection_read_is_discarded(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    desktop = FakeDesktop(focused=SHARED_WINDOW.handle)
    client = FakeClient()

    class _FocusRacingProbe(FakeProbe):
        def read_selected_text(self, x: int, y: int) -> str:
            # Simulate focus changing to the unshared window between pre-check and GetFocusedElement.
            self.desktop.focused = OTHER_WINDOW.handle
            return super().read_selected_text(x, y)

    probe = _FocusRacingProbe(desktop, {SHARED_WINDOW.handle: SHARED_TEXT, OTHER_WINDOW.handle: SECRET})
    coord = make_coordinator(api_config(), desktop=desktop, probe=probe, client=client)
    share(coord, surface="window", handle=SHARED_WINDOW.handle)

    assert drag_select(coord, probe, (100, 400), (400, 404), at=100.0) is None
    assert probe.selection_calls == [(400, 404)]
    assert probe.patch_calls == []
    _assert_secret_absent(coord, client, caplog)


def test_pointer_or_focus_leaving_window_during_monitor_uia_read_is_discarded(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    desktop = FakeDesktop(focused=SHARED_WINDOW.handle)
    client = FakeClient()

    class _PointerAndFocusRacingProbe(FakeProbe):
        def __init__(self, *args, switch_focus: bool = False, move_pointer_to: tuple[int, int] | None = None) -> None:
            super().__init__(*args)
            self._switch_focus = switch_focus
            self._move_pointer_to = move_pointer_to

        def read_selected_text(self, x: int, y: int) -> str:
            if self._switch_focus:
                self.desktop.focused = OTHER_WINDOW.handle
            if self._move_pointer_to is not None:
                self.current = CursorSample(x=self._move_pointer_to[0], y=self._move_pointer_to[1], left_down=False)
            return super().read_selected_text(x, y)

    # Case 1: Focus and pointer both jump onto another window on the shared monitor during UIA read.
    probe_focus = _PointerAndFocusRacingProbe(
        desktop,
        {SHARED_WINDOW.handle: SHARED_TEXT, OTHER_WINDOW.handle: SECRET},
        switch_focus=True,
        move_pointer_to=(1200, 404),
    )
    coord = make_coordinator(api_config(), desktop=desktop, probe=probe_focus, client=client)
    share(coord, surface="monitor", handle=None)
    assert drag_select(coord, probe_focus, (100, 400), (400, 404), at=100.0) is None
    _assert_secret_absent(coord, client, caplog)

    # Case 2: Focus stays on the shared window, but the pointer moves onto another window during UIA read.
    desktop.focused = SHARED_WINDOW.handle
    probe_pointer = _PointerAndFocusRacingProbe(
        desktop,
        {SHARED_WINDOW.handle: SECRET, OTHER_WINDOW.handle: SECRET},
        switch_focus=False,
        move_pointer_to=(1200, 404),
    )
    coord2 = make_coordinator(
        api_config(perception_ocr_enabled=False), desktop=desktop, probe=probe_pointer, client=client
    )
    share(coord2, surface="monitor", handle=None)
    assert drag_select(coord2, probe_pointer, (100, 400), (400, 404), at=100.0) is None
    assert probe_pointer.selection_calls == [(400, 404)]
    assert probe_pointer.patch_calls == []
    _assert_secret_absent(coord2, client, caplog)
