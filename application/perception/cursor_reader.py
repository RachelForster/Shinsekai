"""Windows cursor-adjacent & highlighted text reader (`高亮 > 识别字幕 > 识别手边文字`)."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
import math
import re
import sys
from typing import Literal, Protocol

from application.perception.reflex_policy import comparison_text
from core.perception.models import PerceptionFrame
from core.perception.policy import PerceptionMemoryPolicy


CURSOR_PATCH_HALF_WIDTH = 260
CURSOR_PATCH_HALF_HEIGHT = 80
_WHITESPACE_RE = re.compile(r"\s+")


def clean_probe_text(raw: str, *, max_chars: int = 320) -> str:
    text = _WHITESPACE_RE.sub(" ", str(raw or "").strip())
    return text[:max_chars].strip()


def _luma_mean_diff(left: bytes, right: bytes) -> float:
    if not left or len(left) != len(right):
        return 255.0
    return sum(abs(a - b) for a, b in zip(left, right)) / len(left)


def _drag_bbox(x0: int, y0: int, x1: int, y1: int) -> tuple[int, int, int, int]:
    cx = round((x0 + x1) / 2)
    cy = round((y0 + y1) / 2)
    half_w = min(360, max(90, round(abs(x1 - x0) / 2) + 22))
    half_h = min(110, max(28, round(abs(y1 - y0) / 2) + 24))
    return (cx - half_w, cy - half_h, cx + half_w, cy + half_h)


@dataclass(frozen=True, slots=True)
class CursorSample:
    """Instantaneous pointer position and button state in physical screen pixels."""

    x: int
    y: int
    left_down: bool
    over_self_window: bool = False


@dataclass(frozen=True, slots=True)
class CursorPatch:
    """Small native-DPI screen patch plus a `16×8` luma thumbnail for scroll detection."""

    frame: PerceptionFrame
    luma_thumb: bytes


@dataclass(frozen=True, slots=True)
class CursorObservation:
    """Recognized text produced by either explicit highlight or passive cursor hover."""

    text: str
    source: Literal["highlight", "cursor"]
    captured_at: float


class CursorProbe(Protocol):
    """OS boundary for pointer state, UIA text selection, and small-ROI capture."""

    def prepare_thread(self) -> None: ...
    def sample(self) -> CursorSample | None: ...
    def read_selected_text(self, x: int, y: int) -> str: ...
    def capture_patch(
        self,
        bbox: tuple[int, int, int, int],
        *,
        mode: Literal["cursor", "full"] = "cursor",
        captured_at: float | None = None,
    ) -> CursorPatch | None: ...
    def close(self) -> None: ...


class CursorReadingTracker:
    """Deterministic state machine enforcing `高亮 > 识别字幕 > 识别手边文字`."""

    def __init__(self) -> None:
        self.reset()

    def reset(self) -> None:
        self._was_left_down: bool = False
        self._press_x: int = 0
        self._press_y: int = 0
        self._press_mono: float = 0.0
        self._press_over_self: bool = False
        self._last_click_up_mono: float = 0.0
        self._last_click_x: int = 0
        self._last_click_y: int = 0

        self._last_uia_key: str = ""
        self._last_highlight_mono: float = 0.0

        self._dwell_pos: tuple[int, int] | None = None
        self._dwell_since: float = 0.0
        self._last_probed_pos: tuple[int, int] | None = None
        self._last_patch_thumb: bytes | None = None
        self._last_patch_check_mono: float = 0.0
        self._last_ocr_call_mono: float = 0.0
        self._last_cursor_key: str = ""

    def step(
        self,
        *,
        sample: CursorSample | None,
        probe: CursorProbe,
        ocr_fn: Callable[[PerceptionFrame], str] | None,
        use_local_ocr: bool,
        subtitles_active: bool,
        policy: PerceptionMemoryPolicy,
        ocr_interval_sec: float = 1.0,
        now_mono: float,
        now_wall: float,
    ) -> CursorObservation | None:
        if sample is None:
            return None

        # ------------------------------------------------------------------
        # Tier 1: Explicit Highlight (`高亮`) — Highest priority, always active
        # ------------------------------------------------------------------
        if sample.left_down:
            if not self._was_left_down:
                self._was_left_down = True
                self._press_x = sample.x
                self._press_y = sample.y
                self._press_mono = now_mono
                self._press_over_self = sample.over_self_window
            self._dwell_pos = (sample.x, sample.y)
            self._dwell_since = now_mono
            return None

        if self._was_left_down:
            self._was_left_down = False
            self._dwell_pos = (sample.x, sample.y)
            self._dwell_since = now_mono

            dx = sample.x - self._press_x
            dy = sample.y - self._press_y
            drag_dist = math.hypot(dx, dy)
            press_dur = now_mono - self._press_mono
            is_multiclick = (
                drag_dist <= 8.0
                and self._last_click_up_mono > 0.0
                and (now_mono - self._last_click_up_mono) <= 0.45
                and math.hypot(sample.x - self._last_click_x, sample.y - self._last_click_y) <= 8.0
            )
            self._last_click_up_mono = now_mono
            self._last_click_x = sample.x
            self._last_click_y = sample.y

            if not self._press_over_self and not sample.over_self_window:
                is_drag_select = drag_dist >= 10.0 and 0.03 <= press_dur <= 20.0
                if is_drag_select or is_multiclick:
                    selected = clean_probe_text(probe.read_selected_text(sample.x, sample.y))
                    sel_key = comparison_text(selected)
                    if sel_key and len(selected) >= 2 and sel_key != self._last_uia_key:
                        self._last_uia_key = sel_key
                        self._last_highlight_mono = now_mono
                        return CursorObservation(
                            text=selected,
                            source="highlight",
                            captured_at=now_wall,
                        )
                    if (
                        not sel_key
                        and is_drag_select
                        and abs(dx) >= 24
                        and abs(dy) <= 200
                        and use_local_ocr
                        and ocr_fn is not None
                    ):
                        bbox = _drag_bbox(self._press_x, self._press_y, sample.x, sample.y)
                        patch = probe.capture_patch(bbox, mode="full", captured_at=now_wall)
                        if patch is not None:
                            self._last_ocr_call_mono = now_mono
                            ocr_text = clean_probe_text(ocr_fn(patch.frame))
                            if len(ocr_text) >= 2 and comparison_text(ocr_text):
                                self._last_highlight_mono = now_mono
                                return CursorObservation(
                                    text=ocr_text,
                                    source="highlight",
                                    captured_at=now_wall,
                                )
                else:
                    # Plain single click likely cleared any prior text selection
                    self._last_uia_key = ""
            return None

        # ------------------------------------------------------------------
        # Tier 2 Gate: Subtitles (`识别字幕`) & recent Highlight suppress Tier 3
        # ------------------------------------------------------------------
        if sample.over_self_window or not use_local_ocr or ocr_fn is None:
            return None
        if subtitles_active:
            return None
        if (
            self._last_highlight_mono > 0.0
            and (now_mono - self._last_highlight_mono) < policy.cursor_suppress_after_highlight_sec
        ):
            return None

        # ------------------------------------------------------------------
        # Tier 3: Cursor-Adjacent Text (`识别手边文字`) — Passive dwell fallback
        # ------------------------------------------------------------------
        if (
            self._dwell_pos is None
            or math.hypot(sample.x - self._dwell_pos[0], sample.y - self._dwell_pos[1]) > 14.0
        ):
            self._dwell_pos = (sample.x, sample.y)
            self._dwell_since = now_mono
            return None

        if (now_mono - self._dwell_since) < policy.cursor_hover_dwell_sec:
            return None

        moved_to_new_spot = (
            self._last_probed_pos is None
            or math.hypot(sample.x - self._last_probed_pos[0], sample.y - self._last_probed_pos[1]) >= 28.0
        )
        recheck_interval = max(1.2, ocr_interval_sec)
        if not moved_to_new_spot and (now_mono - self._last_patch_check_mono) < recheck_interval:
            return None

        min_ocr_gap = max(0.45, ocr_interval_sec * 0.5)
        if self._last_ocr_call_mono > 0.0 and (now_mono - self._last_ocr_call_mono) < min_ocr_gap:
            return None

        bbox = (
            sample.x - CURSOR_PATCH_HALF_WIDTH,
            sample.y - CURSOR_PATCH_HALF_HEIGHT,
            sample.x + CURSOR_PATCH_HALF_WIDTH,
            sample.y + CURSOR_PATCH_HALF_HEIGHT,
        )
        patch = probe.capture_patch(bbox, mode="cursor", captured_at=now_wall)
        self._last_patch_check_mono = now_mono
        if patch is None:
            self._last_probed_pos = (sample.x, sample.y)
            return None

        if (
            not moved_to_new_spot
            and self._last_patch_thumb is not None
            and _luma_mean_diff(self._last_patch_thumb, patch.luma_thumb) < 3.0
        ):
            return None

        self._last_probed_pos = (sample.x, sample.y)
        self._last_patch_thumb = patch.luma_thumb
        self._last_ocr_call_mono = now_mono

        text = clean_probe_text(ocr_fn(patch.frame))
        key = comparison_text(text)
        if key and len(text) >= 2 and key != self._last_cursor_key:
            self._last_cursor_key = key
            return CursorObservation(text=text, source="cursor", captured_at=now_wall)
        return None


def create_default_cursor_probe() -> CursorProbe | None:
    """Return the platform cursor/selection probe (`WindowsCursorProbe` on Windows)."""
    if sys.platform == "win32":
        from application.perception.privacy.windows_cursor_probe import WindowsCursorProbe

        return WindowsCursorProbe()
    return None


__all__ = [
    "CursorObservation",
    "CursorPatch",
    "CursorProbe",
    "CursorReadingTracker",
    "CursorSample",
    "clean_probe_text",
    "create_default_cursor_probe",
]
