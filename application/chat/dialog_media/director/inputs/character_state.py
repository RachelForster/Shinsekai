"""This turn's state of the character, as the main reply reads it."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from ai.llm.template.session import DirectorMaterial, DirectorPromptPart
from application.chat.capabilities.character_state import CHARACTER_STATE_SLOT
from application.chat.dialog_media.director.registry import DirectorInput, director_input

CharacterStateReader = Callable[[Any, str], str]
"""``reader(runtime, character_id) -> text`` for one character's state."""


def read_character_state(runtime: Any, character_id: str) -> str:
    """This turn's state of the character, as the main reply reads it; empty without one."""
    read = getattr(CHARACTER_STATE_SLOT.get(runtime), "director_state", None)
    text = read(character_id) if callable(read) else ""
    return text if isinstance(text, str) else ""


def no_character_state(_runtime: Any, _character_id: str) -> str:
    """The director reads no character state."""
    return ""


@director_input
class CharacterStateInput(DirectorInput):
    input_id = "character_state"
    order = 20

    def __init__(self, reader: CharacterStateReader = read_character_state) -> None:
        self._reader = reader

    def read(self, runtime: Any, character_id: str) -> tuple[DirectorPromptPart, ...]:
        return self.parts_for(str(self._reader(runtime, character_id) or ""))

    @staticmethod
    def parts_for(state: str) -> tuple[DirectorPromptPart, ...]:
        if not state.strip():
            return ()
        return (DirectorMaterial("state", "session.stage_cues_user_state", state.strip(), 20),)


__all__ = [
    "CharacterStateInput",
    "CharacterStateReader",
    "no_character_state",
    "read_character_state",
]
