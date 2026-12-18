"""A fixed recording tells the playback ledger which words it plays, as a synthesized clip does."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from application.chat.dialog_media import DefaultTtsGenerationStrategy, ResolvedSpriteAsset, TtsGenerationRequest
from application.runtime.playback_settlement import PlaybackSettlement
from sdk.messages import LLMDialogMessage

pytestmark = pytest.mark.unit


def _request(tmp_path, *, manager, playback, voice_type: str, voice_text: str = "") -> TtsGenerationRequest:
    voice = tmp_path / "fixed.wav"
    voice.write_bytes(b"audio")
    return TtsGenerationRequest(
        runtime=SimpleNamespace(tts_manager=manager, playback=playback),
        character=SimpleNamespace(refer_audio_path="", prompt_text="", prompt_lang="zh", name="Alice"),
        character_name="Alice",
        message=LLMDialogMessage(name="Alice", text="Hello there", asset_id="1"),
        sprite=ResolvedSpriteAsset(
            asset_id="1", index=0, value={}, voice_type=voice_type, voice_path=str(voice), voice_text=voice_text,
        ),
    )


@pytest.mark.parametrize(
    ("manager_available", "voice_type", "voice_text", "said"),
    [
        (True, "preset", "Recorded line", "Recorded line"),  # what the stage shows for a preset
        (False, "preset", "Recorded line", "Recorded line"),
        (True, "preset", "", "Hello there"),
        (False, "preset", "", "Hello there"),
        (False, "fallback", "", "Hello there"),  # played only when no voice engine is available
    ],
)
def test_a_fixed_recording_registers_the_words_it_plays(tmp_path, manager_available, voice_type, voice_text, said):
    noted: list[tuple[str, str]] = []
    request = _request(
        tmp_path,
        manager=MagicMock() if manager_available else None,
        playback=SimpleNamespace(note_clip=lambda path, text: noted.append((path, text))),
        voice_type=voice_type,
        voice_text=voice_text,
    )

    [audio_path] = list(DefaultTtsGenerationStrategy().generate(request))

    assert noted == [(audio_path, said)]


def test_the_ledger_quotes_the_recording_for_its_segment(tmp_path):
    settlement = PlaybackSettlement()
    settlement.open_turn(7, "h7")
    request = _request(
        tmp_path, manager=MagicMock(), playback=settlement, voice_type="preset", voice_text="Recorded line",
    )
    [audio_path] = list(DefaultTtsGenerationStrategy().generate(request))

    settlement.presenting(SimpleNamespace(
        turn_id=7, dialog_id="d1", segment_index=0, audio_path=audio_path, is_final_segment=True, voice_failed=False,
    ))

    [record] = settlement.ledger.turn_segments(7)
    assert record.spoken_text == "Recorded line"
