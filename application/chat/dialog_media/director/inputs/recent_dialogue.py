"""The recent visible dialogue, so the director can tell a farewell from irony."""

from __future__ import annotations

from collections.abc import Iterable
import json
from typing import Any

from ai.llm.template.session import DirectorMaterial, DirectorPromptPart, DirectorRule
from application.chat.dialog_media.director.registry import DirectorInput, director_input
from application.chat.history.recent_dialogue import RecentDialogueReader, read_recent_dialogue

CONTEXT_RULE = DirectorRule("context_rule", "session.stage_cues_context_rule", 55)
"""How to read material around the line; shared by the inputs that bring such material."""


@director_input
class RecentDialogueInput(DirectorInput):
    input_id = "recent_dialogue"
    order = 10

    def __init__(self, reader: RecentDialogueReader = read_recent_dialogue) -> None:
        self._reader = reader

    def read(self, runtime: Any, character_id: str) -> tuple[DirectorPromptPart, ...]:
        return self.parts_for(self._reader(runtime))

    @staticmethod
    def parts_for(dialogue: Iterable[tuple[str, str]]) -> tuple[DirectorPromptPart, ...]:
        """``(speaker, text)`` rows, oldest first; the user's own lines have the speaker ``"user"``."""
        rows = [json.dumps({"speaker": str(speaker), "text": str(text)}, ensure_ascii=False) for speaker, text in dialogue]
        if not rows:
            return ()
        return (CONTEXT_RULE, DirectorMaterial("recent", "session.stage_cues_user_recent", "\n".join(rows), 10, block=True))


__all__ = ["CONTEXT_RULE", "RecentDialogueInput"]
