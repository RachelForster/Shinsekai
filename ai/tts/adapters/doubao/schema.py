"""Settings of the Doubao TTS adapter, as the settings page shows them.

Which emotion cue styles a voice can use depends on the model: 3.0 reads ``[tags]``, voices
cloned for 2.0 (``seed-icl-…``) take tone descriptions over spans of the line, and official 2.0
voices take tags or a voice instruction. ``choiceWhen`` lets the page offer only the styles the
model in the form can use; the adapter applies the same rule to a saved style it cannot use.
Each setting shows only while the model in the form uses it: the 3.0-only knobs sit in an
``advanced`` section that shows while the model is 3.0, and the endpoint URL, which only 1.0/2.0
requests go to (3.0 has its own fixed address), hides while it is 3.0.
"""

from __future__ import annotations

from typing import Any

from ai.tts.adapters.doubao.seed_tts3 import TTS3_MODEL_PREFIXES
from config.providers.tts_emotion_cues import (
    EMOTION_CUE_INLINE_TAGS,
    EMOTION_CUE_STYLES,
    EMOTION_CUE_TONE_SEGMENTS,
    EMOTION_CUE_VOICE_INSTRUCTION,
)

DEFAULT_DOUBAO_TTS_BASE_URL = "https://openspeech.bytedance.com/api/v3/tts/unidirectional"
DEFAULT_DOUBAO_TTS_MODEL = "seed-tts-2.0"
DEFAULT_DOUBAO_TTS_VOICE = "zh_female_vv_uranus_bigtts"
CLONE_V2_MODEL_PREFIXES: tuple[str, ...] = ("seed-icl",)
RESPONSE_FORMATS = ("mp3", "wav", "ogg_opus")
SAMPLE_RATES = (24000, 32000, 16000, 48000)
TTS3_DEFAULT_SPEED_SCALE = 1.0

_ON_TTS3 = {"field": "model", "prefixes": list(TTS3_MODEL_PREFIXES)}
_OFF_TTS3 = {"field": "model", "notPrefixes": list(TTS3_MODEL_PREFIXES)}
_STYLE_WHEN: dict[str, dict[str, Any]] = {
    EMOTION_CUE_INLINE_TAGS: {"field": "model", "notPrefixes": list(CLONE_V2_MODEL_PREFIXES)},
    EMOTION_CUE_TONE_SEGMENTS: {"field": "model", "prefixes": list(CLONE_V2_MODEL_PREFIXES)},
    EMOTION_CUE_VOICE_INSTRUCTION: {
        "field": "model",
        "notPrefixes": [*CLONE_V2_MODEL_PREFIXES, *TTS3_MODEL_PREFIXES],
    },
}


def _advanced(field: dict[str, Any]) -> dict[str, Any]:
    return {**field, "section": "advanced", "visibleWhen": _ON_TTS3}


