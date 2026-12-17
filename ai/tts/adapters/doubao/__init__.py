"""Doubao TTS 2.0/3.0 protocol helpers, emotion cue schemas, and voice tags."""

from __future__ import annotations

from ai.tts.adapters.doubao.schema import (
    CLONE_V2_MODEL_PREFIXES,
    DEFAULT_DOUBAO_TTS_BASE_URL,
    DEFAULT_DOUBAO_TTS_MODEL,
    DEFAULT_DOUBAO_TTS_VOICE,
    RESPONSE_FORMATS,
    SAMPLE_RATES,
    TTS3_DEFAULT_SPEED_SCALE,
    doubao_tts_config_schema,
)
from ai.tts.adapters.doubao.seed_tts3 import (
    TTS3_BASE_URL,
    TTS3_DEFAULT_MODEL_ID,
    TTS3_MODEL_PREFIXES,
    build_tts3_payload,
    decode_tts3_body,
    is_tts3_model,
    pcm_to_wav,
    tts3_model_id,
    tts3_url,
    tts3_wire_format,
)
from ai.tts.adapters.doubao.tone_cues import (
    EXPRESSIVE_MODEL,
    MAX_SEGMENTS_PER_REQUEST,
    MAX_TONE_CHARS,
    TONE_SEGMENT_RE,
    can_join_audio,
    clean_tone,
    format_tone_segments,
    has_tone_segments,
    join_audio,
    split_tone_requests,
    strip_tone_segments,
)
from ai.tts.adapters.doubao.voice_tags import DOUBAO_VOICE_TAG_GROUPS, clean_doubao_voice_tags

__all__ = [
    "CLONE_V2_MODEL_PREFIXES",
    "DEFAULT_DOUBAO_TTS_BASE_URL",
    "DEFAULT_DOUBAO_TTS_MODEL",
    "DEFAULT_DOUBAO_TTS_VOICE",
    "DOUBAO_VOICE_TAG_GROUPS",
    "EXPRESSIVE_MODEL",
    "MAX_SEGMENTS_PER_REQUEST",
    "MAX_TONE_CHARS",
    "RESPONSE_FORMATS",
    "SAMPLE_RATES",
    "TONE_SEGMENT_RE",
    "TTS3_BASE_URL",
    "TTS3_DEFAULT_MODEL_ID",
    "TTS3_DEFAULT_SPEED_SCALE",
    "TTS3_MODEL_PREFIXES",
    "build_tts3_payload",
    "can_join_audio",
    "clean_doubao_voice_tags",
    "clean_tone",
    "decode_tts3_body",
    "doubao_tts_config_schema",
    "format_tone_segments",
    "has_tone_segments",
    "is_tts3_model",
    "join_audio",
    "pcm_to_wav",
    "split_tone_requests",
    "strip_tone_segments",
    "tts3_model_id",
    "tts3_url",
    "tts3_wire_format",
]
