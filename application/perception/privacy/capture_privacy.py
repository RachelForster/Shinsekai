"""Privacy settings and the shared-surface description used to bound screen perception."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
import re
from typing import Any, Literal

from application.perception.privacy.window_inventory import WindowInfo

ShareSurface = Literal["monitor", "window", "browser", "unknown"]
_SURFACES: frozenset[str] = frozenset({"monitor", "window", "browser"})
_MAX_RULES = 64
_MAX_RULE_CHARS = 128
_MIN_TITLE_RULE_CHARS = 2
_RULE_SPLIT_RE = re.compile(r"[\r\n]+")


def normalize_exclusion_rules(raw: Any) -> tuple[str, ...]:
    """Return deduplicated, case-folded program or title rules from a list or a text block."""
    if isinstance(raw, str):
        items: Iterable[Any] = _RULE_SPLIT_RE.split(raw)
    elif isinstance(raw, Iterable) and not isinstance(raw, (bytes, Mapping)):
        items = raw
    else:
        return ()
    rules: list[str] = []
    for item in items:
        rule = str(item or "").strip().casefold()[:_MAX_RULE_CHARS]
        if rule and rule not in rules:
            rules.append(rule)
        if len(rules) >= _MAX_RULES:
            break
    return tuple(rules)


@dataclass(frozen=True, slots=True)
class CapturePrivacySettings:
    """User choices that limit what screen perception may read."""

    cursor_reading_enabled: bool = False
    excluded_windows: tuple[str, ...] = ()

    @classmethod
    def from_api_config(cls, api_config: Any) -> "CapturePrivacySettings":
        if api_config is None:
            return cls()
        return cls(
            cursor_reading_enabled=getattr(api_config, "perception_cursor_reading_enabled", False) is True,
            excluded_windows=normalize_exclusion_rules(
                getattr(api_config, "perception_excluded_windows", ())
            ),
        )


def window_is_excluded(window: WindowInfo, rules: tuple[str, ...]) -> bool:
    """Match a rule against the program file name (with or without `.exe`) or the window title."""
    if not rules:
        return False
    exe = window.exe_name.strip().casefold()
    stem = exe[:-4] if exe.endswith(".exe") else exe
    title = window.title.casefold()
    for rule in rules:
        if exe and rule in (exe, stem):
            return True
        if len(rule) >= _MIN_TITLE_RULE_CHARS and rule in title:
            return True
    return False


@dataclass(frozen=True, slots=True)
class ShareTarget:
    """What the user shared, as reported by the capture page and stamped by the bridge."""

    surface: ShareSurface = "unknown"
    window_handle: int | None = None
    local_desktop: bool = False

    @classmethod
    def from_payload(cls, payload: Mapping[str, Any]) -> "ShareTarget | None":
        """Build a target from an ingest payload; None when it carries no share description."""
        if "shareSurface" not in payload:
            return None
        raw_surface = str(payload.get("shareSurface") or "").strip().lower()
        surface: ShareSurface = raw_surface if raw_surface in _SURFACES else "unknown"  # type: ignore[assignment]
        raw_handle = payload.get("shareWindowHandle")
        handle = (
            raw_handle
            if surface == "window" and type(raw_handle) is int and 0 < raw_handle < 2**63
            else None
        )
        return cls(
            surface=surface,
            window_handle=handle,
            local_desktop=payload.get("localDesktop") is True,
        )


__all__ = [
    "CapturePrivacySettings",
    "ShareSurface",
    "ShareTarget",
    "normalize_exclusion_rules",
    "window_is_excluded",
]
