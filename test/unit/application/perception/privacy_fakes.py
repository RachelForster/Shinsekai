"""Test doubles for screen-perception privacy tests: a fake desktop, cursor probe, and model client."""

from __future__ import annotations

import base64
import io
import time
from types import SimpleNamespace
from typing import Any

from application.perception.coordinator import PerceptionCoordinator
from application.perception.cursor_reader import CursorPatch, CursorSample
from application.perception.privacy.window_inventory import Rect, WindowInfo, rect_contains
from core.perception.models import PerceptionConfig, PerceptionDigestResult, PerceptionFrame, ScreenOcrScope

SHARED_WINDOW = WindowInfo(handle=100, exe_name="player.exe", title="Video player", rect=(0, 0, 960, 1080))
OTHER_WINDOW = WindowInfo(handle=200, exe_name="notes.exe", title="Notes", rect=(960, 0, 1920, 1080))
SECRET = "SECRET-B-7731 bank pin"


def text_frame(text: str, *, source: str = "screen_share", mode: str = "cursor") -> PerceptionFrame:
    """A frame whose 'pixels' are the text it shows, so fakes can OCR it exactly."""
    return PerceptionFrame(
        image_base64=base64.b64encode(text.encode("utf-8")).decode("ascii"),
        source=source,
        captured_at=time.time(),
        ocr_scope=ScreenOcrScope(mode=mode),  # type: ignore[arg-type]
    )


def jpeg_base64(width: int, height: int, color: tuple[int, int, int] = (255, 255, 255)) -> str:
    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (width, height), color).save(buffer, format="JPEG", quality=95)
    return base64.b64encode(buffer.getvalue()).decode("ascii")


class FakeDesktop:
    """Window inventory over a fixed list of windows (top of the z-order first)."""

    def __init__(
        self,
        windows: tuple[WindowInfo, ...] = (SHARED_WINDOW, OTHER_WINDOW),
        *,
        focused: int = SHARED_WINDOW.handle,
        monitors: tuple[Rect, ...] = ((0, 0, 1920, 1080),),
        available: bool = True,
    ) -> None:
        self.window_list = windows
        self.focused = focused
        self.monitor_list = monitors
        self.is_available = available

    def available(self) -> bool:
        return self.is_available

    def windows(self) -> tuple[WindowInfo, ...]:
        return self.window_list

    def foreground_handle(self) -> int:
        return self.focused

    def root_handle_at(self, x: int, y: int) -> int:
        for window in self.window_list:
            if not window.minimized and rect_contains(window.rect, x, y):
                return window.handle
        return 0

    def monitors(self) -> tuple[Rect, ...]:
        return self.monitor_list


class FakeProbe:
    """Cursor probe that 'reads' whichever window lies under the given point."""

    def __init__(self, desktop: FakeDesktop, texts: dict[int, str]) -> None:
        self.desktop = desktop
        self.texts = texts
        self.current = CursorSample(x=480, y=500, left_down=False)
        self.selection_calls: list[tuple[int, int]] = []
        self.patch_calls: list[tuple[int, int, int, int]] = []

    def prepare_thread(self) -> None:
        pass

    def sample(self) -> CursorSample | None:
        return self.current

    def read_selected_text(self, x: int, y: int) -> str:
        self.selection_calls.append((x, y))
        return self.texts.get(self.desktop.focused, "")

    def capture_patch(self, bbox, *, mode="cursor", captured_at=None) -> CursorPatch | None:
        self.patch_calls.append(tuple(bbox))
        shown = " ".join(
            text
            for handle, text in self.texts.items()
            for window in self.desktop.window_list
            if window.handle == handle and window.rect[0] < bbox[2] and bbox[0] < window.rect[2]
        )
        frame = text_frame(shown, source="cursor_ocr", mode=mode)
        return CursorPatch(frame=frame, luma_thumb=bytes([len(self.patch_calls) * 40 % 255]) * 128)

    def close(self) -> None:
        pass


class FakeClient:
    """Model client that OCRs text frames verbatim and records every upload."""

    def __init__(self) -> None:
        self.ocr_inputs: list[str] = []
        self.ocr_results: list[str] = []
        self.decisions: list[dict[str, Any]] = []

    def read_screen_text(self, frame: PerceptionFrame, _cfg: PerceptionConfig) -> str:
        try:
            text = base64.b64decode(frame.image_base64).decode("utf-8")
        except (ValueError, UnicodeDecodeError):
            text = ""
        self.ocr_inputs.append(frame.image_base64)
        self.ocr_results.append(text)
        return text

    def decide(self, snapshot: Any, _cfg: PerceptionConfig, **kwargs: Any) -> PerceptionDigestResult:
        self.decisions.append({"frame": snapshot.frame, **kwargs})
        return PerceptionDigestResult(digest="a video is playing", salience=0.2)


def api_config(**overrides: Any) -> SimpleNamespace:
    values: dict[str, Any] = {
        "perception_ocr_enabled": True,
        "perception_ocr_interval_sec": 0.5,
        "perception_reflex_enabled": False,
        "perception_cursor_reading_enabled": True,
        "perception_excluded_windows": [],
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def make_coordinator(
    api: SimpleNamespace,
    *,
    desktop: FakeDesktop | None = None,
    probe: FakeProbe | None = None,
    client: FakeClient | None = None,
    proactive: list[str] | None = None,
) -> PerceptionCoordinator:
    return PerceptionCoordinator(
        get_api_config=lambda: api,
        resolve_character=lambda: SimpleNamespace(name="Nanami", sprites=[], emotion_tags=""),
        is_chat_busy=lambda: False,
        apply_reflex=lambda *_args: None,
        enqueue_proactive_turn=lambda prompt: (proactive.append(prompt) or True) if proactive is not None else False,
        decision_client=client or FakeClient(),  # type: ignore[arg-type]
        cursor_probe=probe,
        window_inventory=desktop,
    )


def share(
    coord: PerceptionCoordinator,
    *,
    surface: str = "window",
    handle: int | None = SHARED_WINDOW.handle,
    local: bool = True,
) -> None:
    payload: dict[str, Any] = {
        "screenShareActive": True,
        "source": "screen_share",
        "shareSurface": surface,
        "localDesktop": local,
    }
    if handle is not None:
        payload["shareWindowHandle"] = handle
    coord.ingest(payload)


def drag_select(coord: PerceptionCoordinator, probe: FakeProbe, start: tuple[int, int], end: tuple[int, int], at: float):
    """Press, drag and release the left button; returns the observation of the release tick."""
    wall = time.time()
    probe.current = CursorSample(x=start[0], y=start[1], left_down=True)
    coord.step_cursor_once(now_mono=at, now_wall=wall)
    probe.current = CursorSample(x=end[0], y=end[1], left_down=False)
    return coord.step_cursor_once(now_mono=at + 0.4, now_wall=wall + 0.4)


def dwell(coord: PerceptionCoordinator, probe: FakeProbe, point: tuple[int, int], at: float):
    """Rest the pointer long enough for the hover reader to grab a patch."""
    wall = time.time()
    probe.current = CursorSample(x=point[0], y=point[1], left_down=False)
    results = [coord.step_cursor_once(now_mono=at + step, now_wall=wall + step) for step in (0.0, 1.0, 2.0)]
    return next((obs for obs in results if obs is not None), None)
