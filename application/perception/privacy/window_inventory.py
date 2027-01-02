"""Desktop window inventory boundary used to keep screen perception inside the shared surface.

Rectangles are `(left, top, right, bottom)` in physical screen pixels, the same space
`GetCursorPos` and the cursor probe's screen grabs use.
"""

from __future__ import annotations

from dataclasses import dataclass
import sys
from typing import Protocol

Rect = tuple[int, int, int, int]


@dataclass(frozen=True, slots=True)
class WindowInfo:
    """One visible top-level window; `windows()` lists them from the top of the z-order down."""

    handle: int
    exe_name: str
    title: str
    rect: Rect
    minimized: bool = False
    click_through: bool = False
    is_self: bool = False


class WindowInventory(Protocol):
    """Read-only view of the local desktop's top-level windows and monitors."""

    def available(self) -> bool: ...
    def windows(self) -> tuple[WindowInfo, ...]: ...
    def foreground_handle(self) -> int: ...
    def root_handle_at(self, x: int, y: int) -> int: ...
    def monitors(self) -> tuple[Rect, ...]: ...


class NullWindowInventory:
    """Inventory for platforms where windows cannot be listed: nothing can be proven."""

    def available(self) -> bool:
        return False

    def windows(self) -> tuple[WindowInfo, ...]:
        return ()

    def foreground_handle(self) -> int:
        return 0

    def root_handle_at(self, x: int, y: int) -> int:
        return 0

    def monitors(self) -> tuple[Rect, ...]:
        return ()


def rect_intersection(first: Rect, second: Rect) -> Rect | None:
    left, top = max(first[0], second[0]), max(first[1], second[1])
    right, bottom = min(first[2], second[2]), min(first[3], second[3])
    if right <= left or bottom <= top:
        return None
    return (left, top, right, bottom)


def rect_contains(rect: Rect, x: int, y: int) -> bool:
    return rect[0] <= x < rect[2] and rect[1] <= y < rect[3]


def find_window(windows: tuple[WindowInfo, ...], handle: int) -> WindowInfo | None:
    return next((window for window in windows if window.handle == handle), None)


def create_default_window_inventory() -> WindowInventory:
    """Return the Windows inventory on Windows and a null inventory elsewhere."""
    if sys.platform == "win32":
        try:
            from application.perception.privacy.windows_window_inventory import WindowsWindowInventory

            return WindowsWindowInventory()
        except Exception:
            return NullWindowInventory()
    return NullWindowInventory()


__all__ = [
    "NullWindowInventory",
    "Rect",
    "WindowInfo",
    "WindowInventory",
    "create_default_window_inventory",
    "find_window",
    "rect_contains",
    "rect_intersection",
]
