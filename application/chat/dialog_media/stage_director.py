"""When the stage director runs, which voice cue it writes, why it skips a line, and its breaker.

The director (LLM feature ``stage_cues``) directs each voiced character line in a small request
of its own: tone, expression and motion. It runs when the voice engine always wants it
(``TTSAdapter.two_step_emotion_cues``, e.g. Doubao) or when ``ApiConfig.stage_director_enabled``
is on, which is the default. Turning the switch off is compatibility mode: only two-step engines
use the director, exactly as before the switch existed.

A line may go without the director only for the reasons below; each skip is logged once as
``stage_cues.skipped`` with one of these fixed ASCII reasons. A line whose reply wrote no emotion
is never skipped for that: such lines are what the director is for.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
import threading
import time
from typing import Any

from ai.llm.template.session import (
    STAGE_CUE_INLINE_TAGS,
    STAGE_CUE_NONE,
    STAGE_CUE_TONE_SEGMENTS,
    STAGE_CUE_VOICE_INSTRUCTION,
)
from application.chat.dialog_media.director_mode import director_mode_of
from config.providers.llm_features import stage_director_enabled as _switch_on
from application.runtime.latency.probe import counted
from core.messaging.stage_notes import STAGE_NOTES_HIDDEN
from sdk.logging import get_logger

logger = get_logger(__name__)

STAGE_CUES_SKIPPED_EVENT = "stage_cues.skipped"
STAGE_CUES_CIRCUIT_OPEN_EVENT = "stage_cues.circuit_open"

SKIP_NOVEL_SCRIPT = "novel_script"
"""A Novel Theater line: its adaptation saw the source passage and already decided the performance."""
SKIP_PRESET_VOICE = "preset_voice"
"""The line plays a fixed recording; its words and tone cannot change."""
SKIP_TEXT_ONLY = "text_only"
"""The line is not voiced (no voice engine, a silent player line, narration)."""
SKIP_PLAYER_LINE = "player_line"
"""A line of the user's own player character: the user's words, not a performance to direct."""
SKIP_COMPAT_MODE = "compat_mode"
"""The switch is off and the voice engine is not a two-step one."""
SKIP_CIRCUIT_OPEN = "circuit_open"
"""The director timed out too often in a row; it rests for a while."""
SKIP_NOTHING_TO_DECIDE = "nothing_to_decide"
"""No voice cue to write, the line already has its motion and fewer than two expressions."""

STAGE_CUE_SKIP_REASONS: frozenset[str] = frozenset(
    {
        SKIP_NOVEL_SCRIPT,
        SKIP_PRESET_VOICE,
        SKIP_TEXT_ONLY,
        SKIP_PLAYER_LINE,
        SKIP_COMPAT_MODE,
        SKIP_CIRCUIT_OPEN,
        SKIP_NOTHING_TO_DECIDE,
    }
)

CIRCUIT_TIMEOUTS = 3
"""Timeouts in a row that make the director rest."""
CIRCUIT_OPEN_SEC = 60.0
"""How long it rests before it is tried again."""


def _declares(tts_adapter: Any, name: str) -> bool:
    # Only a real ``True`` counts (a stand-in object's truthy attribute does not).
    return getattr(tts_adapter, name, False) is True


def stage_director_enabled(config: Any) -> bool:
    """``ApiConfig.stage_director_enabled``; off when no ``ApiConfig`` can be read."""
    return _switch_on(config)


def session_director_enabled(runtime: Any) -> bool:
    """The switch for this session: as decided when it started (``DirectorMode``), else as it is now."""
    mode = director_mode_of(runtime)
    return mode.enabled if mode is not None else stage_director_enabled(getattr(runtime, "config", None))


def _switch(config: Any, enabled: bool | None) -> bool:
    return stage_director_enabled(config) if enabled is None else enabled is True


def director_runs(tts_adapter: Any, config: Any, *, enabled: bool | None = None) -> bool:
    """Whether lines voiced by ``tts_adapter`` go to the director at all.

    ``enabled`` is the session's switch (``session_director_enabled``); ``None`` reads ``config``.
    """
    return _declares(tts_adapter, "two_step_emotion_cues") or _switch(config, enabled)


def director_reads_notes(tts_adapter: Any, config: Any, *, enabled: bool | None = None) -> bool:
    """Whether a line's action note has a reader: it then goes to the director instead of the screen.

    The director reads every line while it is on, voiced or not; a two-step engine only voiced ones.
    """
    return _switch(config, enabled) or (tts_adapter is not None and director_runs(tts_adapter, config, enabled=False))


def stored_reply_marks(runtime: Any) -> dict[str, object]:
    """Marks for the stored reply: whether the stage left out the notes in front of its lines."""
    adapter = getattr(getattr(runtime, "tts_manager", None), "tts_adapter", None)
    enabled = session_director_enabled(runtime)
    return {STAGE_NOTES_HIDDEN: True} if director_reads_notes(adapter, None, enabled=enabled) else {}


def director_picks_expressions(tts_adapter: Any, config: Any, *, enabled: bool | None = None) -> bool:
    """Whether the director chooses the expression of its characters' lines, voiced or not."""
    return _switch(config, enabled)


