"""Runtime prompt assembly, scenario localization, history IDs, and history lookup."""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path
from typing import Any

from ai.llm.template.core import PROMPT_CATALOG
from ai.llm.template.dialog.context import EffectCatalogContext, EffectCatalogEntry
from ai.llm.template.integrations.localization import (
    resolve_template_locale,
    translate_template,
)
from ai.llm.template.prompts import (
    RuntimePromptContext,
    UserPromptContext,
    build_runtime_prompt_section,
    build_user_prompt_section,
)
from ai.llm.template_generator import format_reminder, json_format_reminder
from application.chat.build_effect_context import SelectedEffectContext
from application.chat.dialog_formats import (
    DEFAULT_DIALOG_FORMAT_ID,
    normalize_output_format,
)
from core.chat_history.storage import ACTIVE_HISTORY_FILENAME, BRANCH_TREE_FILENAME
from sdk.lang import normalize_lang

DEFAULT_EMPTY_SCENARIO = "你扮演一个RPG系统。"
_default_translate_template = translate_template
_default_json_format_reminder = json_format_reminder


def _resolve_runtime_hook(name: str, default: Any) -> Any:
    """Resolve test-monkeypatched hooks on ``application.chat.templates`` if overridden."""
    facade = sys.modules.get("application.chat.templates")
    if facade is not None:
        patched = getattr(facade, name, default)
        if patched is not default:
            return patched
    return globals().get(name, default)


def _compose_for_llm(scenario: str, system: str) -> str:
    context = UserPromptContext(
        prefix=(scenario or "").strip(),
        user_input=(system or "").strip(),
    )
    return build_user_prompt_section().render(context)


def _effective_user_scenario(user_scenario: str) -> str:
    return (user_scenario or "").strip() or DEFAULT_EMPTY_SCENARIO


def _localized_user_scenario(user_scenario: str, *, locale: str = "zh_CN") -> str:
    cleaned = (user_scenario or "").strip()
    if cleaned:
        return cleaned
    return PROMPT_CATALOG.translate("session.default_empty_scenario", locale=locale)


def _compose_runtime_template(
    system_template: str,
    user_scenario: str,
    effect_context: SelectedEffectContext | None = None,
    *,
    locale: str | None = None,
    output_format: str = DEFAULT_DIALOG_FORMAT_ID,
) -> str:
    effective_locale = (
        normalize_lang(locale) if locale else resolve_template_locale()
    )
    active_translate = _resolve_runtime_hook(
        "translate_template", _default_translate_template
    )
    catalog = None
    if effect_context is not None:
        effect_translate = (
            (lambda key, **kw: active_translate(key, locale=effective_locale, **kw))
            if locale is not None and active_translate is _default_translate_template
            else active_translate
        )
        catalog = EffectCatalogContext(
            effects=tuple(
                EffectCatalogEntry(item.label, item.kind, item.modes)
                for item in effect_context.catalog
            ),
            translate=effect_translate,
        )
    resolved_output_format = normalize_output_format(output_format)
    if resolved_output_format != DEFAULT_DIALOG_FORMAT_ID:
        reminder_text = format_reminder(
            resolved_output_format,
            locale=effective_locale if locale is not None else None,
        )
    else:
        active_reminder = _resolve_runtime_hook(
            "json_format_reminder", _default_json_format_reminder
        )
        reminder_text = (
            active_reminder(locale=effective_locale)
            if locale is not None and active_reminder is _default_json_format_reminder
            else active_reminder()
        )
    context = RuntimePromptContext(
        system_template=(system_template or "").rstrip(),
        user_scenario=_localized_user_scenario(user_scenario, locale=effective_locale),
        json_reminder=reminder_text,
        effect_catalog=catalog,
        locale=effective_locale,
    )
    return build_runtime_prompt_section().render(context) + "\n"


def _normalize_hash_character_names(character_names: Any = None) -> list[str]:
    if not isinstance(character_names, list):
        return []
    names = {str(item).strip() for item in character_names if str(item).strip()}
    return sorted(names)


def _history_id_from_scenario(
    user_scenario: str,
    character_names: Any = None,
) -> str:
    stable = {
        "characters": _normalize_hash_character_names(character_names),
        "scenario": _effective_user_scenario(user_scenario),
    }
    return hashlib.md5(
        json.dumps(stable, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    ).hexdigest()


def _latest_history_json(history_dir: str) -> Path | None:
    path = Path(history_dir)
    if not path.is_dir():
        return None
    candidates: list[tuple[Path, float]] = [
        (item, item.stat().st_mtime) for item in path.glob("*.json") if item.is_file()
    ]
    candidates.extend(
        (
            item,
            max(
                child.stat().st_mtime
                for child in (
                    item / ACTIVE_HISTORY_FILENAME,
                    item / BRANCH_TREE_FILENAME,
                    item / "history.db",
                    item / f"{ACTIVE_HISTORY_FILENAME}.tmp",
                )
                if child.is_file()
            ),
        )
        for item in path.iterdir()
        if item.is_dir()
        and any(
            (item / name).is_file()
            for name in (
                ACTIVE_HISTORY_FILENAME,
                BRANCH_TREE_FILENAME,
                "history.db",
                f"{ACTIVE_HISTORY_FILENAME}.tmp",
            )
        )
    )
    candidates.extend(
        (item.parent / item.name[:-4], item.stat().st_mtime)
        for item in path.glob("*.json.tmp")
        if item.is_file()
    )
    if not candidates:
        return None
    return max(candidates, key=lambda item: item[1])[0]
