"""Manifest and theme directory validation helpers."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

from .decor import DECOR_EXTRA_PROPS, validate_decor_extras
from .schema import (
    ALLOWED_TOKEN_BLOCKS,
    ALLOWED_VISUAL_PROPS,
    CHAT_THEME_SCHEMA,
    EXTRA_BLOCK_PROPS,
    FRAME_TOKEN_BLOCKS,
    FRAME_VISUAL_PROPS,
    MANIFEST_NAME,
    NUMERIC_BOUNDS,
    ThemeValidationResult,
)
from .placement import ELEMENT_BLOCKS, PLACEMENT_FIELDS, validate_placement_field, validate_tiers
from .status_blocks import validate_status_extras, validate_top_tools_extras

_FORBIDDEN_VALUE = re.compile(
    r"(?i)\b(width|height|min-width|max-width|min-height|max-height|"
    r"position|left|right|top|bottom|font-size)\s*:"
)
_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")


def slugify_theme_id(value: str) -> str:
    """把任意字符串规整成合法主题 id。"""
    slug = re.sub(r"[^a-z0-9_-]+", "-", str(value or "").strip().lower()).strip("-")
    return slug[:64] or "theme"


def _is_safe_asset_ref(value: str) -> bool:
    """资源引用必须是沙箱内相对路径。"""
    if not value or not isinstance(value, str):
        return False
    if re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:", value):
        return False
    if value.startswith("/") or value.startswith("\\"):
        return False
    parts = Path(value.replace("\\", "/")).parts
    return ".." not in parts


def _is_safe_css_value(value: str) -> bool:
    """字符串 CSS 值不得包含禁用声明、花括号/分号注入或 url()。"""
    if not isinstance(value, str):
        return False
    if "{" in value or "}" in value or ";" in value:
        return False
    if re.search(r"(?i)url\s*\(", value):
        return False
    if _FORBIDDEN_VALUE.search(value):
        return False
    return True


def _clamp_numeric(field_name: str, value: Any, errors: List[str], path: str) -> Optional[int]:
    if isinstance(value, bool):
        errors.append(f"{path} 必须是数字")
        return None
    try:
        num = int(value)
    except (TypeError, ValueError):
        errors.append(f"{path} 必须是数字")
        return None
    lo, hi = NUMERIC_BOUNDS.get(field_name, (None, None))
    if lo is not None:
        num = max(int(lo), min(int(hi), num))
    return num


def _clamp_number(
    field_name: str,
    value: Any,
    errors: List[str],
    path: str,
    *,
    precision: int = 2,
) -> Optional[float]:
    if isinstance(value, bool):
        errors.append(f"{path} 必须是数字")
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        errors.append(f"{path} 必须是数字")
        return None
    lo, hi = NUMERIC_BOUNDS.get(field_name, (None, None))
    if lo is not None:
        num = max(float(lo), min(float(hi), num))
    return round(num, precision)


def _clamp_nine_slice(field_name: str, value: Any, errors: List[str], path: str) -> Optional[int | List[int]]:
    if not isinstance(value, list):
        return _clamp_numeric(field_name, value, errors, path)
    if len(value) != 4:
        errors.append(f"{path} 必须是数字或包含 4 个数字的数组（上、右、下、左）")
        return None
    normalized: List[int] = []
    for index, item in enumerate(value):
        next_value = _clamp_numeric(field_name, item, errors, f"{path}[{index}]")
        if next_value is None:
            return None
        normalized.append(next_value)
    return normalized


def _validate_enum(value: Any, allowed: frozenset[str], errors: List[str], path: str) -> Optional[str]:
    if isinstance(value, str) and value in allowed:
        return value
    errors.append(f"{path} 必须是 {sorted(allowed)} 之一")
    return None


def _copy_numeric_fields(
    out: Dict[str, Any], block: Dict[str, Any], fields: Iterable[str], errors: List[str], path_prefix: str
) -> None:
    for field_name in fields:
        if field_name not in block:
            continue
        val = _clamp_numeric(field_name, block[field_name], errors, f"{path_prefix}.{field_name}")
        if val is not None:
            out[field_name] = val


def _copy_number_fields(
    out: Dict[str, Any],
    block: Dict[str, Any],
    fields: Iterable[str],
    errors: List[str],
    path_prefix: str,
    *,
    precision: int = 2,
) -> None:
    for field_name in fields:
        if field_name not in block:
            continue
        val = _clamp_number(field_name, block[field_name], errors, f"{path_prefix}.{field_name}", precision=precision)
        if val is not None:
            out[field_name] = val


def _copy_safe_css_field(out: Dict[str, Any], block: Dict[str, Any], field_name: str, errors: List[str], path: str) -> None:
    if field_name not in block:
        return
    value = block[field_name]
    if isinstance(value, str) and _is_safe_css_value(value):
        out[field_name] = value
    else:
        errors.append(f"{path} 非法")


def _validate_visual_block(
    name: str,
    block: Any,
    errors: List[str],
    allowed_extra: frozenset[str],
    allow_frame: bool = False,
) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    if not isinstance(block, dict):
        errors.append(f"tokens.{name} 必须是对象")
        return out
    allowed_visual_props = ALLOWED_VISUAL_PROPS | FRAME_VISUAL_PROPS if allow_frame else ALLOWED_VISUAL_PROPS
    for key, value in block.items():
        if key in allowed_visual_props:
            if key in {"backgroundImage", "frameImage"}:
                if isinstance(value, str) and _is_safe_asset_ref(value):
                    out[key] = value
                else:
                    errors.append(f"tokens.{name}.{key} 必须是主题目录内相对路径")
            elif key == "padding":
                out[key] = _clamp_numeric("padding", value, errors, f"tokens.{name}.padding")
            elif key in {"backgroundSlice", "frameSlice"}:
                out[key] = _clamp_nine_slice(key, value, errors, f"tokens.{name}.{key}")
            elif key in {"frameWidthPx", "frameOutsetPx"}:
                out[key] = _clamp_numeric(key, value, errors, f"tokens.{name}.{key}")
            elif isinstance(value, str) and _is_safe_css_value(value):
                out[key] = value
            else:
                errors.append(f"tokens.{name}.{key} 值非法或包含禁用声明: {value!r}")
        elif key in PLACEMENT_FIELDS and name in ELEMENT_BLOCKS:
            validate_placement_field(out, name, key, value, errors)
        elif key not in allowed_extra:
            errors.append(f"tokens.{name}.{key} 不是规范允许的字段")
    return out


def _validate_global_block(raw_global: Any, errors: List[str]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    if not isinstance(raw_global, dict):
        errors.append("tokens.global 必须是对象")
        return out
    for key, value in raw_global.items():
        if key in {"themeColor", "fontFamily", "surfaceColor"}:
            if isinstance(value, str) and _is_safe_css_value(value):
                out[key] = value
            else:
                errors.append(f"tokens.global.{key} 非法")
        elif key == "scrimOpacity":
            val = _clamp_number("scrimOpacity", value, errors, "tokens.global.scrimOpacity")
            if val is not None:
                out["scrimOpacity"] = val
        else:
            errors.append(f"tokens.global.{key} 非法")
    return out


def _validate_fonts_block(raw_fonts: Any, errors: List[str]) -> List[Dict[str, Any]]:
    fonts_out: List[Dict[str, Any]] = []
    if not isinstance(raw_fonts, list):
        errors.append("tokens.fonts 必须是数组")
        return fonts_out
    for i, fnt in enumerate(raw_fonts):
        if not isinstance(fnt, dict) or "family" not in fnt or "src" not in fnt:
            errors.append(f"tokens.fonts[{i}] 需含 family 与 src")
            continue
        if not _is_safe_asset_ref(str(fnt.get("src"))):
            errors.append(f"tokens.fonts[{i}].src 必须是主题目录内相对路径")
            continue
        fonts_out.append({k: fnt[k] for k in ("family", "src", "weight", "style") if k in fnt})
    return fonts_out


def _validate_dialog_extras(out: Dict[str, Any], block: Dict[str, Any], errors: List[str]) -> None:
    _copy_numeric_fields(
        out,
        block,
        ("backdropBlurPx", "heightPx", "widthPct", "offsetY", "paddingInlinePx", "textSizePx", "textWeight"),
        errors,
        "tokens.dialog",
    )
    _copy_number_fields(out, block, ("lineHeight", "nameInputGapVh"), errors, "tokens.dialog")
    _copy_number_fields(out, block, ("letterSpacingEm",), errors, "tokens.dialog", precision=3)
    if "chrome" in block:
        val = _validate_enum(block["chrome"], frozenset({"panel", "none"}), errors, "tokens.dialog.chrome")
        if val is not None:
            out["chrome"] = val
    if "sheen" in block:
        val = _validate_enum(block["sheen"], frozenset({"default", "none"}), errors, "tokens.dialog.sheen")
        if val is not None:
            out["sheen"] = val
    if "bleed" in block:
        if isinstance(block["bleed"], bool):
            out["bleed"] = block["bleed"]
        else:
            errors.append("tokens.dialog.bleed 必须是布尔值")
    if "textAlign" in block:
        val = _validate_enum(
            block["textAlign"],
            frozenset({"left", "center", "right", "justify"}),
            errors,
            "tokens.dialog.textAlign",
        )
        if val is not None:
            out["textAlign"] = val
    _copy_safe_css_field(out, block, "ctcColor", errors, "tokens.dialog.ctcColor")
    _copy_safe_css_field(out, block, "textShadow", errors, "tokens.dialog.textShadow")


def _validate_options_extras(out: Dict[str, Any], block: Dict[str, Any], errors: List[str]) -> None:
    _copy_numeric_fields(
        out, block, ("gap", "minHeightPx", "textSizePx", "textWeight", "widthPx"), errors, "tokens.options"
    )
    _copy_number_fields(
        out,
        block,
        ("minHeightVh", "minWidthVw", "maxWidthVw", "nameClearanceVh", "textSizeVh"),
        errors,
        "tokens.options",
    )
    if "active" in block:
        out["active"] = _validate_visual_block("options.active", block["active"], errors, frozenset())
    if "hover" in block:
        out["hover"] = _validate_visual_block("options.hover", block["hover"], errors, frozenset())
    for field_name, allowed in (
        ("icon", frozenset({"none", "chat"})),
        ("placement", frozenset({"center", "right"})),
        ("widthMode", frozenset({"fixed", "content"})),
    ):
        if field_name in block:
            val = _validate_enum(block[field_name], allowed, errors, f"tokens.options.{field_name}")
            if val is not None:
                out[field_name] = val
    _copy_safe_css_field(out, block, "textShadow", errors, "tokens.options.textShadow")


def _validate_input_extras(out: Dict[str, Any], block: Dict[str, Any], errors: List[str]) -> None:
    _copy_numeric_fields(out, block, ("bottomInsetPx", "maxWidthPx"), errors, "tokens.input")
    if "microphoneImage" in block:
        image = block["microphoneImage"]
        if isinstance(image, str) and _is_safe_asset_ref(image):
            out["microphoneImage"] = image
        else:
            errors.append("tokens.input.microphoneImage 必须是主题目录内相对路径")
    _copy_safe_css_field(out, block, "fieldBackground", errors, "tokens.input.fieldBackground")
    _copy_safe_css_field(out, block, "fieldBorderRadius", errors, "tokens.input.fieldBorderRadius")
    if "sendPlacement" in block:
        val = _validate_enum(
            block["sendPlacement"], frozenset({"outside", "inside"}), errors, "tokens.input.sendPlacement"
        )
        if val is not None:
            out["sendPlacement"] = val
    if "layout" in block:
        val = _validate_enum(block["layout"], frozenset({"default", "pill"}), errors, "tokens.input.layout")
        if val is not None:
            out["layout"] = val


def _validate_name_extras(out: Dict[str, Any], block: Dict[str, Any], errors: List[str]) -> None:
    if "align" in block:
        val = _validate_enum(block["align"], frozenset({"left", "center"}), errors, "tokens.name.align")
        if val is not None:
            out["align"] = val
    if "decoration" in block:
        val = _validate_enum(
            block["decoration"],
            frozenset({"none", "accent", "arrow-fade", "line-dots"}),
            errors,
            "tokens.name.decoration",
        )
        if val is not None:
            out["decoration"] = val
    if "sheen" in block:
        val = _validate_enum(block["sheen"], frozenset({"default", "none"}), errors, "tokens.name.sheen")
        if val is not None:
            out["sheen"] = val
    if "hideWhenStartOption" in block:
        if isinstance(block["hideWhenStartOption"], bool):
            out["hideWhenStartOption"] = block["hideWhenStartOption"]
        else:
            errors.append("tokens.name.hideWhenStartOption 必须是布尔值")
    _copy_safe_css_field(out, block, "fontFamily", errors, "tokens.name.fontFamily")
    _copy_numeric_fields(out, block, ("overlapPx", "textSizePx", "textWeight"), errors, "tokens.name")
    _copy_safe_css_field(out, block, "textShadow", errors, "tokens.name.textShadow")


def _validate_toolbar_extras(out: Dict[str, Any], block: Dict[str, Any], errors: List[str]) -> None:
    if "placement" in block:
        val = _validate_enum(
            block["placement"],
            frozenset({"dialog-top", "input", "input-top"}),
            errors,
            "tokens.toolbar.placement",
        )
        if val is not None:
            out["placement"] = val
    if "reveal" in block:
        val = _validate_enum(block["reveal"], frozenset({"always", "hover"}), errors, "tokens.toolbar.reveal")
        if val is not None:
            out["reveal"] = val
    if "captions" in block:
        if isinstance(block["captions"], bool):
            out["captions"] = block["captions"]
        else:
            errors.append("tokens.toolbar.captions 必须是布尔值")


def _validate_blocks(tokens: Dict[str, Any], normalized_tokens: Dict[str, Any], errors: List[str]) -> None:
    """Validate ``global`` and the element blocks of ``tokens`` (a theme's own, or one tier's)."""
    if "global" in tokens:
        normalized_tokens["global"] = _validate_global_block(tokens["global"], errors)
    extra_validators = {
        "dialog": _validate_dialog_extras,
        "options": _validate_options_extras,
        "input": _validate_input_extras,
        "name": _validate_name_extras,
        "toolbar": _validate_toolbar_extras,
        "topTools": lambda out, block, errs: validate_top_tools_extras(out, block, errs, _copy_safe_css_field),
        "status": lambda out, block, errs: validate_status_extras(out, block, errs, _copy_safe_css_field),
    }
    for block_name in ("dialog", "options", "input", "toolbar", "send", "name", "topTools", "status", "panel"):
        if block_name not in tokens:
            continue
        out = _validate_visual_block(
            block_name,
            tokens[block_name],
            errors,
            EXTRA_BLOCK_PROPS.get(block_name, frozenset()) | DECOR_EXTRA_PROPS.get(block_name, frozenset()),
            allow_frame=block_name in FRAME_TOKEN_BLOCKS,
        )
        block = tokens[block_name] if isinstance(tokens[block_name], dict) else {}
        extra_validators.get(block_name, lambda *_: None)(out, block, errors)
        validate_decor_extras(block_name, out, block, errors, _is_safe_asset_ref, _copy_safe_css_field)
        normalized_tokens[block_name] = out


def validate_manifest(data: Any) -> ThemeValidationResult:
    """校验一个 manifest dict，返回结果与规整后的 manifest。"""
    errors: List[str] = []
    warnings: List[str] = []
    if not isinstance(data, dict):
        return ThemeValidationResult(ok=False, errors=["manifest 必须是 JSON 对象"])

    schema = data.get("schema")
    if schema != CHAT_THEME_SCHEMA:
        errors.append(f"schema 必须为 {CHAT_THEME_SCHEMA}，实际 {schema!r}")

    theme_id = str(data.get("id") or "").strip()
    if not theme_id:
        errors.append("缺少 id")
    elif not _ID_RE.match(theme_id):
        errors.append("id 仅允许小写字母/数字/-/_，且需以字母数字开头")

    name = data.get("name")
    if not isinstance(name, dict) or not any(str(v).strip() for v in name.values()):
        errors.append('name 必须是非空的多语言对象，如 {"zh_CN": "..."}')

    tokens = data.get("tokens")
    normalized_tokens: Dict[str, Any] = {}
    if not isinstance(tokens, dict):
        errors.append("tokens 必须是对象")
        tokens = {}

    for block_name in tokens:
        if block_name == "logs":
            warnings.append("tokens.logs 已移除，已忽略")
        elif block_name not in ALLOWED_TOKEN_BLOCKS:
            errors.append(f"tokens.{block_name} 不是规范允许的块（允许：{sorted(ALLOWED_TOKEN_BLOCKS)}）")

    if "fonts" in tokens:
        normalized_tokens["fonts"] = _validate_fonts_block(tokens["fonts"], errors)
    _validate_blocks(tokens, normalized_tokens, errors)
    if "tiers" in tokens:
        normalized_tokens["tiers"] = validate_tiers(tokens["tiers"], errors, _validate_blocks)

    if "typewriter" in tokens:
        tdata = tokens["typewriter"]
        if not isinstance(tdata, dict):
            errors.append("tokens.typewriter 必须是对象")
        else:
            tw: Dict[str, Any] = {}
            if "cps" in tdata:
                val = _clamp_numeric("cps", tdata["cps"], errors, "tokens.typewriter.cps")
                if val is not None:
                    tw["cps"] = val
            if "sound" in tdata:
                if isinstance(tdata["sound"], str) and _is_safe_asset_ref(tdata["sound"]):
                    tw["sound"] = tdata["sound"]
                else:
                    errors.append("tokens.typewriter.sound 必须是主题目录内相对路径")
            normalized_tokens["typewriter"] = tw

    preview = data.get("preview")
    if preview is not None and not (isinstance(preview, str) and _is_safe_asset_ref(preview)):
        errors.append("preview 必须是主题目录内相对路径")
        preview = None

    normalized: Dict[str, Any] = {
        "schema": CHAT_THEME_SCHEMA,
        "id": theme_id,
        "name": name if isinstance(name, dict) else {},
        "tokens": normalized_tokens,
    }
    for opt in ("author", "version", "description"):
        if opt in data:
            normalized[opt] = data[opt]
    # 主题自带的预览示例台词：{语言: 文本}，只在主题预览里显示。
    preview_text = data.get("previewText")
    if preview_text is not None:
        if isinstance(preview_text, dict) and all(
            isinstance(key, str) and isinstance(value, str) and len(value) <= 200
            for key, value in preview_text.items()
        ):
            normalized["previewText"] = dict(preview_text)
        else:
            errors.append("previewText 必须是 {语言: 文本} 对象，每条不超过 200 字")
    if preview:
        normalized["preview"] = preview

    return ThemeValidationResult(ok=not errors, errors=errors, warnings=warnings, normalized=normalized)


def validate_theme_dir(theme_dir: Path) -> ThemeValidationResult:
    """读取并校验一个主题目录（含 theme.json + 引用资源是否存在）。"""
    manifest_path = Path(theme_dir) / MANIFEST_NAME
    if not manifest_path.is_file():
        return ThemeValidationResult(ok=False, errors=[f"缺少 {MANIFEST_NAME}"])
    try:
        data = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        return ThemeValidationResult(ok=False, errors=[f"{MANIFEST_NAME} 解析失败: {exc}"])

    result = validate_manifest(data)
    for ref in _iter_asset_refs(result.normalized):
        if not (Path(theme_dir) / ref).is_file():
            result.warnings.append(f"引用的资源不存在: {ref}")
    return result


def _iter_asset_refs(manifest: Dict[str, Any]):
    if manifest.get("preview"):
        yield manifest["preview"]
    tokens = manifest.get("tokens", {})
    yield from _iter_background_image_refs(tokens)
    if tokens.get("typewriter", {}).get("sound"):
        yield tokens["typewriter"]["sound"]
    for fnt in tokens.get("fonts", []) or []:
        if fnt.get("src"):
            yield fnt["src"]


def _iter_background_image_refs(value: Any):
    if isinstance(value, dict):
        for key in ("backgroundImage", "frameImage", "microphoneImage"):
            ref = value.get(key)
            if isinstance(ref, str) and ref:
                yield ref
        for child in value.values():
            yield from _iter_background_image_refs(child)
    elif isinstance(value, list):
        for child in value:
            yield from _iter_background_image_refs(child)
