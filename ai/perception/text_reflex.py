"""Lightweight cloud text-only micro-reflex generator for text-dominant watching modes."""

from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
import json
import re

from ai.llm.template.integrations.localization import LocaleInput, resolve_dynamic_locale
from ai.llm.template.perception import render_text_micro_reflex_messages
from ai.perception.cloud_summary import CloudTextCompletionFn
from core.perception.models import ReflexDecision

_CODE_FENCE_RE = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)


def _norm_key(text: str) -> str:
    return "".join(ch.casefold() for ch in str(text or "") if ch.isalnum())


def parse_text_micro_reflex_json(
    raw_text: str,
    *,
    allowed_sprite_ids: Collection[int] | None = None,
    subtitles: Sequence[str] = (),
) -> ReflexDecision | None:
    """Parse `{"sprite_id": ..., "bark": ...}` returned by the cloud micro-reflex call."""
    cleaned = _CODE_FENCE_RE.sub("", str(raw_text or "").strip()).strip()
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start == -1 or end <= start:
        return None
    try:
        parsed = json.loads(cleaned[start : end + 1])
    except json.JSONDecodeError:
        return None
    if not isinstance(parsed, dict):
        return None

    bark_raw = parsed.get("bark")
    bark = str(bark_raw).strip() if isinstance(bark_raw, str) else ""
    if not bark:
        return None
    bark = bark[:28].rstrip()
    spoken_key = _norm_key(bark)
    if len(spoken_key) >= 4 and any(spoken_key == _norm_key(line) for line in subtitles):
        return None

    sprite_id: int | None = None
    raw_sprite = parsed.get("sprite_id")
    if isinstance(raw_sprite, int) and not isinstance(raw_sprite, bool):
        sprite_id = raw_sprite
    elif isinstance(raw_sprite, str) and raw_sprite.strip().lstrip("-").isdigit():
        sprite_id = int(raw_sprite.strip())
    if sprite_id is not None and allowed_sprite_ids is not None and sprite_id not in allowed_sprite_ids:
        sprite_id = None

    return ReflexDecision(act=True, sprite_id=sprite_id, bark=bark)


def generate_text_micro_reflex(
    *,
    cloud_complete: CloudTextCompletionFn,
    subtitles: Sequence[str],
    character_name: str,
    voice_style: str = "",
    sprite_choices: Mapping[int, str] | None = None,
    recent_barks: Sequence[str] = (),
    locale: LocaleInput = None,
) -> ReflexDecision | None:
    """Run a tiny text-only cloud completion and parse a silent bubble/sprite reaction."""
    clean_subs = tuple(s.strip() for s in subtitles if str(s or "").strip())
    if not clean_subs:
        return None
    resolved_locale = resolve_dynamic_locale(locale) if locale is not None else "zh_CN"
    messages = render_text_micro_reflex_messages(
        character_name=character_name,
        voice_style=voice_style,
        sprite_choices=sprite_choices,
        subtitles=clean_subs[-6:],
        recent_barks=tuple(recent_barks),
        locale=resolved_locale,
    )
    raw = cloud_complete(messages)
    allowed = set(sprite_choices.keys()) if sprite_choices else None
    return parse_text_micro_reflex_json(
        raw,
        allowed_sprite_ids=allowed,
        subtitles=clean_subs,
    )


__all__ = [
    "generate_text_micro_reflex",
    "parse_text_micro_reflex_json",
]
