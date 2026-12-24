"""Direct desktop screen capture use case for frontend screenshot overlays."""

from __future__ import annotations

from core.media.screen_capture import (
    CapturedScreen,
    ScreenCaptureBounds,
    capture_screen,
)

_MIN_MAX_SIDE = 256
_MAX_MAX_SIDE = 8192


def capture_desktop_screen(
    *,
    bbox: ScreenCaptureBounds | None = None,
    point: tuple[int, int] | None = None,
    all_screens: bool = False,
    max_side: int = 4096,
) -> CapturedScreen:
    """Capture a monitor or virtual screen image with bounded output dimensions."""
    clamped_max_side = max(_MIN_MAX_SIDE, min(_MAX_MAX_SIDE, int(max_side)))
    valid_bbox = (
        bbox
        if bbox is not None and bbox.width > 0 and bbox.height > 0
        else None
    )
    return capture_screen(
        bbox=valid_bbox,
        point=point,
        all_screens=bool(all_screens),
        max_side=clamped_max_side,
    )


__all__ = [
    "CapturedScreen",
    "ScreenCaptureBounds",
    "capture_desktop_screen",
]
