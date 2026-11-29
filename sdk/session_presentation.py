"""Read-only presentation contract exposed by the host to SessionBehavior plugins."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class SessionPresentationProfile:
    """Host session dialog format, media selection mode, and TTS translation rules."""

    output_format: str = "json_v1"
    media_selection_mode: str = "indexed"
    locale: str = "zh_CN"
    voice_language: str = "ja"
    use_llm_translation: bool = False
    target_voice_name: str = ""
    schema_hint: str = ""
    format_reminder: str = ""
    response_format_type: str = "text"


__all__ = ["SessionPresentationProfile"]
