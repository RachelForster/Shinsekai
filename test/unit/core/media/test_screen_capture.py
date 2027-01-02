from __future__ import annotations

import io
import sys
from types import SimpleNamespace

import pytest
from PIL import Image, ImageGrab

from application.media.capture_screen import capture_desktop_screen
from core.media import screen_capture as mod
from sdk.exception import AppError


def test_capture_screen_returns_png_bytes_and_converts_mode(monkeypatch) -> None:
    calls: list[dict[str, object]] = []
    source = Image.new("RGBA", (800, 400), (12, 34, 56, 200))

    def fake_grab(**kwargs):
        calls.append(kwargs)
        return source

    monkeypatch.setattr(ImageGrab, "grab", fake_grab)
    monkeypatch.setattr(mod, "_enable_windows_dpi_awareness", lambda: None)
    monkeypatch.setattr(mod, "_resolve_windows_monitor_bbox", lambda _point: (0, 0, 800, 400))

    result = mod.capture_screen(point=(250, 120))
    assert result.width == 800
    assert result.height == 400
    decoded = Image.open(io.BytesIO(result.png_bytes))
    assert decoded.format == "PNG"
    assert decoded.mode == "RGB"
    assert decoded.size == (800, 400)
    if sys.platform == "win32":
        assert calls == [{"bbox": (0, 0, 800, 400), "all_screens": True}]


def test_capture_screen_uses_explicit_bbox_and_downscales_oversized(monkeypatch) -> None:
    calls: list[dict[str, object]] = []
    large = Image.new("RGB", (5120, 2560), (20, 40, 60))

    def fake_grab(**kwargs):
        calls.append(kwargs)
        return large

    monkeypatch.setattr(ImageGrab, "grab", fake_grab)
    monkeypatch.setattr(mod, "_enable_windows_dpi_awareness", lambda: None)

    result = mod.capture_screen(
        bbox=mod.ScreenCaptureBounds(x=1920, y=0, width=2560, height=1440),
        max_side=2560,
    )
    assert result.width == 2560
    assert result.height == 1280
    decoded = Image.open(io.BytesIO(result.png_bytes))
    assert decoded.size == (2560, 1280)
    expected_bbox = (1920, 0, 4480, 1440)
    assert calls[0]["bbox"] == expected_bbox


def test_capture_screen_raises_structured_app_error_on_grab_failure(monkeypatch) -> None:
    def failing_grab(**_kwargs):
        raise OSError("screen grab failed")

    monkeypatch.setattr(ImageGrab, "grab", failing_grab)
    monkeypatch.setattr(mod, "_enable_windows_dpi_awareness", lambda: None)
    monkeypatch.setattr(mod, "_resolve_windows_monitor_bbox", lambda _point: None)

    with pytest.raises(AppError) as exc_info:
        mod.capture_screen()

    assert exc_info.value.error_code == "screen_capture_unavailable"
    assert exc_info.value.http_status == 501


def test_capture_desktop_screen_clamps_max_side_and_ignores_invalid_bbox(monkeypatch) -> None:
    recorded: list[SimpleNamespace] = []

    def fake_capture_screen(**kwargs):
        recorded.append(SimpleNamespace(**kwargs))
        return mod.CapturedScreen(png_bytes=b"png", width=256, height=144)

    monkeypatch.setattr("application.media.capture_screen.capture_screen", fake_capture_screen)

    capture_desktop_screen(
        bbox=mod.ScreenCaptureBounds(x=0, y=0, width=0, height=100),
        point=(10, 20),
        max_side=32,
    )
    assert recorded[0].bbox is None
    assert recorded[0].max_side == 256
    assert recorded[0].point == (10, 20)

    capture_desktop_screen(max_side=20000)
    assert recorded[1].max_side == 8192
