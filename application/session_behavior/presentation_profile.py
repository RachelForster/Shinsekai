"""Presentation profile resolution and dialog output parsing for SessionBehavior runtimes."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from ai.llm.formats import parse_dialog_content, resolve_dialog_format
from ai.llm.template.core import PROMPT_CATALOG
from ai.llm.template.integrations.localization import (
    resolve_cast_voice_target,
    resolve_template_locale,
)
from sdk.adapters.dialog_format import DEFAULT_DIALOG_FORMAT_ID, DialogFormatPromptContext
from sdk.asset_tags import tag_contents
from sdk.host.voice_lang import VOICE_LANG_AUTO
from sdk.lang import normalize_lang
from sdk.messages import LLMDialogMessage
from sdk.session_behavior import SessionPresentationProfile


def extract_character_tags(character: Any) -> tuple[tuple[str, ...], tuple[str, ...]]:
    """Return ``(display_tags, indexed_sprite_tags)`` for one configured character."""
    raw_tags = str(getattr(character, "emotion_tags", "") or "").strip()
    sprites = getattr(character, "sprites", None) or ()
    sprite_tags = (
        tuple(t.strip() for t in tag_contents(raw_tags, len(sprites)))
        if (sprites and raw_tags)
        else ()
    )
    if not raw_tags:
        return (), sprite_tags
    lines = [ln for ln in raw_tags.splitlines() if ln.strip()]
    if len(lines) > 1 or ":" in raw_tags or "：" in raw_tags:
        tags = tuple(t.strip() for t in tag_contents(raw_tags, len(lines)) if t.strip())
    else:
        tags = tuple(part.strip() for part in raw_tags.split(",") if part.strip())
    return tags, sprite_tags


def resolve_presentation_settings(
    *,
    runtime_components: Any = None,
    app_runtime: Any = None,
    capability: Any = None,
) -> tuple[str, str]:
    """Return ``(output_format, media_selection_mode)`` for an active chat runtime."""
    llm_mgr = (
        getattr(runtime_components, "llm_manager", None)
        or getattr(app_runtime, "llm_manager", None)
        or getattr(capability, "_llm_manager", None)
    )
    args = getattr(capability, "_args", None)
    raw_fmt = str(
        getattr(llm_mgr, "output_format", "")
        or getattr(args, "output_format", "")
        or DEFAULT_DIALOG_FORMAT_ID
    ).strip().lower()
    fmt = resolve_dialog_format(raw_fmt or DEFAULT_DIALOG_FORMAT_ID)
    raw_mode = str(
        getattr(llm_mgr, "media_selection_mode", "")
        or getattr(args, "media_selection_mode", "")
        or "indexed"
    ).strip().lower()
    mode = "semantic" if raw_mode == "semantic" else "indexed"
    return fmt.format_id, mode


def _voice_target_display(
    target: str,
    per_char: Sequence[tuple[str, str]],
    locale: str,
) -> str:
    def _tr(key: str, **kw: Any) -> str:
        return PROMPT_CATALOG.translate(f"dialog.{key}", locale=locale, **kw)

    if target == VOICE_LANG_AUTO:
        base = _tr("voice_target_auto")
        if per_char:
            sep = _tr("name_sep")
            mapping = sep.join(
                f"{name}:{_tr(f'voice_target_{key}')}" for name, key in per_char
            )
            return _tr("voice_target_auto_map", base=base, mapping=mapping)
        return base
    return _tr(f"voice_target_{target}")


def build_session_presentation_profile(
    *,
    config: Any,
    runtime_components: Any = None,
    app_runtime: Any = None,
    capability: Any = None,
    speaker_names: Sequence[str] = (),
    locale: str | None = None,
) -> SessionPresentationProfile:
    """Resolve dialog output format, media mode, voice translation rules, and schema hints."""
    output_format, media_mode = resolve_presentation_settings(
        runtime_components=runtime_components,
        app_runtime=app_runtime,
        capability=capability,
    )
    loc = normalize_lang(locale) if locale else resolve_template_locale(config)
    cfg_root = getattr(config, "config", None)
    sys_cfg = getattr(cfg_root, "system_config", None)
    api_cfg = getattr(cfg_root, "api_config", None)
    voice_lang = str(getattr(sys_cfg, "voice_language", "") or "ja").strip() or "ja"
    tts_provider = str(getattr(api_cfg, "tts_provider", "") or "").strip().lower()
    tts_active = getattr(app_runtime, "tts_manager", None) is not None or bool(
        tts_provider and tts_provider not in {"none", "off", "disabled"}
    )
    all_chars = getattr(cfg_root, "characters", None) or ()
    want = {str(n).strip().casefold() for n in speaker_names if str(n).strip()}
    voice_chars = [
        (str(getattr(c, "name", "")), c)
        for c in all_chars
        if not want or str(getattr(c, "name", "")).strip().casefold() in want
    ]
    target, per_char = resolve_cast_voice_target(
        voice_lang, voice_chars, ui_language=loc
    )
    same_lang = (
        target != VOICE_LANG_AUTO
        and normalize_lang(loc).split("_")[0].lower() == target
    )
    use_tr = bool(tts_active and not same_lang)
    target_voice_name = _voice_target_display(target, per_char, loc)
    media_field = "vibe" if media_mode == "semantic" else "sprite"
    ctx = DialogFormatPromptContext(
        locale=loc,
        media_field=media_field,
        uses_vibe=(media_mode == "semantic"),
        has_real_background=False,
        use_cot=False,
        use_narration=False,
        use_choice=False,
        use_stat=False,
        use_cg=False,
        use_effect=False,
        use_llm_translation=use_tr,
        target_voice_name=target_voice_name,
        names=", ".join(str(n).strip() for n in speaker_names if str(n).strip()),
    )
    fmt = resolve_dialog_format(output_format)
    api_rf = getattr(fmt, "api_response_format", None)
    if isinstance(api_rf, dict) and api_rf.get("type"):
        response_format_type = str(api_rf["type"])
    elif fmt.format_id == DEFAULT_DIALOG_FORMAT_ID:
        response_format_type = "json_object"
    else:
        response_format_type = "text"
    schema_hint = str(
        fmt.render_schema_hint(
            media_field=media_field,
            translate_required=use_tr,
            locale=loc,
            prompt_context=ctx,
        )
        or ""
    ).strip()
    format_reminder = str(fmt.render_format_reminder(locale=loc) or "").strip()
    return SessionPresentationProfile(
        output_format=output_format,
        media_selection_mode=media_mode,
        locale=loc,
        voice_language=voice_lang,
        use_llm_translation=use_tr,
        target_voice_name=target_voice_name,
        schema_hint=schema_hint,
        format_reminder=format_reminder,
        response_format_type=response_format_type,
    )


def parse_runtime_dialog_output(
    raw_text: str,
    *,
    format_id: str | None = None,
    runtime_components: Any = None,
    app_runtime: Any = None,
    capability: Any = None,
) -> tuple[LLMDialogMessage, ...]:
    """Parse raw LLM output using the host's configured dialog format parser."""
    resolved_id = (
        str(format_id).strip().lower()
        if format_id
        else resolve_presentation_settings(
            runtime_components=runtime_components,
            app_runtime=app_runtime,
            capability=capability,
        )[0]
    )
    return tuple(parse_dialog_content(str(raw_text or ""), format_id=resolved_id))


__all__ = [
    "build_session_presentation_profile",
    "extract_character_tags",
    "parse_runtime_dialog_output",
    "resolve_presentation_settings",
]
