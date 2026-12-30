"""A line may name a character by its display name; only showing the line goes by that name."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from application.chat.dialog_media import ResolvedSpriteAsset
from application.chat.presentation.character_lookup import find_line_speaker
from application.chat.presentation.handlers.dialog_media import CharacterMediaHandler
from config.models import Character
from sdk.messages import LLMDialogMessage

pytestmark = pytest.mark.unit


def _character(name: str, **fields) -> Character:
    return Character(name=name, color="#123456", sprite_prefix=name.lower(), **fields)


def _config(*characters: Character) -> SimpleNamespace:
    by_name = {character.name: character for character in characters}
    return SimpleNamespace(config=SimpleNamespace(characters=list(characters)), get_character_by_name=by_name.get)


def test_a_line_finds_its_speaker_by_the_display_name() -> None:
    gemini = _character("Gemini", display_name="星然")
    mika = _character("Mika")
    config = _config(gemini, mika)
    assert find_line_speaker(config, " 星然 ") is gemini
    assert find_line_speaker(config, "Mika") is mika
    assert find_line_speaker(config, "Nobody") is None
    assert find_line_speaker(config, "") is None

    named = _character("星然")
    assert find_line_speaker(_config(gemini, named), "星然") is named  # The real name wins.
    twin = _character("Other", display_name="星然")
    assert find_line_speaker(_config(gemini, twin), "星然") is None  # Two share it: no guess.


def test_the_stage_shows_such_a_line_under_the_real_name(mock_app_runtime) -> None:
    gemini = _character("Gemini", display_name="星然")
    mock_app_runtime.config.config = SimpleNamespace(characters=[gemini])
    mock_app_runtime.config.get_character_by_name.side_effect = lambda name: gemini if name == "Gemini" else None
    resolver = MagicMock()
    resolver.candidates.return_value = ()
    resolver.resolve.return_value = ResolvedSpriteAsset(asset_id="01", index=0, value=object())
    handler = CharacterMediaHandler(MagicMock(), MagicMock(), resolver, director=MagicMock())
    message = LLMDialogMessage(name="星然", text="嗯。", dialog_id="1-1")
    message._presentation_replay = True  # The short way through: look the sprite up and show it.

    handler.prepare(message)

    assert mock_app_runtime.presentation_queue.get_nowait().name == "Gemini"
    with pytest.raises(ValueError, match="Nobody"):
        handler.prepare(LLMDialogMessage(name="Nobody", text="嗯。", dialog_id="1-2"))
