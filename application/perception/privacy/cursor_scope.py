"""Bind cursor and selection reading to the surface the user actually shared.

The cursor probe reads the local desktop directly (UI Automation selection and screen grabs),
not the shared stream. It may only do so when the code can prove the focused window is part
of the shared surface:

- a shared window: the focused window and the window under the pointer are that window,
  and grabs stay inside its frame and away from windows stacked above it;
- a shared screen: only on a single-monitor desktop (the shared monitor is then the whole
  desktop), the focused window is the one under the pointer and is not excluded;
- a browser tab, an unknown surface, a remote page or no window inventory: never.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from application.perception.privacy.capture_privacy import ShareTarget, window_is_excluded
from application.perception.cursor_reader import CursorPatch, CursorProbe, CursorSample
from application.perception.privacy.window_inventory import (
    Rect,
    WindowInventory,
    find_window,
    rect_contains,
    rect_intersection,
)


@dataclass(frozen=True, slots=True)
class ProbeScope:
    """Where local reads are allowed: inside `bounds`, never touching `blocked`."""

    bounds: Rect
    shared_handle: int | None
    blocked: tuple[Rect, ...] = ()


def resolve_probe_scope(
    target: ShareTarget | None,
    inventory: WindowInventory,
    rules: tuple[str, ...],
) -> ProbeScope | None:
    """Return the readable scope for the current share, or None when it cannot be proven."""
    if target is None or not target.local_desktop or not inventory.available():
        return None
    windows = inventory.windows()
    excluded = tuple(
        window.rect for window in windows if not window.minimized and window_is_excluded(window, rules)
    )
    if target.surface == "window" and target.window_handle:
        index = next(
            (i for i, window in enumerate(windows) if window.handle == target.window_handle), None
        )
        if index is None:
            return None
        shared = windows[index]
        if shared.minimized or window_is_excluded(shared, rules):
            return None
        stacked_above = tuple(
            window.rect
            for window in windows[:index]
            if not (window.is_self or window.click_through or window.minimized)
        )
        return ProbeScope(bounds=shared.rect, shared_handle=shared.handle, blocked=excluded + stacked_above)
    if target.surface == "monitor":
        monitors = inventory.monitors()
        if len(monitors) != 1:
            return None
        return ProbeScope(bounds=monitors[0], shared_handle=None, blocked=excluded)
    return None


def focus_in_scope(
    scope: ProbeScope,
    inventory: WindowInventory,
    rules: tuple[str, ...],
    x: int,
    y: int,
) -> bool:
    """True when the focused window owns the point and belongs to the shared surface."""
    if not rect_contains(scope.bounds, x, y):
        return False
    focused = inventory.foreground_handle()
    if not focused or inventory.root_handle_at(x, y) != focused:
        return False
    if scope.shared_handle is not None:
        return focused == scope.shared_handle
    window = find_window(inventory.windows(), focused)
    return (
        window is not None
        and not window.minimized
        and not window.is_self
        and not window_is_excluded(window, rules)
    )


class ScopedCursorProbe:
    """Cursor probe wrapper that re-checks the share binding right before every local read."""

    def __init__(
        self,
        probe: CursorProbe,
        *,
        target: ShareTarget | None,
        inventory: WindowInventory,
        rules: tuple[str, ...],
    ) -> None:
        self._probe = probe
        self._target = target
        self._inventory = inventory
        self._rules = rules

    def prepare_thread(self) -> None:
        self._probe.prepare_thread()

    def sample(self) -> CursorSample | None:
        return self._probe.sample()

    def close(self) -> None:
        """The wrapped probe belongs to the coordinator, which closes it."""

    def _scope_at(self, x: int, y: int) -> ProbeScope | None:
        scope = resolve_probe_scope(self._target, self._inventory, self._rules)
        if scope is None or not focus_in_scope(scope, self._inventory, self._rules, x, y):
            return None
        return scope

    def read_selected_text(self, x: int, y: int) -> str:
        if self._scope_at(x, y) is None:
            return ""
        return self._probe.read_selected_text(x, y)

    def capture_patch(
        self,
        bbox: tuple[int, int, int, int],
        *,
        mode: Literal["cursor", "full"] = "cursor",
        captured_at: float | None = None,
    ) -> CursorPatch | None:
        center_x = (bbox[0] + bbox[2]) // 2
        center_y = (bbox[1] + bbox[3]) // 2
        scope = self._scope_at(center_x, center_y)
        if scope is None:
            return None
        clipped = rect_intersection(bbox, scope.bounds)
        if clipped is None or any(rect_intersection(clipped, rect) for rect in scope.blocked):
            return None
        return self._probe.capture_patch(clipped, mode=mode, captured_at=captured_at)


__all__ = ["ProbeScope", "ScopedCursorProbe", "focus_in_scope", "resolve_probe_scope"]
