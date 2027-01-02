"""Keep excluded windows out of shared screen frames before anything reads or uploads them.

Every screen-share frame passes here before OCR, the vision model or any summary sees it:

- no exclusions configured: the frame is used as it is;
- a shared window that is not excluded: kept (window capture only holds that window);
- the shared window itself is excluded: dropped;
- a whole-screen share on a single monitor: excluded windows seen now or in the last few
  seconds are blacked out (with a margin) at their place in the frame;
- anything whose placement cannot be worked out (several monitors, a browser tab, an
  unknown surface, a window without an id, a remote page, no window list on this
  platform): dropped whenever an excluded program has a window open.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
import threading
import time

from ai.perception.frame_masking import Box, black_out, frame_size
from application.perception.privacy.capture_privacy import ShareTarget, window_is_excluded
from application.perception.privacy.window_inventory import Rect, WindowInfo, WindowInventory, rect_intersection

RECENT_WINDOW_MEMORY_SEC = 2.0
EDGE_MARGIN_SCREEN_PX = 16
MAX_ASPECT_MISMATCH = 0.02

REASON_UNCHECKABLE = "cannot_check_windows"
REASON_UNPLACEABLE = "cannot_place_windows"
REASON_SHARED_EXCLUDED = "excluded_window_shared"
REASON_UNREADABLE = "unreadable_frame"


@dataclass(frozen=True, slots=True)
class FrameVerdict:
    """The frame to use (None to drop it), why it was dropped, and how many areas were hidden."""

    image_base64: str | None
    reason: str = ""
    masked: int = 0


class FramePrivacyGuard:
    """Applies the user's excluded windows to incoming screen-share frames."""

    def __init__(self, inventory: WindowInventory, *, clock: Callable[[], float] = time.monotonic) -> None:
        self._inventory = inventory
        self._clock = clock
        self._lock = threading.Lock()
        self._recent: list[tuple[float, Rect]] = []

    def reset(self) -> None:
        with self._lock:
            self._recent.clear()

    def _remember(self, matched: list[WindowInfo]) -> list[Rect]:
        """Where visible excluded windows are now or were during the last few seconds."""
        now = self._clock()
        with self._lock:
            self._recent = [
                (seen, rect) for seen, rect in self._recent if now - seen <= RECENT_WINDOW_MEMORY_SEC
            ]
            self._recent.extend((now, window.rect) for window in matched if not window.minimized)
            return list(dict.fromkeys(rect for _seen, rect in self._recent))

    def filter(self, image_base64: str, *, target: ShareTarget | None, rules: tuple[str, ...]) -> FrameVerdict:
        if not rules:
            return FrameVerdict(image_base64)
        if target is None or not target.local_desktop or not self._inventory.available():
            return FrameVerdict(None, REASON_UNCHECKABLE)
        windows = self._inventory.windows()
        matched = [window for window in windows if window_is_excluded(window, rules)]
        recent_rects = self._remember(matched)
        if target.surface == "window" and target.window_handle:
            shared = next((window for window in windows if window.handle == target.window_handle), None)
            if shared is None:
                return FrameVerdict(None, REASON_UNPLACEABLE)
            if window_is_excluded(shared, rules):
                return FrameVerdict(None, REASON_SHARED_EXCLUDED)
            return FrameVerdict(image_base64)
        monitors = self._inventory.monitors()
        if target.surface == "monitor" and len(monitors) == 1:
            if not recent_rects:
                return FrameVerdict(image_base64)
            return _mask_on_monitor(image_base64, monitors[0], recent_rects)
        if matched or recent_rects:
            return FrameVerdict(None, REASON_UNPLACEABLE)
        return FrameVerdict(image_base64)


def _mask_on_monitor(image_base64: str, monitor: Rect, rects: list[Rect]) -> FrameVerdict:
    size = frame_size(image_base64)
    monitor_width, monitor_height = monitor[2] - monitor[0], monitor[3] - monitor[1]
    if size is None or monitor_width <= 0 or monitor_height <= 0:
        return FrameVerdict(None, REASON_UNREADABLE)
    scale_x, scale_y = size[0] / monitor_width, size[1] / monitor_height
    if abs(scale_x - scale_y) > MAX_ASPECT_MISMATCH * max(scale_x, scale_y):
        # The frame is not this monitor at its full extent; window places cannot be trusted.
        return FrameVerdict(None, REASON_UNPLACEABLE)
    boxes: list[Box] = []
    for rect in rects:
        visible = rect_intersection(rect, monitor)
        if visible is None:
            continue
        boxes.append(
            (
                int((visible[0] - monitor[0] - EDGE_MARGIN_SCREEN_PX) * scale_x),
                int((visible[1] - monitor[1] - EDGE_MARGIN_SCREEN_PX) * scale_y),
                int((visible[2] - monitor[0] + EDGE_MARGIN_SCREEN_PX) * scale_x + 1),
                int((visible[3] - monitor[1] + EDGE_MARGIN_SCREEN_PX) * scale_y + 1),
            )
        )
    if not boxes:
        return FrameVerdict(image_base64)
    masked = black_out(image_base64, boxes)
    if masked is None:
        return FrameVerdict(None, REASON_UNREADABLE)
    return FrameVerdict(masked, masked=len(boxes))


__all__ = [
    "FramePrivacyGuard",
    "FrameVerdict",
    "REASON_SHARED_EXCLUDED",
    "REASON_UNCHECKABLE",
    "REASON_UNPLACEABLE",
    "REASON_UNREADABLE",
]
