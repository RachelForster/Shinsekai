"""Shared, runtime-independent character TTS segment planning and execution."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import nullcontext
from dataclasses import dataclass
from pathlib import Path
import time
from typing import Any

from ai.tts.model_session import tts_model_session
from ai.tts.voice_tags import strip_inline_voice_tags
from application.runtime.latency.probe import TTS_SEGMENT_EVENT, TTS_SYNTHESIS_MEASURE, log_timed_call
from sdk.host.voice_tags import strip_voice_tone_tags
from .voice_routing import (
    build_voice_tone_tts_calls,
    resolve_voice_references_by_tag,
)


@dataclass(frozen=True, slots=True)
class PlannedTtsSegment:
    """One resolved speech segment and its matching reference voice."""

    text: str
    ref_audio_path: str
    prompt_text: str | None
    prompt_lang: str | None


@dataclass(frozen=True, slots=True)
class TtsPlan:
    """Complete synthesis plan for a character line, independent of ``AppRuntime``."""

    character_name: str
    model_switch_payload: dict[str, str]
    segments: tuple[PlannedTtsSegment, ...]
    speed_factor: float | int = 1.0
    voice_instruct: str = ""


def build_character_model_payload(
    character: Any,
    character_name: str,
    *,
    path_resolver: Callable[[str | Path | None], str],
) -> dict[str, str]:
    """Build the ``TTSManager.switch_model`` payload for ``character``."""
    return {
        "character_name": character_name,
        "gpt_model_path": path_resolver(getattr(character, "gpt_model_path", "")),
        "sovits_model_path": path_resolver(getattr(character, "sovits_model_path", "")),
    }


def plan_character_tts(
    *,
    character: Any,
    character_name: str,
    speech_text: str,
    path_resolver: Callable[[str | Path | None], str],
    is_remote: bool,
    default_ref_audio: str | None = None,
    default_prompt_text: str | None = None,
    default_prompt_lang: str | None = None,
    voice_instruct: str = "",
    fallback_leading_tag: str | None = None,
    remove_parentheses: Callable[[str], str] | None = None,
    split_sentences: Callable[[str], list[str]] | None = None,
) -> TtsPlan:
    """Plan ordered TTS segments, handling tone-tag routing and text normalization."""
    resolved_ref = (
        path_resolver(getattr(character, "refer_audio_path", ""))
        if default_ref_audio is None
        else default_ref_audio
    )
    resolved_prompt = (
        getattr(character, "prompt_text", "")
        if default_prompt_text is None
        else default_prompt_text
    )
    resolved_lang = (
        getattr(character, "prompt_lang", "")
        if default_prompt_lang is None
        else default_prompt_lang
    )
    model_payload = build_character_model_payload(
        character,
        character_name,
        path_resolver=path_resolver,
    )
    speed_factor = getattr(character, "speech_speed", 1.0)
    clean_instruct = str(voice_instruct or "").strip()

    voice_ref_by_tag = resolve_voice_references_by_tag(
        character,
        default_prompt_text=resolved_prompt,
        default_prompt_lang=resolved_lang,
        is_remote=is_remote,
        path_resolver=path_resolver,
    )
    has_configured_voice_refs = bool(getattr(character, "voice_references", None))

    segments: list[PlannedTtsSegment] = []
    if has_configured_voice_refs or voice_ref_by_tag:
        calls = build_voice_tone_tts_calls(
            speech_text,
            voice_ref_by_tag=voice_ref_by_tag,
            default_ref_audio=resolved_ref,
            default_prompt_text=resolved_prompt,
            default_prompt_lang=resolved_lang,
            remove_parentheses=remove_parentheses,
            split_sentences=split_sentences,
            fallback_leading_tag=fallback_leading_tag,
        )
        segments = [
            PlannedTtsSegment(
                text=seg_text,
                ref_audio_path=seg_ref,
                prompt_text=seg_prompt,
                prompt_lang=seg_lang,
            )
            for seg_text, seg_ref, seg_prompt, seg_lang in calls
        ]
    else:
        cleaned = strip_voice_tone_tags(speech_text)
        if cleaned.strip() and remove_parentheses is not None:
            cleaned = remove_parentheses(cleaned)
        if cleaned.strip():
            sentences = (
                split_sentences(cleaned) if split_sentences is not None else None
            ) or [cleaned]
            segments = [
                PlannedTtsSegment(
                    text=sentence,
                    ref_audio_path=resolved_ref,
                    prompt_text=resolved_prompt,
                    prompt_lang=resolved_lang,
                )
                for sentence in sentences
            ]

    return TtsPlan(
        character_name=character_name,
        model_switch_payload=model_payload,
        segments=tuple(segments),
        speed_factor=speed_factor,
        voice_instruct=clean_instruct,
    )


def execute_tts_plan(
    plan: TtsPlan,
    *,
    manager: Any,
    endpoint: str = "",
    manage_session: bool = True,
    text_processor: Any = None,
    pass_text_processor: bool = False,
    decide_language: Callable[[str], str] | None = None,
    before_switch: Callable[[], None] | None = None,
    before_segment: Callable[[int, PlannedTtsSegment], None] | None = None,
    cancelled: Callable[[], bool] | None = None,
) -> Iterator[str]:
    """Execute a ``TtsPlan`` against ``manager`` and yield generated paths.

    Once ``cancelled()`` is true no further segment is synthesized and a segment that comes back
    after it is not yielded: the generator just ends.
    """
    def stop() -> bool:
        return cancelled is not None and cancelled()

    adapter = getattr(manager, "tts_adapter", None)
    session_ctx = (
        tts_model_session(adapter, endpoint)
        if manage_session and adapter is not None
        else nullcontext()
    )
    extra_tts_kwargs = (
        {"voice_instruct": plan.voice_instruct} if plan.voice_instruct else {}
    )
    with session_ctx:
        if stop():
            return
        if before_switch is not None:
            before_switch()
        manager.switch_model(plan.model_switch_payload)
        for index, segment in enumerate(plan.segments):
            if stop():
                return
            if before_segment is not None:
                before_segment(index, segment)
            if decide_language is not None:
                lang_probe = strip_inline_voice_tags(segment.text) or segment.text
                manager.set_language(decide_language(lang_probe))
            call_kwargs: dict[str, Any] = {
                "ref_audio_path": segment.ref_audio_path,
                "prompt_text": segment.prompt_text,
                "prompt_lang": segment.prompt_lang,
                "character_name": plan.character_name,
                "speed_factor": plan.speed_factor,
                **extra_tts_kwargs,
            }
            if pass_text_processor:
                call_kwargs["text_processor"] = text_processor
            started = time.monotonic()
            audio_path = ""
            try:
                audio_path = manager.generate_tts(segment.text, **call_kwargs)
            finally:
                log_timed_call(
                    TTS_SEGMENT_EVENT,
                    time.monotonic() - started,
                    measure=TTS_SYNTHESIS_MEASURE,
                    adapter=type(adapter).__name__ if adapter is not None else "",
                    chars=len(segment.text),
                    clip_index=index,
                    clips=len(plan.segments),
                    ok=bool(audio_path),
                )
            if stop():
                return
            yield audio_path or ""


__all__ = [
    "PlannedTtsSegment",
    "TtsPlan",
    "build_character_model_payload",
    "execute_tts_plan",
    "plan_character_tts",
]
