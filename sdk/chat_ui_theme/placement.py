"""Validation for where a chat_ui theme puts each element and how the element arrives.

Every element block (``dialog``, ``name``, ``options``, ``input``, ``toolbar``, ``topTools``,
``status``) accepts ``dock`` (nine-grid anchor and a px offset) and ``motion`` (entrance style,
duration and distance). ``tokens.tiers`` repeats those blocks per stage size, laid over the theme's
own while the stage is that size.
"""

from __future__ import annotations

from typing import Any, Callable, Dict, List

ELEMENT_BLOCKS = frozenset({"dialog", "name", "options", "input", "toolbar", "topTools", "status"})
PLACEMENT_FIELDS = frozenset({"dock", "motion"})
TIER_KEYS = ("roomy", "standard", "compact", "tiny", "phone")
ANCHORS = frozenset(
    {"top-left", "top", "top-right", "left", "center", "right", "bottom-left", "bottom", "bottom-right"}
)
ENTER_STYLES = frozenset({"edge", "fade", "none"})
OFFSET_BOUNDS = (-600, 600)
DURATION_BOUNDS = (0, 800)
DISTANCE_BOUNDS = (0, 64)

ValidateBlocks = Callable[[Dict[str, Any], Dict[str, Any], List[str]], None]


def _clamped_int(value: Any, bounds: tuple[int, int], errors: List[str], path: str) -> int | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        errors.append(f"{path} 必须是数字")
        return None
    return max(bounds[0], min(bounds[1], int(round(value))))


def _validate_layout(value: Dict[str, Any], errors: List[str], path: str) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for key, item in value.items():
        if key == "anchor":
            if isinstance(item, str) and item in ANCHORS:
                out[key] = item
            else:
                errors.append(f"{path}.anchor 必须是 {sorted(ANCHORS)} 之一")
        elif key in {"offsetX", "offsetY"}:
            number = _clamped_int(item, OFFSET_BOUNDS, errors, f"{path}.{key}")
            if number is not None:
                out[key] = number
        else:
            errors.append(f"{path}.{key} 不是规范允许的字段")
    return out


def _validate_motion(value: Dict[str, Any], errors: List[str], path: str) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for key, item in value.items():
        if key == "enter":
            if isinstance(item, str) and item in ENTER_STYLES:
                out[key] = item
            else:
                errors.append(f"{path}.enter 必须是 {sorted(ENTER_STYLES)} 之一")
        elif key in {"durationMs", "distancePx"}:
            bounds = DURATION_BOUNDS if key == "durationMs" else DISTANCE_BOUNDS
            number = _clamped_int(item, bounds, errors, f"{path}.{key}")
            if number is not None:
                out[key] = number
        else:
            errors.append(f"{path}.{key} 不是规范允许的字段")
    return out


def validate_placement_field(out: Dict[str, Any], block: str, key: str, value: Any, errors: List[str]) -> None:
    """Validate ``tokens.<block>.dock`` or ``.motion`` into ``out``."""
    path = f"tokens.{block}.{key}"
    if not isinstance(value, dict):
        errors.append(f"{path} 必须是对象")
        return
    out[key] = _validate_layout(value, errors, path) if key == "dock" else _validate_motion(value, errors, path)


def validate_tiers(raw: Any, errors: List[str], validate_blocks: ValidateBlocks) -> Dict[str, Any]:
    """Validate ``tokens.tiers``: per stage size, the same blocks a theme has at its top level."""
    out: Dict[str, Any] = {}
    if not isinstance(raw, dict):
        errors.append("tokens.tiers 必须是对象")
        return out
    for tier, blocks in raw.items():
        if tier not in TIER_KEYS:
            errors.append(f"tokens.tiers.{tier} 不是规范允许的档位（允许：{list(TIER_KEYS)}）")
            continue
        if not isinstance(blocks, dict):
            errors.append(f"tokens.tiers.{tier} 必须是对象")
            continue
        for block_name in blocks:
            if block_name not in ELEMENT_BLOCKS and block_name not in {"global", "send", "panel"}:
                errors.append(f"tokens.tiers.{tier}.{block_name} 不能按档位覆盖")
        tier_errors: List[str] = []
        normalized: Dict[str, Any] = {}
        validate_blocks(blocks, normalized, tier_errors)
        errors.extend(f"tokens.tiers.{tier}: {message}" for message in tier_errors)
        if normalized:
            out[tier] = normalized
    return out
