"""Which voice cues the main reply writes itself, and the prompt section that asks for them.

A voiced line's emotion cue (inline voice tags or a voice direction) is written either by the main
reply or, per line, by the stage director (``stage_director``). This decides the reply's share and
renders the existing voice-style section (``TTS_STYLE_CONTEXT_SPEC``) for it:

* turns whose lines go to the director (chat turns, ``tts_style`` before each reply): a two-step
  engine leaves every cue to the director; with the director on, the reply is not asked for the
  cue the director writes for this engine and keeps any other one (free-wording inline tags the
  director cannot write);
* turns whose lines never reach the director (``directed=False``; the Novel Theater adaptation,
  whose lines are scripted): the reply writes every cue the engine takes, two-step engines included.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from ai.llm.template.integrations.localization import resolve_template_locale
from ai.llm.template.session import (
    STAGE_CUE_INLINE_TAGS,
    STAGE_CUE_NONE,
    STAGE_CUE_TONE_SEGMENTS,
    STAGE_CUE_VOICE_INSTRUCTION,
    TTS_STYLE_CONTEXT_SPEC,
    TtsStyleContextPromptContext,
)
from application.chat.dialog_media.stage_director import director_voice_cue_style
from sdk.adapters.dialog_format import DEFAULT_DIALOG_FORMAT_ID


def _director_style(tts_adapter: Any, config: Any, *, directed: bool, enabled: bool | None) -> str | None:
    """The cue the director writes for this engine's lines; ``None`` when it writes all of them."""
    if not directed:
        return STAGE_CUE_NONE
    if getattr(tts_adapter, "two_step_emotion_cues", False) is True:
        return None
    return director_voice_cue_style(tts_adapter, config, enabled=enabled)


def reply_voice_cue_guidance(
    tts_adapter: Any,
    *,
    config: Any,
    output_format_id: str = DEFAULT_DIALOG_FORMAT_ID,
    directed: bool = True,
    director_enabled: bool | None = None,
) -> str:
    """The voice-style section for the reply, or ``""`` when the reply writes no voice cue.

    ``director_enabled`` is the session's director switch; ``None`` reads ``config`` as it is now.
    """
    if tts_adapter is None:
        return ""
    director_style = _director_style(tts_adapter, config, directed=directed, enabled=director_enabled)
    if director_style is None:
        return ""
    supports_inline = bool(getattr(tts_adapter, "supports_inline_voice_tags", False)) and director_style not in (
        STAGE_CUE_INLINE_TAGS,
        STAGE_CUE_TONE_SEGMENTS,
    )
    supports_instruct = (
        bool(getattr(tts_adapter, "supports_voice_instruction", False))
        and director_style != STAGE_CUE_VOICE_INSTRUCTION
    )
    if not (supports_inline or supports_instruct):
        return ""
    raw_groups = getattr(tts_adapter, "inline_voice_tag_groups", None) if supports_inline else None
    groups = raw_groups if isinstance(raw_groups, Mapping) else {}
    return TTS_STYLE_CONTEXT_SPEC.render_system(
        TtsStyleContextPromptContext(
            supports_inline_voice_tags=supports_inline,
            inline_voice_tag_groups=tuple(
                (str(kind), tuple(str(tag) for tag in tags)) for kind, tags in groups.items() if tags
            ),
            supports_voice_instruction=supports_instruct,
            output_format_id=str(output_format_id or DEFAULT_DIALOG_FORMAT_ID),
            locale=resolve_template_locale(config),
        )
    ).strip()


__all__ = ["reply_voice_cue_guidance"]
