"""Stage layer slot contracts, validation, and normalization for plugins."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
import math
import re
from typing import Any, Literal

StageLayerSlot = Literal[
    "backdrop",
    "cg",
    "underlay",
    "scene",
    "midground",
    "dialog",
    "controls",
    "hud",
    "chrome",
    "drawer",
    "modal",
    "floating",
]

PluginAllowedStageSlot = Literal[
    "backdrop",
    "cg",
    "underlay",
    "scene",
    "midground",
    "hud",
    "floating",
]

STAGE_LAYER_SLOTS: frozenset[str] = frozenset(
    {
        "backdrop",
        "cg",
        "underlay",
        "scene",
        "midground",
        "dialog",
        "controls",
        "hud",
        "chrome",
        "drawer",
        "modal",
        "floating",
    }
)

PLUGIN_ALLOWED_STAGE_SLOTS: frozenset[str] = frozenset(
    {
        "backdrop",
        "cg",
        "underlay",
        "scene",
        "midground",
        "hud",
        "floating",
    }
)

PLUGIN_REPLACEABLE_LAYERS: frozenset[str] = frozenset(
    {
        "background",
        "cg",
        "ambient-back",
        "sprites",
        "ambient-front",
        "scrim",
        "reaction-bubble",
        "stats",
    }
)

STAGE_LAYER_POINTER_MODES: frozenset[str] = frozenset({"auto", "none"})
STAGE_LAYER_CHROME_MODES: frozenset[str] = frozenset({"auto", "bar", "pill", "none"})
STAGE_LAYER_DOCK_ANCHORS: frozenset[str] = frozenset(
    {
        "top-left",
        "top-right",
        "bottom-left",
        "bottom-right",
        "left",
        "right",
        "center",
    }
)

_CSS_DIMENSION_RE = re.compile(
    r"^(?:auto|\d+(?:\.\d+)?(?:px|%|vw|vh|svw|svh|rem|em))$",
    re.IGNORECASE,
)


def _normalize_slot(slot: object, *, strict: bool) -> str | None:
    if slot is None:
        return None
    cleaned = str(slot).strip().lower()
    if not cleaned:
        if strict:
            raise ValueError("stage layer slot cannot be empty")
        return None
    if cleaned not in PLUGIN_ALLOWED_STAGE_SLOTS:
        if strict:
            allowed = ", ".join(sorted(PLUGIN_ALLOWED_STAGE_SLOTS))
            raise ValueError(
                f"Unsupported plugin stage layer slot {cleaned!r}; allowed: {allowed}"
            )
        return None
    return cleaned


def _normalize_order(order: object, *, slot: str | None, strict: bool) -> int | None:
    if order is None:
        return None
    if isinstance(order, bool) or not isinstance(order, (int, float)):
        if strict:
            raise ValueError("stage layer order must be an integer")
        return None
    if isinstance(order, float) and (not math.isfinite(order) or not order.is_integer()):
        if strict:
            raise ValueError("stage layer order must be a finite integer")
        return None
    max_order = 79 if slot == "hud" else 99
    return max(0, min(int(order), max_order))


def _normalize_replaces(replaces: object, *, strict: bool) -> list[str] | None:
    if replaces is None:
        return None
    if isinstance(replaces, (str, bytes)) or not isinstance(replaces, Sequence):
        if strict:
            raise TypeError("stage layer replaces must be a sequence of layer IDs")
        return None
    normalized: list[str] = []
    seen: set[str] = set()
    for entry in replaces:
        item = str(entry or "").strip().lower()
        if not item:
            if strict:
                raise ValueError("stage layer replaces cannot contain empty layer IDs")
            continue
        if item not in PLUGIN_REPLACEABLE_LAYERS:
            if strict:
                allowed = ", ".join(sorted(PLUGIN_REPLACEABLE_LAYERS))
                raise ValueError(
                    f"Plugin stage layer cannot replace {item!r}; allowed: {allowed}"
                )
            continue
        if item not in seen:
            seen.add(item)
            normalized.append(item)
    return normalized


def _normalize_css_dim(value: object, *, label: str, strict: bool) -> str | None:
    if value is None:
        return None
    cleaned = str(value).strip()
    if not cleaned:
        return None
    if len(cleaned) <= 32 and _CSS_DIMENSION_RE.match(cleaned):
        return cleaned
    if strict:
        raise ValueError(f"Invalid stage layer region {label}: {cleaned!r}")
    return None


def _normalize_rect_number(
    value: object, *, label: str, minimum: float, strict: bool
) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        if strict:
            raise ValueError(f"stage layer region rect.{label} must be a number")
        return None
    num = float(value)
    if not math.isfinite(num) or num < minimum or num > 16384:
        if strict:
            raise ValueError(f"stage layer region rect.{label} is out of bounds")
        return None
    return num


def _normalize_region(region: object, *, strict: bool) -> dict[str, Any] | None:
    if region is None:
        return None
    if isinstance(region, str):
        kind = region.strip().lower()
        if kind in {"full", "safe"}:
            return {"kind": kind}
        if strict:
            raise ValueError(f"Unsupported stage layer region string: {region!r}")
        return None
    if not isinstance(region, Mapping):
        if strict:
            raise TypeError("stage layer region must be 'full', 'safe', or a mapping")
        return None
    kind = str(region.get("kind") or "").strip().lower()
    if kind in {"full", "safe"}:
        return {"kind": kind}
    if kind == "dock":
        anchor = str(region.get("anchor") or "").strip().lower()
        if anchor not in STAGE_LAYER_DOCK_ANCHORS:
            if strict:
                allowed = ", ".join(sorted(STAGE_LAYER_DOCK_ANCHORS))
                raise ValueError(
                    f"Unsupported dock anchor {anchor!r}; allowed: {allowed}"
                )
            return None
        out: dict[str, Any] = {"kind": "dock", "anchor": anchor}
        width = _normalize_css_dim(region.get("width"), label="width", strict=strict)
        height = _normalize_css_dim(region.get("height"), label="height", strict=strict)
        if width is not None:
            out["width"] = width
        if height is not None:
            out["height"] = height
        return out
    if kind == "rect":
        left = _normalize_rect_number(
            region.get("left"), label="left", minimum=0.0, strict=strict
        )
        top = _normalize_rect_number(
            region.get("top"), label="top", minimum=0.0, strict=strict
        )
        width = _normalize_rect_number(
            region.get("width"), label="width", minimum=1.0, strict=strict
        )
        height = _normalize_rect_number(
            region.get("height"), label="height", minimum=1.0, strict=strict
        )
        if None in (left, top, width, height):
            return None
        return {
            "kind": "rect",
            "left": left,
            "top": top,
            "width": width,
            "height": height,
        }
    if strict:
        raise ValueError(f"Unsupported stage layer region kind: {kind!r}")
    return None


def _normalize_choice(
    value: object, *, allowed: frozenset[str], label: str, strict: bool
) -> str | None:
    if value is None:
        return None
    cleaned = str(value).strip().lower()
    if cleaned not in allowed:
        if strict:
            raise ValueError(
                f"Unsupported stage layer {label} {cleaned!r}; allowed: {', '.join(sorted(allowed))}"
            )
        return None
    return cleaned


def _normalize_bool(value: object, *, label: str, strict: bool) -> bool | None:
    if value is None:
        return None
    if not isinstance(value, bool):
        if strict:
            raise TypeError(f"stage layer {label} must be a boolean")
        return None
    return value


def normalize_stage_layer_options(
    *,
    slot: object = None,
    order: object = None,
    replaces: object = None,
    pointer_mode: object = None,
    region: object = None,
    chrome: object = None,
    keep_mounted: object = None,
    opaque_surface: object = None,
    strict: bool = True,
) -> dict[str, Any]:
    """Validate and serialize optional stage layer placement fields to camelCase."""
    out: dict[str, Any] = {}
    clean_slot = _normalize_slot(slot, strict=strict)
    if clean_slot is not None:
        out["slot"] = clean_slot
    clean_order = _normalize_order(order, slot=clean_slot, strict=strict)
    if clean_order is not None:
        out["order"] = clean_order
    clean_replaces = _normalize_replaces(replaces, strict=strict)
    if clean_replaces is not None:
        out["replaces"] = clean_replaces
    clean_pointer = _normalize_choice(
        pointer_mode, allowed=STAGE_LAYER_POINTER_MODES, label="pointer_mode", strict=strict
    )
    if clean_pointer is not None:
        out["pointerMode"] = clean_pointer
    clean_region = _normalize_region(region, strict=strict)
    if clean_region is not None:
        out["region"] = clean_region
    clean_chrome = _normalize_choice(
        chrome, allowed=STAGE_LAYER_CHROME_MODES, label="chrome", strict=strict
    )
    if clean_chrome is not None:
        out["chrome"] = clean_chrome
    clean_keep = _normalize_bool(keep_mounted, label="keep_mounted", strict=strict)
    if clean_keep is not None:
        out["keepMounted"] = clean_keep
    clean_opaque = _normalize_bool(
        opaque_surface, label="opaque_surface", strict=strict
    )
    if clean_opaque is not None:
        out["opaqueSurface"] = clean_opaque
    return out


def extract_stage_layer_options(
    source: Mapping[str, Any], *, strict: bool = True
) -> dict[str, Any]:
    """Extract and normalize stage layer options from camelCase/snake_case mapping."""
    nested = source.get("stageLayer")
    if nested is None:
        nested = source.get("stage_layer")
    if nested is not None and not isinstance(nested, Mapping):
        if strict:
            raise TypeError("stageLayer must be a mapping")
        nested = None
    merged: dict[str, Any] = dict(nested) if isinstance(nested, Mapping) else {}
    for key in (
        "slot",
        "order",
        "replaces",
        "pointerMode",
        "pointer_mode",
        "region",
        "chrome",
        "keepMounted",
        "keep_mounted",
        "opaqueSurface",
        "opaque_surface",
    ):
        if key in source and source[key] is not None:
            merged[key] = source[key]
    return normalize_stage_layer_options(
        slot=merged.get("slot"),
        order=merged.get("order"),
        replaces=merged.get("replaces"),
        pointer_mode=merged.get("pointerMode", merged.get("pointer_mode")),
        region=merged.get("region"),
        chrome=merged.get("chrome"),
        keep_mounted=merged.get("keepMounted", merged.get("keep_mounted")),
        opaque_surface=merged.get("opaqueSurface", merged.get("opaque_surface")),
        strict=strict,
    )


__all__ = [
    "PLUGIN_ALLOWED_STAGE_SLOTS",
    "PLUGIN_REPLACEABLE_LAYERS",
    "PluginAllowedStageSlot",
    "STAGE_LAYER_CHROME_MODES",
    "STAGE_LAYER_DOCK_ANCHORS",
    "STAGE_LAYER_POINTER_MODES",
    "STAGE_LAYER_SLOTS",
    "StageLayerSlot",
    "extract_stage_layer_options",
    "normalize_stage_layer_options",
]