def tag_groups_of(tts_adapter: Any) -> tuple[tuple[str, tuple[str, ...]], ...]:
    """The engine's exact inline tags by kind; empty when it has none or takes any wording."""
    raw = getattr(tts_adapter, "inline_voice_tag_groups", None)
    if not isinstance(raw, Mapping):
        return ()
    return tuple((str(kind), tuple(str(tag) for tag in tags)) for kind, tags in raw.items() if tags)


def adapter_cue_style(tts_adapter: Any) -> str:
    """The one voice cue the director can write for this engine, or ``off``.

    Tone spans first, then the engine's fixed inline tags, then a voice direction. Engines whose
    inline tags take any wording are not written by the director: their reply keeps writing them.
    """
    if _declares(tts_adapter, "supports_tone_segments") and callable(
        getattr(tts_adapter, "format_tone_segments", None)
    ):
        return STAGE_CUE_TONE_SEGMENTS
    if _declares(tts_adapter, "supports_inline_voice_tags") and tag_groups_of(tts_adapter):
        return STAGE_CUE_INLINE_TAGS
    if _declares(tts_adapter, "supports_voice_instruction"):
        return STAGE_CUE_VOICE_INSTRUCTION
    return STAGE_CUE_NONE


def director_voice_cue_style(tts_adapter: Any, config: Any, *, enabled: bool | None = None) -> str:
    """The voice cue the director writes for this engine's lines; ``off`` when it writes none.

    The main reply is then not asked for that cue (``tts_style``); it keeps any other cue the
    engine takes, so turning the director on never loses a cue the reply used to write.
    """
    if tts_adapter is None or not director_runs(tts_adapter, config, enabled=enabled):
        return STAGE_CUE_NONE
    return adapter_cue_style(tts_adapter)


def log_stage_cues_skipped(reason: str, **fields: Any) -> None:
    """Log that one line went without the director, and why (one of ``STAGE_CUE_SKIP_REASONS``)."""
    logger.info(
        "Stage director skipped a line: %s",
        reason,
        extra=counted(STAGE_CUES_SKIPPED_EVENT, reason=reason, **fields),
    )


class DirectorCircuitBreaker:
    """After ``threshold`` timeouts in a row the director rests for ``open_sec``, then is tried again.

    One per chat session (it lives with the session's dialog media handler). An answer in time,
    good or bad, ends the run of timeouts. The run is not reset when the director starts resting,
    so one more timeout right after the rest sends it back to rest: a director model that stays
    down costs one wait per rest, not ``threshold`` of them.
    """

    def __init__(
        self,
        *,
        threshold: int = CIRCUIT_TIMEOUTS,
        open_sec: float = CIRCUIT_OPEN_SEC,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._threshold = max(1, int(threshold))
        self._open_sec = float(open_sec)
        self._clock = clock
        self._lock = threading.Lock()
        self._timeouts = 0
        self._open_until: float | None = None

    def allows(self) -> bool:
        """Whether a request may be sent now."""
        with self._lock:
            return self._open_until is None or self._clock() >= self._open_until

    def record(self, outcome: str) -> None:
        """Count one request's outcome: ``"timeout"`` or anything that came back in time."""
        with self._lock:
            if outcome != "timeout":
                self._timeouts = 0
                return
            self._timeouts += 1
            if self._timeouts < self._threshold:
                return
            self._open_until = self._clock() + self._open_sec
            timeouts = self._timeouts
        logger.warning(
            "Stage director timed out %d times in a row; lines are voiced without it for %.0f s",
            timeouts,
            self._open_sec,
            extra=counted(STAGE_CUES_CIRCUIT_OPEN_EVENT, timeouts=timeouts, open_sec=self._open_sec),
        )


__all__ = [
    "CIRCUIT_OPEN_SEC",
    "CIRCUIT_TIMEOUTS",
    "DirectorCircuitBreaker",
    "SKIP_CIRCUIT_OPEN",
    "SKIP_COMPAT_MODE",
    "SKIP_NOTHING_TO_DECIDE",
    "SKIP_NOVEL_SCRIPT",
    "SKIP_PLAYER_LINE",
    "SKIP_PRESET_VOICE",
    "SKIP_TEXT_ONLY",
    "STAGE_CUES_CIRCUIT_OPEN_EVENT",
    "STAGE_CUES_SKIPPED_EVENT",
    "STAGE_CUE_SKIP_REASONS",
    "adapter_cue_style",
    "director_picks_expressions",
    "director_reads_notes",
    "director_runs",
    "director_voice_cue_style",
    "log_stage_cues_skipped",
    "stored_reply_marks",
    "session_director_enabled",
    "stage_director_enabled",
    "tag_groups_of",
]
