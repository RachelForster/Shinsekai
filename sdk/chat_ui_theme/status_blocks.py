"""Validation for the stage status blocks of a chat_ui theme.

``topTools`` styles the top-right connection pill (transport label, state and its buttons), and
``status`` styles the status pills (reply, voice / audio, media, tool progress and notices),
including one accent colour per status kind, the ribbon shape both can take and the voice meter.
"""

from __future__ import annotations

from typing import Any, Callable, Dict, List

TOP_TOOLS_COLOR_FIELDS = ("labelColor", "buttonBackground", "buttonColor")
STATUS_ACCENT_FIELDS = ("accentColor", "voiceColor", "mediaColor", "toolColor", "systemColor", "errorColor")
STATUS_TEXT_SIZE_BOUNDS = (11, 20)
# How the runtime state line reads: neutral labels, or lines in the character's own voice.
STATUS_WORDINGS = ("plain", "character")
TOP_TOOLS_BLUR_BOUNDS = (0, 32)

CopyCss = Callable[[Dict[str, Any], Dict[str, Any], str, List[str], str], None]


def _clamped_int(value: Any, bounds: tuple[int, int], errors: List[str], path: str) -> int | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        errors.append(f"{path} 必须是数字")
        return None
    lo, hi = bounds
    return max(lo, min(hi, int(value)))


def validate_top_tools_extras(out: Dict[str, Any], block: Dict[str, Any], errors: List[str], copy_css: CopyCss) -> None:
    for field_name in TOP_TOOLS_COLOR_FIELDS:
        copy_css(out, block, field_name, errors, f"tokens.topTools.{field_name}")
    if "backdropBlurPx" in block:
        val = _clamped_int(block["backdropBlurPx"], TOP_TOOLS_BLUR_BOUNDS, errors, "tokens.topTools.backdropBlurPx")
        if val is not None:
            out["backdropBlurPx"] = val


def validate_status_extras(out: Dict[str, Any], block: Dict[str, Any], errors: List[str], copy_css: CopyCss) -> None:
    for field_name in STATUS_ACCENT_FIELDS:
        copy_css(out, block, field_name, errors, f"tokens.status.{field_name}")
    if "textSizePx" in block:
        val = _clamped_int(block["textSizePx"], STATUS_TEXT_SIZE_BOUNDS, errors, "tokens.status.textSizePx")
        if val is not None:
            out["textSizePx"] = val
    if "flow" in block:
        if isinstance(block["flow"], bool):
            out["flow"] = block["flow"]
        else:
            errors.append("tokens.status.flow 必须是布尔值")
    for field_name in ("ribbon", "voiceMeter"):
        if field_name not in block:
            continue
        if isinstance(block[field_name], bool):
            out[field_name] = block[field_name]
        else:
            errors.append(f"tokens.status.{field_name} 必须是布尔值")
    if "wording" in block:
        if block["wording"] in STATUS_WORDINGS:
            out["wording"] = block["wording"]
        else:
            errors.append(f"tokens.status.wording 必须是 {' / '.join(STATUS_WORDINGS)} 之一")
