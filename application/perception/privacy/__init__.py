"""Privacy filtering, window inventory, cursor scoping, and log redaction for screen perception."""

from __future__ import annotations

from application.perception.privacy.capture_privacy import (
    CapturePrivacySettings,
    ShareSurface,
    ShareTarget,
    normalize_exclusion_rules,
    window_is_excluded,
)
from application.perception.privacy.cursor_scope import (
    ProbeScope,
    ScopedCursorProbe,
    focus_in_scope,
    resolve_probe_scope,
)
from application.perception.privacy.frame_privacy import (
    EDGE_MARGIN_SCREEN_PX,
    MAX_ASPECT_MISMATCH,
    REASON_SHARED_EXCLUDED,
    REASON_UNCHECKABLE,
    REASON_UNPLACEABLE,
    REASON_UNREADABLE,
    RECENT_WINDOW_MEMORY_SEC,
    FramePrivacyGuard,
    FrameVerdict,
)
from application.perception.privacy.log_redaction import text_fingerprint
from application.perception.privacy.window_inventory import (
    NullWindowInventory,
    Rect,
    WindowInfo,
    WindowInventory,
    create_default_window_inventory,
    find_window,
    rect_contains,
    rect_intersection,
)

__all__ = [
    "CapturePrivacySettings",
    "EDGE_MARGIN_SCREEN_PX",
    "FramePrivacyGuard",
    "FrameVerdict",
    "MAX_ASPECT_MISMATCH",
    "NullWindowInventory",
    "ProbeScope",
    "REASON_SHARED_EXCLUDED",
    "REASON_UNCHECKABLE",
    "REASON_UNPLACEABLE",
    "REASON_UNREADABLE",
    "RECENT_WINDOW_MEMORY_SEC",
    "Rect",
    "ScopedCursorProbe",
    "ShareSurface",
    "ShareTarget",
    "WindowInfo",
    "WindowInventory",
    "create_default_window_inventory",
    "find_window",
    "focus_in_scope",
    "normalize_exclusion_rules",
    "rect_contains",
    "rect_intersection",
    "resolve_probe_scope",
    "text_fingerprint",
    "window_is_excluded",
]
