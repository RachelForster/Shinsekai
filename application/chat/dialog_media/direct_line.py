"""The stage director's single entry for one character line.

``CharacterMediaHandler`` calls :meth:`LineDirector.direct` once per line, before the line's
voice is made and before its sprite is final, and uses what comes back: the voiced text or voice
direction, the motion and the expression (``asset_id``). Here are the per-line reasons to go
without the director (Novel Theater script, text only, player line, fixed recording); the rest of
the skip table lives with the request in ``stage_cues``.

A Novel Theater line keeps the performance its adaptation decided, with one exception: an engine
that takes its tone only as tone spans (Doubao clone 2.0 voices). The dialog formats cannot write
those spans, so the adaptation cannot either; the director writes the spans and nothing else.

What the director reads around the line comes from three seams, each a single call:
``recent_dialogue`` (today the visible history, later the confirmed-spoken one),
``character_state`` (this turn's snapshot, the same one the main reply was given) and
``previous_performance`` (the character's last performance that was really heard). A fourth,
``mood_question``, lets the request ask whether the line shifts the character's mood and says
where the answer goes; ``performance_sink`` hands over how the line ends up performed. The
character seams look characters up by their stable id, never by name.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from typing import Any

from ai.llm.template.session import STAGE_CUE_TONE_SEGMENTS
from application.chat.dialog_media.stage_cue_answers import sprite_key
from application.chat.dialog_media.stage_cues import (
    MoodSink,
    SpriteChoices,
    StageCueContext,
    StageCuesPass,
)
from application.chat.dialog_media.stage_director import (
    SKIP_NOVEL_SCRIPT,
    SKIP_PLAYER_LINE,
    SKIP_PRESET_VOICE,
    SKIP_TEXT_ONLY,
    adapter_cue_style,
    log_stage_cues_skipped,
)
from application.chat.history.recent_dialogue import RecentDialogueReader, read_recent_dialogue
from application.runtime.turn_latency import counted
from sdk.logging import get_logger
from sdk.messages import LLMDialogMessage

logger = get_logger(__name__)

MAX_SPRITE_LABEL_CHARS = 60

CharacterReader = Callable[[Any, str], str]
"""``reader(runtime, character_name) -> text`` for one character."""

MoodQuestion = Callable[[Any, str], tuple[tuple[str, ...], MoodSink | None]]
"""``question(runtime, character_id) -> (moods to choose from, where the answer goes)``."""

PerformanceSink = Callable[[Any, str, LLMDialogMessage], None]
"""``sink(runtime, character_id, line)`` takes a directed line as it will be performed."""


def no_character_state(_runtime: Any, _character_name: str) -> str:
    """The director reads no character state."""
    return ""


def read_character_state(runtime: Any, character_name: str) -> str:
    """This turn's state of the character, as the main reply reads it; empty without one."""
    read = getattr(getattr(runtime, "character_state", None), "director_state", None)
    text = read(character_name) if callable(read) else ""
    return text if isinstance(text, str) else ""


def no_mood_question(_runtime: Any, _character_name: str) -> tuple[tuple[str, ...], MoodSink | None]:
    """The director is not asked about the character's mood."""
    return (), None


def ask_character_mood(runtime: Any, character_name: str) -> tuple[tuple[str, ...], MoodSink | None]:
    """Ask about the mood only when the session keeps character state."""
    ask = getattr(getattr(runtime, "character_state", None), "mood_question", None)
    answer = ask(character_name) if callable(ask) else None
    if isinstance(answer, tuple) and len(answer) == 2 and answer[0] and callable(answer[1]):
        return tuple(str(mood) for mood in answer[0]), answer[1]
    return (), None


def no_previous_performance(_runtime: Any, _character_name: str) -> str:
    """The director reads no earlier performance."""
    return ""


def read_previous_performance(runtime: Any, character_id: str) -> str:
    """The character's last heard performance (one JSON line); empty without one."""
    read = getattr(getattr(runtime, "character_state", None), "previous_performance", None)
    text = read(character_id) if callable(read) else ""
    return text if isinstance(text, str) else ""


def note_performance(runtime: Any, character_id: str, line: LLMDialogMessage) -> None:
    """Hand the directed line to the session's performance record, when it keeps one."""
    note = getattr(getattr(runtime, "character_state", None), "note_performance", None)
    if callable(note):
        note(line, character_id)


def _field(item: Any, key: str) -> Any:
    return item.get(key) if isinstance(item, dict) else getattr(item, key, None)


def plays_fixed_recording(sprite: Any) -> bool:
    """Whether showing ``sprite`` plays its recorded line instead of a voice made from the reply."""
    return _field(sprite, "voice_type") == "preset" and bool(str(_field(sprite, "voice_path") or "").strip())


def sprite_choices_of(candidates: Iterable[Any]) -> SpriteChoices:
    """The expressions the director may pick for a line: ``(sprite id, label)``.

    ``candidates`` are the sprites of the character's active outfit group, as the handler looks
    them up; a sprite without a description or with a fixed recording is not offered (picking a
    recording would replace the reply's words).
    """
    choices: list[tuple[str, str]] = []
    for candidate in candidates:
        label = " ".join(str(getattr(candidate, "tags", "") or "").split())
        if not label or plays_fixed_recording(getattr(candidate, "value", None)):
            continue
        choices.append((str(getattr(candidate, "asset_id", "")), label[:MAX_SPRITE_LABEL_CHARS]))
    return tuple(choices)


