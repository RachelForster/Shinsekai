"""Presentation profile resolution, media catalog views, and dialog parsing."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from types import SimpleNamespace
from typing import Any

from ai.llm.formats import parse_dialog_content, resolve_dialog_format
from ai.llm.template.core import PROMPT_CATALOG
from ai.llm.template.integrations.localization import (
    is_explicit_voice_language,
    resolve_cast_voice_target,
    resolve_template_locale,
)
from application.chat.build_effect_context import build_effect_context
from sdk.adapters.dialog_format import (
    DEFAULT_DIALOG_FORMAT_ID,
    DialogFormatPromptContext,
    DialogStreamParser,
)
from sdk.asset_tags import tag_contents
from sdk.host.voice_lang import VOICE_LANG_AUTO
from sdk.lang import normalize_lang
from sdk.messages import LLMDialogMessage
from sdk.session_presentation import (
    BackgroundMediaView,
    EffectGroupView,
    EffectItemView,
    SessionPresentationProfile,
)

_TRANSPARENT_BACKGROUNDS = frozenset({"", "透明场景", "透明背景"})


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


def _extract_media_tags(raw_tags: Any, count: int) -> tuple[str, ...]:
    text = str(raw_tags or "").strip()
    if not (count and text):
        return ()
    return tuple(t.strip() for t in tag_contents(text, count))


def extract_background_media_view(background: Any) -> BackgroundMediaView:
    """Build a read-only background view without exposing filesystem asset paths."""
    name = str(getattr(background, "name", "") or "").strip()
    sprites = list(getattr(background, "sprites", None) or ())
    bgm_list = list(getattr(background, "bgm_list", None) or ())
    return BackgroundMediaView(
        name=name,
        is_transparent=name in _TRANSPARENT_BACKGROUNDS,
        scene_tags=_extract_media_tags(getattr(background, "bg_tags", ""), len(sprites)),
        scene_count=len(sprites),
        bgm_tags=_extract_media_tags(getattr(background, "bgm_tags", ""), len(bgm_list)),
        bgm_count=len(bgm_list),
    )


def _lookup_background_in_config(config: Any, bg_name: str) -> Any | None:
    target = str(bg_name or "").strip()
    if not target or config is None:
        return None
    getter = getattr(config, "get_background_by_name", None)
    if callable(getter):
        found = getter(target)
        if found is not None and isinstance(getattr(found, "name", None), str):
            return found
    cfg_root = getattr(config, "config", None)
    backgrounds = getattr(cfg_root, "background_list", None) or ()
    target_cf = target.casefold()
    for bg in backgrounds:
        candidate = str(getattr(bg, "name", "") or "").strip()
        if candidate and candidate.casefold() == target_cf:
            return bg
    return None


def list_background_media_views(config: Any) -> tuple[BackgroundMediaView, ...]:
    """Return read-only summaries for all configured background groups."""
    cfg_root = getattr(config, "config", None)
    backgrounds = getattr(cfg_root, "background_list", None) or ()
    views: list[BackgroundMediaView] = []
    for bg in backgrounds:
        if not str(getattr(bg, "name", "") or "").strip():
            continue
        views.append(extract_background_media_view(bg))
    return tuple(views)


def resolve_active_background_view(
    *,
    config: Any,
    app_runtime: Any = None,
    capability: Any = None,
    name: str | None = None,
) -> BackgroundMediaView | None:
    """Resolve one named background from config or the active session background."""
    if name is not None:
        target = str(name or "").strip()
        if not target:
            return None
        found = _lookup_background_in_config(config, target)
        return extract_background_media_view(found) if found is not None else None

    runtime_bg = getattr(app_runtime, "background", None)
    if runtime_bg is not None:
        bg_name = str(getattr(runtime_bg, "name", "") or "").strip()
        refreshed = _lookup_background_in_config(config, bg_name) if bg_name else None
        chosen = refreshed if isinstance(getattr(refreshed, "name", None), str) else runtime_bg
        return extract_background_media_view(chosen)

    args_bg = str(getattr(getattr(capability, "_args", None), "bg", "") or "").strip()
    if args_bg:
        found = _lookup_background_in_config(config, args_bg)
        if found is not None:
            return extract_background_media_view(found)
        if args_bg in _TRANSPARENT_BACKGROUNDS:
            return BackgroundMediaView(name=args_bg, is_transparent=True)
    return None


def _parse_name_keys(raw: Any) -> set[str]:
    if isinstance(raw, str):
        items: Sequence[Any] = raw.split(",")
    elif isinstance(raw, (list, tuple, set, frozenset)):
        items = tuple(raw)
    else:
        items = ()
    return {cleaned.casefold() for item in items if (cleaned := str(item or "").strip())}


def _runtime_active_effect_keys(app_runtime: Any) -> set[str]:
    keys: set[str] = set()
    for attr in (
        "effect_keyword_map",
        "effect_image_keyword_map",
        "ambient_effect_keyword_map",
    ):
        mapping = getattr(app_runtime, attr, None)
        if isinstance(mapping, Mapping):
            keys.update(
                cleaned
                for raw_key in mapping
                if (cleaned := str(raw_key or "").strip().casefold())
            )
    return keys


def list_effect_group_views(
    *,
    config: Any,
    app_runtime: Any = None,
    capability: Any = None,
    selected_only: bool = False,
) -> tuple[EffectGroupView, ...]:
    """Return read-only summaries for configured effect groups and their items."""
    list_fn = getattr(config, "list_effects", None)
    effects = (
        list_fn()
        if callable(list_fn)
        else (getattr(getattr(config, "config", None), "effect_list", None) or ())
    )
    selected_keys = _parse_name_keys(
        getattr(getattr(capability, "_args", None), "effect_names", "")
    )
    active_item_keys = _runtime_active_effect_keys(app_runtime)

    views: list[EffectGroupView] = []
    for effect in effects or ():
        effect_name = str(getattr(effect, "name", "") or "").strip()
        if not effect_name:
            continue
        effect_ctx = build_effect_context(
            SimpleNamespace(list_effects=lambda _e=effect: (_e,)),
            (effect_name,),
        )
        items = tuple(
            EffectItemView(label=it.label, kind=it.kind, modes=it.modes)
            for it in effect_ctx.catalog
        )
        selected = (effect_name.casefold() in selected_keys) or (
            not selected_keys
            and any(it.label.casefold() in active_item_keys for it in items)
        )
        if selected_only and not selected:
            continue
        views.append(
            EffectGroupView(
                name=effect_name,
                prompt_text=str(getattr(effect, "prompt_text", "") or "").strip(),
                selected=selected,
                items=items,
            )
        )
    return tuple(views)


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
    use_background: bool | None = False,
    use_narration: bool = False,
    use_choice: bool = False,
    use_stat: bool = False,
    use_cg: bool | None = False,
    use_effect: bool | None = False,
    use_cot: bool = False,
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

    if use_background is None:
        active_bg = resolve_active_background_view(
            config=config, app_runtime=app_runtime, capability=capability
        )
        resolved_bg = bool(
            active_bg is not None
            and not active_bg.is_transparent
            and (active_bg.scene_count > 0 or active_bg.bgm_count > 0)
        )
    else:
        resolved_bg = bool(use_background)

    if use_cg is None:
        t2i_arg = str(getattr(getattr(capability, "_args", None), "t2i", "") or "").strip()
        resolved_cg = getattr(app_runtime, "t2i_manager", None) is not None or bool(t2i_arg)
    else:
        resolved_cg = bool(use_cg)

    if use_effect is None:
        selected_effects = list_effect_group_views(
            config=config,
            app_runtime=app_runtime,
            capability=capability,
            selected_only=True,
        )
        resolved_effect = any(bool(group.items) for group in selected_effects) or bool(
            _runtime_active_effect_keys(app_runtime)
        )
    else:
        resolved_effect = bool(use_effect)

    resolved_narration = bool(use_narration)
    resolved_choice = bool(use_choice)
    resolved_stat = bool(use_stat)
    resolved_cot = bool(use_cot)

    media_field = "vibe" if media_mode == "semantic" else "sprite"
    ctx = DialogFormatPromptContext(
        locale=loc,
        media_field=media_field,
        uses_vibe=(media_mode == "semantic"),
        has_real_background=resolved_bg,
        use_cot=resolved_cot,
        use_narration=resolved_narration,
        use_choice=resolved_choice,
        use_stat=resolved_stat,
        use_cg=resolved_cg,
        use_effect=resolved_effect,
        use_llm_translation=use_tr,
        translation_mandatory=bool(use_tr and is_explicit_voice_language(config)),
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

    raw_specs = fmt.render_requirements(ctx) or ()
    enabled_specs = [
        spec
        for spec in raw_specs
        if bool(getattr(spec, "enabled", True))
        and str(getattr(spec, "text", "") or "").strip()
    ]
    enabled_specs.sort(key=lambda spec: int(getattr(spec, "order", 0)))
    requirements = tuple(str(getattr(spec, "text", "")).strip() for spec in enabled_specs)

    enabled_features = tuple(
        feature
        for feature, enabled in (
            ("background", resolved_bg),
            ("narration", resolved_narration),
            ("choice", resolved_choice),
            ("stat", resolved_stat),
            ("cg", resolved_cg),
            ("effect", resolved_effect),
            ("cot", resolved_cot),
        )
        if enabled
    )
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
        requirements=requirements,
        enabled_features=enabled_features,
    )


def _resolve_dialog_format_id(
    *,
    format_id: str | None = None,
    runtime_components: Any = None,
    app_runtime: Any = None,
    capability: Any = None,
) -> str:
    if format_id:
        return str(format_id).strip().lower()
    return resolve_presentation_settings(
        runtime_components=runtime_components,
        app_runtime=app_runtime,
        capability=capability,
    )[0]


def create_runtime_dialog_stream_parser(
    *,
    format_id: str | None = None,
    runtime_components: Any = None,
    app_runtime: Any = None,
    capability: Any = None,
) -> DialogStreamParser:
    """Create a stateful incremental parser for the session's dialog output format."""
    resolved_id = _resolve_dialog_format_id(
        format_id=format_id,
        runtime_components=runtime_components,
        app_runtime=app_runtime,
        capability=capability,
    )
    return resolve_dialog_format(resolved_id).create_stream_parser()


def parse_runtime_dialog_output(
    raw_text: str,
    *,
    format_id: str | None = None,
    runtime_components: Any = None,
    app_runtime: Any = None,
    capability: Any = None,
) -> tuple[LLMDialogMessage, ...]:
    """Parse raw LLM output using the host's configured dialog format parser."""
    resolved_id = _resolve_dialog_format_id(
        format_id=format_id,
        runtime_components=runtime_components,
        app_runtime=app_runtime,
        capability=capability,
    )
    return tuple(parse_dialog_content(str(raw_text or ""), format_id=resolved_id))


__all__ = [
    "build_session_presentation_profile",
    "create_runtime_dialog_stream_parser",
    "extract_background_media_view",
    "extract_character_tags",
    "list_background_media_views",
    "list_effect_group_views",
    "parse_runtime_dialog_output",
    "resolve_active_background_view",
    "resolve_presentation_settings",
]
