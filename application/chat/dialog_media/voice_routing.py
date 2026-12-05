"""Shared multi-tone ``{tag}`` voice reference resolution and segmentation helpers."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from sdk.host.voice_tags import (
    normalize_voice_trigger_tag,
    split_voice_tone_segments,
)


def is_remote_gpt_sovits(provider: str | None, url: str | None) -> bool:
    """Return True when the active TTS backend is a remote GPT-SoVITS worker."""
    clean_provider = str(provider or "").strip().lower()
    host = (urlparse(str(url or "")).hostname or "").lower()
    return clean_provider == "kaggle-gpt-sovits" or (
        clean_provider == "gpt-sovits"
        and host not in {"", "127.0.0.1", "localhost", "0.0.0.0", "::1"}
    )


def resolve_voice_references_by_tag(
    character: Any,
    *,
    default_prompt_text: str | None,
    default_prompt_lang: str | None,
    is_remote: bool,
    path_resolver: Callable[[str | Path | None], str],
) -> dict[str, tuple[str, str | None, str | None]]:
    """Index usable character ``voice_references`` entries by normalized ``trigger_tag``."""
    raw_refs = getattr(character, "voice_references", None) or ()
    resolved: dict[str, tuple[str, str | None, str | None]] = {}
    for ref in raw_refs:
        raw_tag = (
            ref.get("trigger_tag")
            if isinstance(ref, dict)
            else getattr(ref, "trigger_tag", "")
        )
        tag = normalize_voice_trigger_tag(raw_tag, coerce=True)
        raw_path = (
            ref.get("path")
            if isinstance(ref, dict)
            else getattr(ref, "path", "")
        )
        raw_path_str = str(raw_path or "").strip()
        if not tag or not raw_path_str:
            continue
        if is_remote and not raw_path_str.startswith("/kaggle/"):
            continue
        abs_path = path_resolver(raw_path_str)
        if not abs_path:
            continue
        if not abs_path.startswith("/kaggle/") and not Path(abs_path).is_file():
            continue
        ref_text = (
            ref.get("text")
            if isinstance(ref, dict)
            else getattr(ref, "text", "")
        )
        ref_lang = (
            ref.get("lang")
            if isinstance(ref, dict)
            else getattr(ref, "lang", "")
        )
        resolved[tag] = (
            abs_path,
            str(ref_text or "").strip() or default_prompt_text,
            str(ref_lang or "").strip() or default_prompt_lang,
        )
    return resolved


def build_voice_tone_tts_calls(
    speech_text: str,
    *,
    voice_ref_by_tag: dict[str, tuple[str, str | None, str | None]],
    default_ref_audio: str,
    default_prompt_text: str | None,
    default_prompt_lang: str | None,
    remove_parentheses: Callable[[str], str] | None = None,
    split_sentences: Callable[[str], list[str]] | None = None,
    fallback_leading_tag: str | None = None,
) -> list[tuple[str, str, str | None, str | None]]:
    """Split ``speech_text`` into ordered ``(text, ref_audio, prompt_text, prompt_lang)`` tuples."""
    raw_segments = split_voice_tone_segments(speech_text)
    if (
        fallback_leading_tag
        and raw_segments
        and all(tag is None for tag, _ in raw_segments)
        and fallback_leading_tag in voice_ref_by_tag
    ):
        raw_segments = [(fallback_leading_tag, seg) for _t, seg in raw_segments]

    calls: list[tuple[str, str, str | None, str | None]] = []
    for tone_tag, seg_text in raw_segments:
        clean_seg = remove_parentheses(seg_text) if remove_parentheses else seg_text
        if not str(clean_seg or "").strip():
            continue
        if tone_tag and tone_tag in voice_ref_by_tag:
            seg_ref, seg_prompt, seg_lang = voice_ref_by_tag[tone_tag]
        else:
            seg_ref, seg_prompt, seg_lang = (
                default_ref_audio,
                default_prompt_text,
                default_prompt_lang,
            )
        sub_sentences = (split_sentences(clean_seg) if split_sentences else None) or [clean_seg]
        for sentence in sub_sentences:
            calls.append((sentence, seg_ref, seg_prompt, seg_lang))
    return calls


__all__ = [
    "build_voice_tone_tts_calls",
    "is_remote_gpt_sovits",
    "resolve_voice_references_by_tag",
]
