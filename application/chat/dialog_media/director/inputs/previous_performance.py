"""The character's last performance that was really heard, so a reply does not repeat one gesture."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from ai.llm.template.session import DirectorMaterial, DirectorPromptPart, DirectorRule
from application.chat.dialog_media.director.inputs.recent_dialogue import CONTEXT_RULE
from application.chat.dialog_media.director.registry import DirectorInput, director_input
from application.chat.dialog_media.performance_record import Performance, performance_line

CharacterReader = Callable[[Any, str], str]
"""``reader(runtime, character_id) -> text`` for one character."""


def read_previous_performance(runtime: Any, character_id: str) -> str:
    """The character's last heard performance (one JSON line); empty without one."""
    read = getattr(getattr(runtime, "performances", None), "previous", None)
    performance = read(character_id) if callable(read) else None
    return performance_line(performance) if isinstance(performance, Performance) else ""


def no_previous_performance(_runtime: Any, _character_name: str) -> str:
    """The director reads no earlier performance."""
    return ""


@director_input
class PreviousPerformanceInput(DirectorInput):
    input_id = "previous_performance"
    order = 30

    def __init__(self, reader: CharacterReader = read_previous_performance) -> None:
        self._reader = reader

    def read(self, runtime: Any, character_id: str) -> tuple[DirectorPromptPart, ...]:
        return self.parts_for(str(self._reader(runtime, character_id) or ""))

    @staticmethod
    def parts_for(performance: str) -> tuple[DirectorPromptPart, ...]:
        if not performance.strip():
            return ()
        return (
            CONTEXT_RULE,
            DirectorRule("previous_rule", "session.stage_cues_previous_rule", 56),
            DirectorMaterial("previous", "session.stage_cues_user_previous", performance.strip(), 30),
        )


__all__ = [
    "CharacterReader",
    "PreviousPerformanceInput",
    "no_previous_performance",
    "read_previous_performance",
]