def doubao_tts_config_schema() -> dict[str, dict[str, Any]]:
    return {
        "api_key": {
            "type": "str",
            "label": "API Key",
            "labelKey": "api.tts.cloud.extra.apiKey",
            "secret": True,
            "default": "",
        },
        "model": {
            "type": "str",
            "label": "Resource ID / Model",
            "labelKey": "api.tts.cloud.extra.model",
            "descriptionKey": "api.tts.cloud.extra.doubaoModelDesc",
            "default": DEFAULT_DOUBAO_TTS_MODEL,
        },
        "voice": {
            "type": "str",
            "label": "Default Speaker / Voice ID",
            "labelKey": "api.tts.cloud.extra.voice",
            "descriptionKey": "api.tts.cloud.extra.voiceDesc",
            "default": DEFAULT_DOUBAO_TTS_VOICE,
        },
        "base_url": {
            "type": "str",
            "label": "API Endpoint URL",
            "labelKey": "api.tts.cloud.extra.baseUrl",
            "default": DEFAULT_DOUBAO_TTS_BASE_URL,
            "visibleWhen": _OFF_TTS3,
        },
        "character_voices": {
            "type": "str",
            "label": "Per-character Speaker IDs",
            "labelKey": "api.tts.cloud.extra.characterVoices",
            "descriptionKey": "api.tts.cloud.extra.characterVoicesDesc",
            "default": "",
        },
        "response_format": {
            "type": "str",
            "label": "Audio Format",
            "labelKey": "api.tts.cloud.extra.responseFormat",
            "choices": list(RESPONSE_FORMATS),
            "default": "mp3",
        },
        "sample_rate": {
            "type": "str",
            "label": "Sample Rate",
            "labelKey": "api.tts.cloud.extra.sampleRate",
            "choices": [str(rate) for rate in SAMPLE_RATES],
            "default": "24000",
        },
        "emotion_cue_style": {
            "type": "str",
            "label": "Emotion cue style",
            "labelKey": "api.tts.cloud.extra.emotionCueStyle",
            "descriptionKey": "api.tts.cloud.extra.emotionCueStyleDesc",
            "choices": list(EMOTION_CUE_STYLES),
            "choiceLabelKeys": {
                style: f"api.tts.cloud.extra.emotionCueStyle.{style}" for style in EMOTION_CUE_STYLES
            },
            "choiceWhen": _STYLE_WHEN,
            "default": EMOTION_CUE_INLINE_TAGS,
        },
        "request_timeout": {
            "type": "float",
            "label": "Request Timeout",
            "labelKey": "api.tts.cloud.extra.requestTimeout",
            "descriptionKey": "api.tts.cloud.extra.requestTimeoutDesc",
            "default": 60.0,
            "min": 5.0,
            "max": 300.0,
            "step": 5.0,
        },
        "tts3_similarity_boost": _advanced(
            {
                "type": "bool",
                "label": "Closer to the original voice",
                "labelKey": "api.tts.cloud.extra.tts3SimilarityBoost",
                "descriptionKey": "api.tts.cloud.extra.tts3SimilarityBoostDesc",
                "default": True,
            }
        ),
        "tts3_shared_context": _advanced(
            {
                "type": "bool",
                "label": "Lines share context",
                "labelKey": "api.tts.cloud.extra.tts3SharedContext",
                "descriptionKey": "api.tts.cloud.extra.tts3SharedContextDesc",
                "default": True,
            }
        ),
        "tts3_fidelity_boost": _advanced(
            {
                "type": "bool",
                "label": "Quality first",
                "labelKey": "api.tts.cloud.extra.tts3FidelityBoost",
                "descriptionKey": "api.tts.cloud.extra.tts3FidelityBoostDesc",
                # On, 3.0 reads only about 36 of its emotion tags; off, about 82.
                "default": False,
            }
        ),
        "tts3_speed_scale": _advanced(
            {
                "type": "float",
                "label": "3.0 speed",
                "labelKey": "api.tts.cloud.extra.tts3SpeedScale",
                "descriptionKey": "api.tts.cloud.extra.tts3SpeedScaleDesc",
                "default": TTS3_DEFAULT_SPEED_SCALE,
                "min": 0.5,
                "max": 2.0,
                "step": 0.05,
            }
        ),
        "tts3_pitch": _advanced(
            {
                "type": "int",
                "label": "Pitch",
                "labelKey": "api.tts.cloud.extra.tts3Pitch",
                "descriptionKey": "api.tts.cloud.extra.tts3PitchDesc",
                "default": 0,
                "min": -12,
                "max": 12,
                "step": 1,
            }
        ),
        "tts3_volume": _advanced(
            {
                "type": "float",
                "label": "Volume",
                "labelKey": "api.tts.cloud.extra.tts3Volume",
                "descriptionKey": "api.tts.cloud.extra.tts3VolumeDesc",
                "default": 1.0,
                "min": 0.5,
                "max": 2.0,
                "step": 0.05,
            }
        ),
    }


__all__ = [
    "CLONE_V2_MODEL_PREFIXES",
    "DEFAULT_DOUBAO_TTS_BASE_URL",
    "DEFAULT_DOUBAO_TTS_MODEL",
    "DEFAULT_DOUBAO_TTS_VOICE",
    "RESPONSE_FORMATS",
    "SAMPLE_RATES",
    "TTS3_DEFAULT_SPEED_SCALE",
    "doubao_tts_config_schema",
]