def showable_sprite(
    directed: LLMDialogMessage,
    written: LLMDialogMessage,
    sprite: Any,
    resolve: Callable[[str], Any],
) -> tuple[LLMDialogMessage, Any]:
    """The directed line and the sprite it is shown with.

    ``sprite`` is what the reply's own pick (``written``) resolved to; ``resolve(asset_id)`` looks
    up the director's pick among the same candidates. A pick that cannot be shown, or would play a
    fixed recording, is dropped and the reply's choice stays.
    """
    if sprite_key(directed.asset_id) == sprite_key(written.asset_id):
        return directed, sprite
    picked = resolve(str(directed.asset_id))
    if getattr(picked, "found", False) and not plays_fixed_recording(picked):
        return directed, picked
    logger.warning(
        "Stage director picked an expression that cannot be shown; the reply's choice is kept",
        extra=counted("stage_cues.sprite_rejected", reason="unusable"),
    )
    return directed.model_copy(update={"asset_id": written.asset_id}), sprite


class LineDirector:
    """Runs the stage director on character lines; one instance per dialog media handler."""

    def __init__(
        self,
        stage_cues: StageCuesPass | None = None,
        *,
        recent_dialogue: RecentDialogueReader = read_recent_dialogue,
        character_state: CharacterReader = read_character_state,
        previous_performance: CharacterReader = read_previous_performance,
        mood_question: MoodQuestion = ask_character_mood,
        performance_sink: PerformanceSink = note_performance,
    ) -> None:
        self.stage_cues = stage_cues or StageCuesPass()
        self._recent_dialogue = recent_dialogue
        self._character_state = character_state
        self._previous_performance = previous_performance
        self._mood_question = mood_question
        self._performance_sink = performance_sink

    def direct(
        self,
        runtime: Any,
        message: LLMDialogMessage,
        *,
        character_name: str,
        character_id: str = "",
        sprite_choices: SpriteChoices = (),
        voiced: bool = True,
        player_line: bool = False,
        fixed_recording: bool = False,
    ) -> LLMDialogMessage:
        """Return ``message`` as the director wants it performed, or ``message`` itself.

        ``character_name`` is the name the prompt shows; ``character_id`` (default: the same) is
        the configured character's stable id the state seams look up. A line the reply gave a ``vibe`` keeps
        the semantic sprite lookup, so it is offered no expressions; otherwise the reply's sprite
        id is the hint and the fallback.
        """
        tts_adapter = getattr(getattr(runtime, "tts_manager", None), "tts_adapter", None)
        if message.scripted:
            if not voiced or fixed_recording or adapter_cue_style(tts_adapter) != STAGE_CUE_TONE_SEGMENTS:
                log_stage_cues_skipped(SKIP_NOVEL_SCRIPT)
                return message
            return self.stage_cues.apply(
                runtime,
                message,
                character_name=character_name,
                voice_cue_only=True,
                context=lambda: self._context(runtime, character_id or character_name),
            )
        if not voiced or tts_adapter is None:
            log_stage_cues_skipped(SKIP_TEXT_ONLY)
            return message
        if player_line:
            log_stage_cues_skipped(SKIP_PLAYER_LINE)
            return message
        if fixed_recording:
            log_stage_cues_skipped(SKIP_PRESET_VOICE)
            return message
        choices = () if str(message.vibe or "").strip() else tuple(sprite_choices)
        directed = self.stage_cues.apply(
            runtime,
            message,
            character_name=character_name,
            sprite_choices=choices,
            context=lambda: self._context(runtime, character_id or character_name),
        )
        try:
            self._performance_sink(runtime, character_id or character_name, directed)
        except Exception:  # noqa: BLE001 - the record is a hint for later lines, never a reason to fail this one
            logger.warning("Performance not recorded", exc_info=True, extra={"event": "stage_cues.performance_dropped"})
        return directed

    def amend(self, runtime: Any, character_id: str, line: LLMDialogMessage) -> None:
        """A directed line ends up performed as ``line``: its expression could not be shown as directed."""
        try:
            self._performance_sink(runtime, character_id, line)
        except Exception:  # noqa: BLE001 - the record is a hint for later lines, never a reason to fail this one
            logger.warning("Performance not recorded", exc_info=True, extra={"event": "stage_cues.performance_dropped"})

    def _context(self, runtime: Any, character_name: str) -> StageCueContext:
        moods, on_mood = self._mood_question(runtime, character_name)
        return StageCueContext(
            recent_dialogue=tuple(self._recent_dialogue(runtime)),
            character_state=str(self._character_state(runtime, character_name) or ""),
            previous_performance=str(self._previous_performance(runtime, character_name) or ""),
            mood_choices=tuple(moods) if on_mood is not None else (),
            on_mood=on_mood,
        )


__all__ = [
    "LineDirector",
    "MAX_SPRITE_LABEL_CHARS",
    "MoodQuestion",
    "PerformanceSink",
    "ask_character_mood",
    "no_character_state",
    "no_mood_question",
    "no_previous_performance",
    "note_performance",
    "read_character_state",
    "read_previous_performance",
    "plays_fixed_recording",
    "showable_sprite",
    "sprite_choices_of",
]
