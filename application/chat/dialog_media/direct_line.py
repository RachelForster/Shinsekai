"""The stage director's single entry for one character line.

``CharacterMediaHandler`` calls :meth:`LineDirector.direct` once per line, before the line's
voice is made and before its sprite is final, and uses what comes back: the voiced text or voice
direction, the motion and the expression (``asset_id``). Here are the per-line reasons to go
without the director (Novel Theater script, text only, player line, fixed recording); the rest of
the skip table lives with the request in ``stage_cues``.

A Novel Theater line keeps the performance its adaptation decided, with one exception: an engine
that takes its tone only as tone spans (Doubao clone 2.0 voices). The dialog formats cannot write
those spans, so the adaptation cannot either; the director writes the spans and nothing else.

What the director reads around the line comes from its registered inputs (``director.inputs``:
the visible history, this turn's character state, the character's last performance that was
really heard), read only when a request is sent. Registered ride-along outputs such as
``director.outputs.mood`` are asked on the same request and hand their answer straight to the
session keeper; ``performance_sink`` hands over how the line ends up performed. Characters are
looked up by their stable id, never by name.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Sequence
from typing import Any

from ai.llm.template.session import STAGE_CUE_TONE_SEGMENTS
from application.chat.dialog_media.director import DirectorInput, director_inputs
from application.chat.dialog_media.director.inputs.character_state import (
    no_character_state,
    read_character_state,
)
from application.chat.dialog_media.director.inputs.previous_performance import (
    no_previous_performance,
    read_previous_performance,
)
from application.chat.dialog_media.director.outputs.mood import (
    MoodQuestion,
    MoodSink,
    ask_character_mood,
    no_mood_question,
)
from application.chat.dialog_media.stage_cue_answers import sprite_key
from application.chat.dialog_media.stage_cues import (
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
    session_director_enabled,
)
from application.runtime.latency.probe import counted
from config.sprites.voice import plays_fixed_recording
from sdk.logging import get_logger
from sdk.messages import LLMDialogMessage

logger = get_logger(__name__)

MAX_SPRITE_LABEL_CHARS = 60

PerformanceSink = Callable[[Any, str, LLMDialogMessage], None]
"""``sink(runtime, character_id, line)`` takes a directed line as it will be performed."""


def note_performance(runtime: Any, character_id: str, line: LLMDialogMessage) -> None:
    """Hand the directed line to the session's performance record, when it keeps one."""
    note = getattr(getattr(runtime, "performances", None), "note", None)
    if callable(note):
        note(line, character_id)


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
        inputs: Sequence[DirectorInput] | None = None,
        performance_sink: PerformanceSink = note_performance,
    ) -> None:
        self.stage_cues = stage_cues or StageCuesPass()
        self._inputs = tuple(inputs) if inputs is not None else None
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
        the configured character's stable id the character seams look up. A line the reply gave a ``vibe`` keeps
        the semantic sprite lookup, so it is offered no expressions; otherwise the reply's sprite
        id is the hint and the fallback.
        """
        resolved_id = character_id or character_name
        tts_adapter = getattr(getattr(runtime, "tts_manager", None), "tts_adapter", None)
        if message.scripted:
            if not voiced or fixed_recording or adapter_cue_style(tts_adapter) != STAGE_CUE_TONE_SEGMENTS:
                log_stage_cues_skipped(SKIP_NOVEL_SCRIPT)
                return message
            return self.stage_cues.apply(
                runtime,
                message,
                character_name=character_name,
                character_id=resolved_id,
                voice_cue_only=True,
                context=lambda: self._context(runtime, resolved_id),
            )
        # Without a voice the director still picks the expression and motion, when it is on.
        if not voiced or (tts_adapter is None and not session_director_enabled(runtime)):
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
            character_id=resolved_id,
            sprite_choices=choices,
            context=lambda: self._context(runtime, resolved_id),
        )
        try:
            self._performance_sink(runtime, resolved_id, directed)
        except Exception:  # noqa: BLE001 - the record is a hint for later lines, never a reason to fail this one
            logger.warning("Performance not recorded", exc_info=True, extra={"event": "stage_cues.performance_dropped"})
        return directed

    def amend(self, runtime: Any, character_id: str, line: LLMDialogMessage) -> None:
        """A directed line ends up performed as ``line``: its expression could not be shown as directed."""
        try:
            self._performance_sink(runtime, character_id, line)
        except Exception:  # noqa: BLE001 - the record is a hint for later lines, never a reason to fail this one
            logger.warning("Performance not recorded", exc_info=True, extra={"event": "stage_cues.performance_dropped"})

    def _context(self, runtime: Any, character_id: str) -> StageCueContext:
        inputs = self._inputs if self._inputs is not None else director_inputs()
        return StageCueContext(parts=tuple(part for item in inputs for part in item.read(runtime, character_id)))


__all__ = [
    "LineDirector",
    "MAX_SPRITE_LABEL_CHARS",
    "MoodQuestion",
    "MoodSink",
    "PerformanceSink",
    "ask_character_mood",
    "no_character_state",
    "no_mood_question",
    "no_previous_performance",
    "note_performance",
    "plays_fixed_recording",
    "read_character_state",
    "read_previous_performance",
    "showable_sprite",
    "sprite_choices_of",
]
