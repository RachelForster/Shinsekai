"""Validation for a chat_ui theme's own decoration: pictures laid over the dialog, a picture for the
click-to-continue cursor, a line along the top of the input bar, and the ``panel`` block that
skins popovers, dialogs and phone pages."""

from __future__ import annotations

from typing import Any, Callable, Dict, List

DIALOG_ASSET_FIELDS = ("overlayImage", "overlayImage2", "ctcImage")
DECOR_EXTRA_PROPS: Dict[str, frozenset[str]] = {
    "dialog": frozenset({*DIALOG_ASSET_FIELDS, "overlayOpacity"}),
    "input": frozenset({"topLine"}),
}
OVERLAY_OPACITY_BOUNDS = (0.0, 1.0)

CopyCss = Callable[[Dict[str, Any], Dict[str, Any], str, List[str], str], None]
IsSafeAssetRef = Callable[[str], bool]


def validate_decor_extras(
    name: str,
    out: Dict[str, Any],
    block: Dict[str, Any],
    errors: List[str],
    is_safe_asset_ref: IsSafeAssetRef,
    copy_css: CopyCss,
) -> None:
    """Copy the decoration fields of ``tokens.<name>`` into ``out``."""
    if name == "dialog":
        for field in DIALOG_ASSET_FIELDS:
            if field not in block:
                continue
            value = block[field]
            if isinstance(value, str) and is_safe_asset_ref(value):
                out[field] = value
            else:
                errors.append(f"tokens.dialog.{field} 必须是主题目录内相对路径")
        if "overlayOpacity" in block:
            value = block["overlayOpacity"]
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                errors.append("tokens.dialog.overlayOpacity 必须是数字")
            else:
                low, high = OVERLAY_OPACITY_BOUNDS
                out["overlayOpacity"] = round(max(low, min(high, float(value))), 2)
    elif name == "input":
        copy_css(out, block, "topLine", errors, "tokens.input.topLine")
