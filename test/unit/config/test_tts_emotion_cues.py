"""Doubao's old cue switches become one emotion cue style, in saved configs and in the adapter."""

from __future__ import annotations

import pytest

from config.models import ApiConfig
from config.providers.tts_emotion_cues import migrate_emotion_cue_extras, resolve_emotion_cue_style

pytestmark = pytest.mark.unit


@pytest.mark.parametrize(
    ("inline", "instruction", "style"),
    [
        (None, None, "inline_tags"),
        (True, False, "inline_tags"),
        (True, True, "inline_tags"),
        (False, None, "voice_instruction"),
        (False, True, "voice_instruction"),
        ("false", "false", "off"),
        (False, False, "off"),
    ],
)
def test_old_switches_map_to_one_style(inline, instruction, style) -> None:
    assert resolve_emotion_cue_style(enable_inline_tags=inline, enable_voice_instruction=instruction) == style


def test_a_known_style_wins_over_old_switches_and_unknown_ones_fall_back() -> None:
    assert resolve_emotion_cue_style("OFF", enable_inline_tags=True) == "off"
    assert resolve_emotion_cue_style("shouting", enable_inline_tags=False, enable_voice_instruction=False) == "off"


def test_saved_doubao_extras_are_migrated_and_other_engines_are_left_alone() -> None:
    config = ApiConfig(
        tts_extra_configs={
            "doubao-tts": {"enable_voice_instruction": False, "enable_inline_tags": True, "voice": "v"},
            "fish-audio-cloud": {"enable_inline_tags": False},
        }
    )

    assert config.tts_extra_configs["doubao-tts"] == {"voice": "v", "emotion_cue_style": "inline_tags"}
    assert config.tts_extra_configs["fish-audio-cloud"] == {"enable_inline_tags": False}


def test_a_saved_style_is_kept_and_extras_without_old_switches_are_untouched() -> None:
    assert migrate_emotion_cue_extras({"emotion_cue_style": "off", "enable_inline_tags": True}) == {
        "emotion_cue_style": "off"
    }
    config = ApiConfig(tts_extra_configs={"doubao-tts": {"enable_inline_tags": False, "enable_voice_instruction": False}})
    assert config.tts_extra_configs["doubao-tts"] == {"emotion_cue_style": "off"}


def test_removed_two_step_and_motion_keys_are_dropped_silently_and_not_written_back() -> None:
    saved = {"voice": "v", "emotion_cue_two_step": False, "stage_cue_motion": False, "emotion_cue_style": "off"}

    assert migrate_emotion_cue_extras(saved) == {"voice": "v", "emotion_cue_style": "off"}
    assert migrate_emotion_cue_extras({"emotion_cue_two_step": False}) == {}
    config = ApiConfig(tts_extra_configs={"doubao-tts": saved, "fish-audio-cloud": {"stage_cue_motion": False}})

    assert config.tts_extra_configs["doubao-tts"] == {"voice": "v", "emotion_cue_style": "off"}
    assert config.tts_extra_configs["fish-audio-cloud"] == {"stage_cue_motion": False}
    dumped = config.model_dump()["tts_extra_configs"]["doubao-tts"]
    assert "emotion_cue_two_step" not in dumped and "stage_cue_motion" not in dumped
    assert ApiConfig.model_validate(config.model_dump()).tts_extra_configs["doubao-tts"] == dumped
