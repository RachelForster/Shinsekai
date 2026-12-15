"""Black out regions of a shared frame before it is read or uploaded."""

from __future__ import annotations

import base64
import binascii
from collections.abc import Sequence
from io import BytesIO

Box = tuple[int, int, int, int]
_MAX_FRAME_BYTES = 24 * 1024 * 1024


def frame_size(image_base64: str) -> tuple[int, int] | None:
    """Return `(width, height)` of an encoded frame, or None when it cannot be decoded."""
    try:
        from PIL import Image

        data = base64.b64decode(image_base64, validate=False)
        if not data or len(data) > _MAX_FRAME_BYTES:
            return None
        with Image.open(BytesIO(data)) as image:
            return int(image.width), int(image.height)
    except (ImportError, OSError, ValueError, binascii.Error):
        return None


def black_out(image_base64: str, boxes: Sequence[Box], *, quality: int = 90) -> str | None:
    """Fill `boxes` (image pixels, right/bottom exclusive) with black and re-encode as JPEG.

    Returns None when the frame cannot be decoded, so the caller can drop it.
    """
    try:
        from PIL import Image, ImageDraw

        data = base64.b64decode(image_base64, validate=False)
        if not data or len(data) > _MAX_FRAME_BYTES:
            return None
        with Image.open(BytesIO(data)) as source:
            image = source.convert("RGB")
    except (ImportError, OSError, ValueError, binascii.Error):
        return None
    draw = ImageDraw.Draw(image)
    for left, top, right, bottom in boxes:
        left, top = max(0, int(left)), max(0, int(top))
        right, bottom = min(image.width, int(right)), min(image.height, int(bottom))
        if right > left and bottom > top:
            draw.rectangle((left, top, right - 1, bottom - 1), fill=(0, 0, 0))
    buffer = BytesIO()
    image.save(buffer, format="JPEG", quality=max(30, min(95, int(quality))))
    return base64.b64encode(buffer.getvalue()).decode("ascii")


__all__ = ["Box", "black_out", "frame_size"]
