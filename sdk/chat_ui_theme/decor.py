"""Validation for a chat_ui theme's own decoration: pictures laid over the dialog, a picture for the
click-to-continue cursor, the speaker's face at the dialog's lower left, a line along the top of the
input bar, how the toolbar's caption row looks, and the ``panel`` block that skins every window the
stage opens: popovers, dialogs, phone pages, the usage panel, task cards and stat cards."""

from __future__ import annotations

from typing import Any, Callable, Dict, List

DIALOG_ASSET_FIELDS = ("overlayImage", "overlayImage2", "ctcImage")
# Title bar, accent and inner controls of a panel (frontend: resolveLayout.ts, PANEL_FIELDS).
PANEL_CSS_FIELDS = (
    "accentColor",
    "headerBackground",
    "headerColor",
    "titleFontFamily",
    "controlBackground",
    "controlRadius",
)
DECOR_EXTRA_PROPS: Dict[str, frozenset[str]] = {
    "dialog": frozenset({*DIALOG_ASSET_FIELDS, "overlayOpacity", "speakerPortrait"}),
    "input": frozenset({"topLine", "fieldStyle", "lineColor"}),
    "toolbar": frozenset({"captionAlign", "captionSizePx", "captionGlow"}),
    "status": frozenset({"ribbonEmblem"}),
    "panel": frozenset(PANEL_CSS_FIELDS),
}
CAPTION_SIZE_BOUNDS = (11, 20)
INPUT_FIELD_STYLES = ("box", "line", "soft", "script")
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
        if "speakerPortrait" in block:
            if isinstance(block["speakerPortrait"], bool):
                out["speakerPortrait"] = block["speakerPortrait"]
            else:
                errors.append("tokens.dialog.speakerPortrait 必须是布尔值")
    elif name == "input":
        copy_css(out, block, "topLine", errors, "tokens.input.topLine")
        copy_css(out, block, "lineColor", errors, "tokens.input.lineColor")
        if "fieldStyle" in block:
            if block["fieldStyle"] in INPUT_FIELD_STYLES:
                out["fieldStyle"] = block["fieldStyle"]
            else:
                errors.append(f"tokens.input.fieldStyle 必须是 {'、'.join(INPUT_FIELD_STYLES)} 之一")
    elif name == "status" and "ribbonEmblem" in block:
        value = block["ribbonEmblem"]
        if isinstance(value, str) and is_safe_asset_ref(value):
            out["ribbonEmblem"] = value
        else:
            errors.append("tokens.status.ribbonEmblem 必须是主题目录内相对路径")
    elif name == "toolbar":
        _validate_toolbar_captions(out, block, errors, copy_css)
    elif name == "panel":
        for field in PANEL_CSS_FIELDS:
            copy_css(out, block, field, errors, f"tokens.panel.{field}")


def _validate_toolbar_captions(out: Dict[str, Any], block: Dict[str, Any], errors: List[str], copy_css: CopyCss) -> None:
    if "captionAlign" in block:
        if block["captionAlign"] in ("center", "end"):
            out["captionAlign"] = block["captionAlign"]
        else:
            errors.append("tokens.toolbar.captionAlign 必须是 center 或 end")
    if "captionSizePx" in block:
        value = block["captionSizePx"]
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            errors.append("tokens.toolbar.captionSizePx 必须是数字")
        else:
            low, high = CAPTION_SIZE_BOUNDS
            out["captionSizePx"] = max(low, min(high, round(float(value))))
    copy_css(out, block, "captionGlow", errors, "tokens.toolbar.captionGlow")
