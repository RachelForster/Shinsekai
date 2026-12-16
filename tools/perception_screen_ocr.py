"""Read text from a shared frame on the CPU, most useful lines first and within a time limit."""

from __future__ import annotations

import os
import time
from typing import Any

from PIL import Image

from core.perception.models import ScreenOcrScope
from core.perception.page_text import PAGE_TEXT_MAX_CHARS
from tools.perception_subtitles import (
    in_subtitle_area,
    is_text_page,
    select_cursor_text,
    select_screen_text,
    select_subtitles,
)

# The size the client sends. Shrinking it again makes normal interface text unreadable.
OCR_FRAME_MAX_SIDE = 1280
# A crowded page on a busy computer returns what was read so far instead of timing out.
_READ_BUDGET_SEC = 3.5
_CURSOR_LINE_COUNT = 12


def _thread_count() -> int:
    return max(2, min(6, (os.cpu_count() or 4) // 4))


def _bounds(box: Any) -> tuple[float, float, float, float]:
    xs, ys = zip(*box)
    return float(min(xs)), float(min(ys)), float(max(xs)), float(max(ys))


def _box_width(box: Any) -> float:
    left, _top, right, _bottom = _bounds(box)
    return right - left


class ScreenOcr:
    """Find every text line first, then read only the lines that the scope needs."""

    def __init__(self) -> None:
        self._engine: Any = None
        self._unavailable = False
        self._warned = False

    def warm_up(self) -> None:
        """Run both models once; the first run of each costs seconds."""
        if self._ensure_engine():
            self._engine(Image.new("RGB", (640, 400)), use_det=True, use_cls=False, use_rec=False)
            self._engine(Image.new("RGB", (320, 48)), use_det=False, use_cls=False, use_rec=True)

    def recognize(self, image: Image.Image, scope: ScreenOcrScope = ScreenOcrScope()) -> str:
        if not self._ensure_engine():
            return ""
        image.thumbnail((OCR_FRAME_MAX_SIDE, OCR_FRAME_MAX_SIDE), Image.Resampling.LANCZOS)
        if scope.region is not None:
            x, y, width, height = scope.region
            left, top = round(x * image.width), round(y * image.height)
            right, bottom = round((x + width) * image.width), round((y + height) * image.height)
            if right <= left or bottom <= top:
                return ""
            image = image.crop((left, top, right, bottom))
        try:
            text = self._read(image, scope.mode)
        except Exception as exc:
            if not self._warned:
                print(f"[perception-server] RapidOCR frame failed: {exc}")
                self._warned = True
            return ""
        self._warned = False
        return text

    def _ensure_engine(self) -> bool:
        if self._unavailable:
            return False
        if self._engine is None:
            try:
                from rapidocr_onnxruntime import RapidOCR

                self._engine = RapidOCR(intra_op_num_threads=_thread_count(), inter_op_num_threads=1)
                print("[perception-server] RapidOCR ready (CPU)")
            except Exception as exc:
                self._unavailable = True
                print(f"[perception-server] RapidOCR unavailable: {exc}")
        return not self._unavailable

    def _read(self, image: Image.Image, mode: str) -> str:
        found, _ = self._engine(image, use_det=True, use_cls=False, use_rec=False)
        boxes = list(found or ())
        size = {"width": image.width, "height": image.height}
        if mode == "auto":
            mode = "full" if is_text_page(boxes, **size) else "bottom"
        if mode == "bottom":
            return select_subtitles(self._read_lines(image, [b for b in boxes if in_subtitle_area(b, **size)]), **size)
        if mode == "cursor":
            center_x, center_y = image.width / 2, image.height / 2

            def distance(box: Any) -> float:
                left, top, right, bottom = _bounds(box)
                dx = max(left - center_x, 0.0, center_x - right) / image.width
                dy = max(top - center_y, 0.0, center_y - bottom) / image.height
                return 0.75 * dy + 0.25 * dx

            nearest = sorted(boxes, key=distance)[:_CURSOR_LINE_COUNT]
            return select_cursor_text(self._read_lines(image, nearest), **size)
        # Body text is wide, menu labels are narrow.
        return select_screen_text(self._read_lines(image, sorted(boxes, key=_box_width, reverse=True)))

    def _read_lines(self, image: Image.Image, boxes: list[Any]) -> list[tuple[Any, str, float]]:
        deadline = time.monotonic() + _READ_BUDGET_SEC
        rows: list[tuple[Any, str, float]] = []
        chars = 0
        for box in boxes:
            if chars >= PAGE_TEXT_MAX_CHARS or time.monotonic() >= deadline:
                break
            left, top, right, bottom = _bounds(box)
            line = image.crop((max(0, int(left) - 1), max(0, int(top) - 1), int(right) + 2, int(bottom) + 2))
            # One line at a time is several times faster than a batch, which pads every line to the widest.
            read, _ = self._engine(line, use_det=False, use_cls=False, use_rec=True)
            if read:
                text, confidence = str(read[0][0]), float(read[0][1])
                rows.append((box, text, confidence))
                chars += len(text) if confidence >= 0.65 else 0
        return rows
