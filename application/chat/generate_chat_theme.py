"""Generate or refine chat_ui theme manifests using the configured LLM."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass
import json
import re
from typing import Any, Protocol

from ai.llm.llm_manager import LLMAdapterFactory, LLMManager
from ai.llm.template.generation.chat_theme_design import (
    render_chat_theme_design_prompts,
)
from ai.llm.template.integrations.localization import (
    LocaleInput,
    resolve_dynamic_locale,
)
from sdk.chat_ui_theme import (
    ALLOWED_TOKEN_BLOCKS,
    CHAT_THEME_SCHEMA,
    NUMERIC_BOUNDS,
    slugify_theme_id,
    validate_manifest,
)
from sdk.exception.types import AppError
from sdk.adapters.usage import usage_feature

_DISALLOWED_AI_TOP_KEYS = frozenset({"preview"})
_DISALLOWED_AI_BLOCK_KEYS = frozenset(
    {
        "backgroundImage",
        "backgroundSlice",
        "frameImage",
        "frameOutsetPx",
        "frameSlice",
        "frameWidthPx",
        "microphoneImage",
        "sound",
        "src",
    }
)
_UNSAFE_CSS_RE = re.compile(r"(?:url\s*\(|expression\s*\(|javascript\s*:)", re.IGNORECASE)
_CODE_FENCE_RE = re.compile(r"```(?:json)?\s*([\s\S]*?)```", re.IGNORECASE)
_INT_FIELDS = frozenset(
    {
        "padding",
        "paddingInlinePx",
        "backdropBlurPx",
        "gap",
        "cps",
        "minHeightPx",
        "maxWidthPx",
        "bottomInsetPx",
        "overlapPx",
        "textSizePx",
        "textWeight",
        "widthPx",
    }
)


@dataclass(frozen=True, slots=True)
class GenerateChatThemeResult:
    """Validated AI-designed theme manifest and design summary."""

    manifest: dict[str, Any]
    summary: str
    warnings: tuple[str, ...] = ()


class ChatThemeLlmConfigStore(Protocol):
    """Narrow configuration port required for AI chat theme generation."""

    def get_llm_api_config(self) -> tuple[str, str, str, str]: ...

    def merged_llm_factory_kwargs(
        self, provider: str, base_kwargs: dict[str, Any]
    ) -> dict[str, Any]: ...


def _extract_json_object(raw_text: str) -> dict[str, Any] | None:
    cleaned = str(raw_text or "").strip()
    if not cleaned:
        return None
    candidates: list[str] = [cleaned]
    for match in _CODE_FENCE_RE.finditer(cleaned):
        inner = match.group(1).strip()
        if inner:
            candidates.append(inner)
    first_brace = cleaned.find("{")
    last_brace = cleaned.rfind("}")
    if first_brace != -1 and last_brace > first_brace:
        candidates.append(cleaned[first_brace : last_brace + 1].strip())
    for candidate in candidates:
        try:
            parsed = json.loads(candidate)
        except Exception:
            continue
        if isinstance(parsed, dict):
            return parsed
    return None


def _sanitize_ai_block(block: dict[str, Any], *, is_options: bool = False) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for key, value in block.items():
        if key in _DISALLOWED_AI_BLOCK_KEYS:
            continue
        if is_options and key in ("hover", "active") and isinstance(value, dict):
            nested = _sanitize_ai_block(value, is_options=False)
            if nested:
                out[key] = nested
            continue
        if isinstance(value, str):
            trimmed = value.strip()
            if not trimmed or _UNSAFE_CSS_RE.search(trimmed):
                continue
            out[key] = trimmed
            continue
        if isinstance(value, bool):
            out[key] = value
            continue
        if isinstance(value, (int, float)) and key in NUMERIC_BOUNDS:
            low, high = NUMERIC_BOUNDS[key]
            clamped = max(low, min(high, float(value)))
            out[key] = int(round(clamped)) if key in _INT_FIELDS else round(clamped, 3)
            continue
        if isinstance(value, (int, float)):
            out[key] = value
    return out


def _sanitize_ai_tokens(raw_tokens: Any) -> dict[str, Any]:
    if not isinstance(raw_tokens, dict):
        return {}
    out: dict[str, Any] = {}
    for block_name, block_value in raw_tokens.items():
        if block_name == "logs" or block_name == "fonts":
            continue
        if block_name not in ALLOWED_TOKEN_BLOCKS or not isinstance(block_value, dict):
            continue
        sanitized_block = _sanitize_ai_block(
            block_value,
            is_options=(block_name == "options"),
        )
        if sanitized_block:
            out[block_name] = sanitized_block
    return out


def _merge_tokens(base_tokens: dict[str, Any], patch_tokens: dict[str, Any]) -> dict[str, Any]:
    merged = deepcopy(base_tokens)
    merged.pop("logs", None)
    for block_name, block_patch in patch_tokens.items():
        existing_block = merged.get(block_name)
        if not isinstance(existing_block, dict):
            merged[block_name] = deepcopy(block_patch)
            continue
        target_block = deepcopy(existing_block)
        for key, value in block_patch.items():
            if (
                block_name == "options"
                and key in ("hover", "active")
                and isinstance(value, dict)
                and isinstance(target_block.get(key), dict)
            ):
                target_block[key] = {**target_block[key], **value}
            else:
                target_block[key] = deepcopy(value)
        merged[block_name] = target_block
    return merged


def _normalize_locale_map(raw: Any, fallback: dict[str, Any] | None = None) -> dict[str, str]:
    out: dict[str, str] = {}
    if isinstance(fallback, dict):
        for loc, text in fallback.items():
            if isinstance(loc, str) and isinstance(text, str) and text.strip():
                out[loc] = text.strip()
    if isinstance(raw, dict):
        for loc, text in raw.items():
            if isinstance(loc, str) and isinstance(text, str) and text.strip():
                out[loc] = text.strip()
    return out


def _build_candidate_manifest(
    ai_payload: dict[str, Any],
    *,
    mode: str,
    current_manifest: dict[str, Any] | None,
) -> dict[str, Any]:
    cleaned_ai = {k: v for k, v in ai_payload.items() if k not in _DISALLOWED_AI_TOP_KEYS}
    ai_tokens = _sanitize_ai_tokens(cleaned_ai.get("tokens"))
    base = deepcopy(current_manifest) if isinstance(current_manifest, dict) else {}

    if mode == "refine" and base:
        base_tokens = base.get("tokens") if isinstance(base.get("tokens"), dict) else {}
        merged_tokens = _merge_tokens(base_tokens, ai_tokens)
        manifest = base
        manifest["schema"] = CHAT_THEME_SCHEMA
        manifest["tokens"] = merged_tokens
        manifest_name = _normalize_locale_map(cleaned_ai.get("name"), base.get("name"))
        if manifest_name:
            manifest["name"] = manifest_name
        manifest_desc = _normalize_locale_map(
            cleaned_ai.get("description"), base.get("description")
        )
        if manifest_desc:
            manifest["description"] = manifest_desc
        return manifest

    name_map = _normalize_locale_map(cleaned_ai.get("name"))
    if not name_map:
        name_map = {"zh_CN": "AI 灵感主题", "en": "AI Studio Theme", "ja": "AI テーマ"}
    raw_id = (
        str(base.get("id") or "").strip()
        or slugify_theme_id(name_map.get("en") or "ai-studio-theme")
        or "ai-studio-theme"
    )
    candidate: dict[str, Any] = {
        "schema": CHAT_THEME_SCHEMA,
        "id": slugify_theme_id(raw_id) or "ai-studio-theme",
        "name": name_map,
        "author": str(base.get("author") or "Shinsekai AI").strip() or "Shinsekai AI",
        "version": str(base.get("version") or "1.0.0").strip() or "1.0.0",
        "tokens": ai_tokens,
    }
    desc_map = _normalize_locale_map(cleaned_ai.get("description"))
    if desc_map:
        candidate["description"] = desc_map
    return candidate


def _call_llm_for_theme_json(
    manager: LLMManager,
    user_prompt: str,
) -> str:
    try:
        return str(
            manager.chat(
                user_prompt,
                stream=False,
                response_format={"type": "json_object"},
                include_local_time=False,
            )
            or ""
        )
    except Exception:
        return str(
            manager.chat(
                user_prompt,
                stream=False,
                response_format={"type": "text"},
                include_local_time=False,
            )
            or ""
        )


def generate_chat_theme(
    config_store: ChatThemeLlmConfigStore,
    *,
    prompt: str,
    mode: str = "refine",
    current_manifest: dict[str, Any] | None = None,
    locale: LocaleInput = None,
) -> GenerateChatThemeResult:
    """Generate or refine a validated schema=1 Chat Stage theme via configured LLM."""
    cleaned_prompt = str(prompt or "").strip()
    if not cleaned_prompt:
        raise AppError("chat_theme_ai_prompt_required", http_status=400)

    normalized_mode = "fresh" if str(mode or "").strip().lower() == "fresh" else "refine"
    llm_provider, llm_model, llm_base_url, api_key = config_store.get_llm_api_config()
    if (
        not llm_provider
        or not llm_model
        or (llm_provider.strip().lower() != "ollama" and not api_key)
    ):
        raise AppError("llm_config_incomplete", http_status=400)

    current_tokens_json = ""
    if isinstance(current_manifest, dict) and isinstance(current_manifest.get("tokens"), dict):
        filtered_tokens = {
            k: v for k, v in current_manifest["tokens"].items() if k != "logs"
        }
        current_tokens_json = json.dumps(filtered_tokens, ensure_ascii=False)

    effective_locale = resolve_dynamic_locale(locale, config_manager=config_store)
    system_prompt, user_prompt = render_chat_theme_design_prompts(
        cleaned_prompt,
        current_tokens_json=current_tokens_json,
        mode=normalized_mode,
        locale=effective_locale,
    )

    try:
        factory_kwargs = config_store.merged_llm_factory_kwargs(
            llm_provider,
            {
                "llm_provider": llm_provider,
                "api_key": api_key,
                "base_url": llm_base_url,
                "model": llm_model,
            },
        )
        adapter = LLMAdapterFactory.create_adapter(**factory_kwargs)
        manager = LLMManager(
            adapter=adapter,
            user_template=system_prompt,
            tools_enabled=False,
        )
        with usage_feature("theme"):
            raw_reply = _call_llm_for_theme_json(manager, user_prompt)
    except AppError:
        raise
    except Exception as exc:
        raise AppError(
            "chat_theme_ai_failed",
            params={"reason": str(exc)},
            fallback_message=str(exc),
            http_status=502,
        ) from exc

    parsed = _extract_json_object(raw_reply)
    if parsed is None:
        raise AppError("chat_theme_ai_invalid_output", http_status=422)

    candidate = _build_candidate_manifest(
        parsed,
        mode=normalized_mode,
        current_manifest=current_manifest,
    )
    validation = validate_manifest(candidate)
    if not validation.ok:
        raise AppError(
            "chat_theme_ai_invalid_output",
            params={"errors": "; ".join(validation.errors)},
            http_status=422,
        )

    summary = str(parsed.get("summary") or "").strip() or cleaned_prompt[:80]
    return GenerateChatThemeResult(
        manifest=validation.normalized,
        summary=summary,
        warnings=tuple(validation.warnings),
    )
