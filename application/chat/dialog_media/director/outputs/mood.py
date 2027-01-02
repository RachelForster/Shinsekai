"""Whether a character line clearly shifts the character's mood, and how strongly.

Asked only when a request is already being sent (``triggers_request = False``) and the session
keeps character state, never for a Novel Theater line. The answer goes to the session's keeper
instead of changing fields on the line itself; it counts only once playback confirms the line
was heard.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from typing import Any

from ai.llm.template.session import DirectorAnswerField, DirectorPromptPart, DirectorRule
from application.chat.capabilities.character_state import CHARACTER_STATE_SLOT
from application.chat.dialog_media.director.registry import (
    DirectorOutput,
    LineToDirect,
    OutputAsk,
    director_output,
)
from sdk.messages import LLMDialogMessage

MoodSink = Callable[[LLMDialogMessage, Any, Any], None]
"""``sink(line, mood, intensity)`` takes the director's raw mood answer for a line."""

MoodQuestion = Callable[[Any, str], tuple[tuple[str, ...], MoodSink | None]]
"""``question(runtime, character_id) -> (moods to choose from, where the answer goes)``."""


def ask_character_mood(runtime: Any, character_id: str) -> tuple[tuple[str, ...], MoodSink | None]:
    """Ask about the mood only when the session keeps character state."""
    ask = getattr(CHARACTER_STATE_SLOT.get(runtime), "mood_question", None)
    answer = ask(character_id) if callable(ask) else None
    if isinstance(answer, tuple) and len(answer) == 2 and answer[0] and callable(answer[1]):
        return tuple(str(mood) for mood in answer[0]), answer[1]
    return (), None


def no_mood_question(_runtime: Any, _character_id: str) -> tuple[tuple[str, ...], MoodSink | None]:
    """The director is not asked about the character's mood."""
    return (), None


def mood_parts(moods: Sequence[str]) -> tuple[DirectorPromptPart, ...]:
    """The prompt parts that ask whether the line shifts the character's mood."""
    choices = tuple(str(mood) for mood in moods if str(mood))
    if not choices:
        return ()
    return (
        DirectorRule("mood_rule", "session.stage_cues_mood_rule", 53, params=(("moods", ", ".join(choices)),)),
        DirectorAnswerField("mood", 60),
        DirectorAnswerField("intensity", 61, value=lambda _tr: 0),
    )


@director_output
class MoodOutput(DirectorOutput):
    output_id = "mood"
    order = 60
    serves_scripted_lines = False
    needs_speech = False
    triggers_request = False

    def __init__(self, question: MoodQuestion = ask_character_mood) -> None:
        self._question = question

    def ask(self, line: LineToDirect) -> OutputAsk | None:
        if line.message.scripted:
            return None
        moods, on_mood = self._question(line.runtime, line.character_id)
        if not moods or on_mood is None:
            return None
        parts = mood_parts(moods)
        return OutputAsk(self.output_id, parts, on_mood) if parts else None

    def apply(
        self,
        ask: OutputAsk,
        answer: Mapping[str, Any],
        message: LLMDialogMessage,
        speech: str,
    ) -> dict[str, Any]:
        ask.data(message, answer.get("mood"), answer.get("intensity"))
        return {}


__all__ = [
    "MoodOutput",
    "MoodQuestion",
    "MoodSink",
    "ask_character_mood",
    "mood_parts",
    "no_mood_question",
]
