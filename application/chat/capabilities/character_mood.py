"""Per-session keeper of the characters' state: each turn's snapshot and the mood it leaves behind.

Admission. When the LLM worker admits a turn (:meth:`CharacterStateKeeper.admit`), the keeper pins
the session's active branch for it and reads the stored state once, faded to now. That snapshot
is the turn's: the main reply's ``[Shinsekai:state]`` block and the stage director's
``character_state`` both come from it, so the two never disagree within a turn.

Suggestions. The director may suggest a mood for a line (:meth:`mood_question`). The suggestion is
kept with the line's turn and dialog id, under the character's stable id (``Character.id``),
never its name.

Settlement. Only the playback settlement (phase 3) says what was heard: :meth:`settle` takes each
final ``TurnSettlement`` of a chat turn. Per character, the last suggestion among the dialog
items with a said segment (``spoken_dialog_ids``, in presentation order) counts; its source is the
last said segment of that item. Nothing is inferred from generation having finished: a turn that
never settles changes nothing, and provisional or novel theater (``origin="external"``)
settlements change nothing either.

Commit. Settled changes are written in turn order by :class:`MoodCommits`, after the reply row the
turn was admitted with; a change is done only once written and a failed write is tried again.

Besides the mood, the keeper keeps the characters' recent heard performances
(:class:`PerformanceRecord`) for the director's ``previous_performance``.
"""

from __future__ import annotations

from collections import OrderedDict, deque
from collections.abc import Callable
from dataclasses import dataclass, field, replace
import threading
import time
from typing import Any

from ai.llm.template.session import CharacterStateEntry, character_state_line
from application.chat.capabilities.character_mood_commits import MoodChange, MoodCommits, SettledMood
from application.chat.capabilities.character_performance import PerformanceRecord, performance_line
from core.chat_history.behavior_state_models import normalize_branch_id
from core.chat_history.character_state import (
    HALF_LIFE_MS,
    MOODS,
    CharacterState,
    MoodSource,
    MoodSuggestion,
    decayed,
    mood_suggestion,
)
from core.chat_history.character_state_store import CharacterStatePort
from sdk.logging import get_logger

logger = get_logger(__name__)

_KEPT_TURNS = 16
_KEPT_SETTLED = 64
CHAT_ORIGIN = "chat"

NameOf = Callable[[str], "str | None"]
"""``name_of(character_id)``: the character's current name, ``""`` to keep the stored one, ``None``
when the character is not (or no longer) in this session's cast."""


def _now_ms() -> int:
    return int(time.time() * 1000)


@dataclass(frozen=True, slots=True)
class _Suggested:
    dialog_id: str
    character_id: str
    character_name: str
    suggestion: MoodSuggestion
    at_ms: int


@dataclass(slots=True)
class _AdmittedTurn:
    history_turn_id: str
    branch_id: str
    snapshot: tuple[CharacterState, ...] | None
    """``None``: this turn keeps no state (a session behavior such as Novel Theater is bound)."""
    suggestions: list[_Suggested] = field(default_factory=list)
    reply_seq: int | None = None


def state_entry(state: CharacterState) -> CharacterStateEntry:
    return CharacterStateEntry(
        name=state.character_name or state.character_id,
        mood=state.mood,
        intensity=state.intensity,
        activity=state.activity,
    )


class CharacterStateKeeper:
    """Turn snapshots, mood suggestions and their settlement for one chat session."""

    def __init__(
        self,
        *,
        store: Callable[[], CharacterStatePort | None],
        branch: Callable[[], str] = lambda: "main",
        behavior_bound: Callable[[], bool] = lambda: False,
        name_of: NameOf = lambda _character_id: "",
        clock_ms: Callable[[], int] = _now_ms,
        half_life_ms: int = HALF_LIFE_MS,
        commits: MoodCommits | None = None,
        performances: PerformanceRecord | None = None,
    ) -> None:
        self._store = store
        self._branch = branch
        self._behavior_bound = behavior_bound
        self._name_of = name_of
        self._clock_ms = clock_ms
        self._half_life_ms = int(half_life_ms)
        self.commits = commits or MoodCommits(store, half_life_ms=half_life_ms)
        self.performances = performances or PerformanceRecord()
        self._lock = threading.RLock()
        self._turns: OrderedDict[int, _AdmittedTurn] = OrderedDict()
        self._latest: int | None = None
        self._settled: deque[str] = deque(maxlen=_KEPT_SETTLED)

    # -- admission and the turn's snapshot -------------------------------------------------
    def admit(self, turn_id: int, history_turn_id: str) -> tuple[CharacterState, ...]:
        """Pin turn ``turn_id`` to the active branch and read its snapshot once.

        Settled changes still waiting for the database are written first, so the snapshot
        includes them when the database lets them through.
        """
        self.commits.flush()
        branch = normalize_branch_id(self._branch())
        snapshot = None if self._behavior_bound() else self._read_snapshot(branch)
        with self._lock:
            self._turns[int(turn_id)] = _AdmittedTurn(str(history_turn_id or ""), branch, snapshot)
            self._turns.move_to_end(int(turn_id))
            while len(self._turns) > _KEPT_TURNS:
                self._turns.popitem(last=False)
            self._latest = int(turn_id)
        return snapshot or ()

    def _read_snapshot(self, branch: str) -> tuple[CharacterState, ...]:
        store = self._store()
        if store is None:  # a new session's database appears with its first message
            return ()
        now = self._clock_ms()
        shown: list[CharacterState] = []
        for state in store.read_states(branch).values():
            name = self._name_of(state.character_id)
            if name is None:
                continue
            state = decayed(state, now_ms=now, half_life_ms=self._half_life_ms)
            if not state.is_calm or state.activity.strip():
                shown.append(replace(state, character_name=name or state.character_name))
        return tuple(sorted(shown, key=lambda state: (state.character_name, state.character_id)))

    def _current(self) -> _AdmittedTurn | None:
        with self._lock:
            return self._turns.get(self._latest) if self._latest is not None else None

    def snapshot(self) -> tuple[CharacterState, ...]:
        """The latest admitted turn's snapshot; empty before any turn or without state."""
        current = self._current()
        return (current.snapshot or ()) if current is not None else ()

    def director_state(self, character_id: str) -> str:
        """The character's line of this turn's snapshot, exactly as the main reply got it."""
        key = str(character_id or "").strip()
        for state in self.snapshot():
            if state.character_id == key:
                return character_state_line(state_entry(state))
        return ""

    # -- the director's suggestions --------------------------------------------------------
    def mood_question(self, character_id: str) -> tuple[tuple[str, ...], Callable[..., None]] | None:
        """``(moods, sink)`` for the director, only in an admitted turn that keeps state."""
        current = self._current()
        key = str(character_id or "").strip()
        if current is None or current.snapshot is None or not key:
            return None
        name = self._name_of(key)
        if name is None:
            return None
        return MOODS, lambda line, mood, intensity: self.record(line, key, mood, intensity, name=name or key)

    def record(self, line: Any, character_id: str, mood: Any, intensity: Any, *, name: str = "") -> None:
        """Keep the director's mood suggestion for ``line``; it counts only if the line is heard."""
        try:
            self._record(line, character_id, mood, intensity, name)
        except Exception:  # noqa: BLE001 - bookkeeping must never cost a line its direction
            logger.warning("Mood suggestion dropped", exc_info=True, extra={"event": "character_state.record_failed"})

    def _record(self, line: Any, character_id: str, mood: Any, intensity: Any, name: str) -> None:
        if getattr(line, "scripted", False) or not (isinstance(mood, str) and mood.strip()):
            return
        suggestion = mood_suggestion(mood, intensity)
        if suggestion is None:
            logger.warning(
                "Stage director suggested a mood that does not exist; it is ignored",
                extra={"event": "character_state.mood_rejected"},
            )
            return
        dialog_id = str(getattr(line, "dialog_id", "") or "")
        turn_id = getattr(line, "turn_id", None)
        with self._lock:
            turn = self._turns.get(turn_id if isinstance(turn_id, int) else self._latest)
            if turn is None or turn.snapshot is None or not dialog_id:
                return
            turn.suggestions.append(
                _Suggested(dialog_id, str(character_id), name or str(character_id), suggestion, self._clock_ms())
            )

    def note_reply(self, turn_seq: int | None) -> None:
        """Remember which history row holds the latest turn's reply; its state follows that row."""
        if not isinstance(turn_seq, int) or turn_seq <= 0:
            return
        with self._lock:
            current = self._turns.get(self._latest) if self._latest is not None else None
            if current is not None:
                current.reply_seq = turn_seq

    # -- performances ----------------------------------------------------------------------
    def note_performance(self, line: Any, character_id: str) -> None:
        """The director settled how ``line`` is performed; it counts once the line is heard."""
        self.performances.note(line, character_id)

    def previous_performance(self, character_id: str) -> str:
        """The character's last heard performance as one JSON line; empty without one."""
        previous = self.performances.previous(character_id)
        return performance_line(previous) if previous is not None else ""

    # -- settlement ------------------------------------------------------------------------
    def settle(self, settlement: Any) -> None:
        """Take a playback settlement: what the turn really said decides its mood changes."""
        if getattr(settlement, "provisional", False):
            return
        try:
            self.performances.settle(settlement)
            self._settle(settlement)
        except Exception:  # noqa: BLE001 - one bad settlement must not stop the others
            logger.warning("Character state settlement failed", exc_info=True,
                           extra={"event": "character_state.settle_failed"})
        self.commits.flush()

    def _settle(self, settlement: Any) -> None:
        turn_id = getattr(settlement, "turn_id", None)
        history_turn_id = str(getattr(settlement, "history_turn_id", "") or "")
        with self._lock:
            turn = self._turns.get(turn_id) if isinstance(turn_id, int) else None
            if turn is None or (history_turn_id and turn.history_turn_id != history_turn_id):
                return
            del self._turns[turn_id]
            if turn.history_turn_id in self._settled:
                return
            self._settled.append(turn.history_turn_id)
        if getattr(settlement, "origin", CHAT_ORIGIN) != CHAT_ORIGIN or turn.snapshot is None:
            return
        changes = self._heard_changes(turn, settlement)
        if not changes:
            return
        reply_seq = getattr(settlement, "reply_turn_seq", None)
        anchor = reply_seq if isinstance(reply_seq, int) and reply_seq > 0 else turn.reply_seq
        if anchor is None:
            logger.info(
                "Character state change dropped: the turn has no stored reply",
                extra={"event": "character_state.no_reply"},
            )
            return
        self.commits.add(SettledMood(turn.history_turn_id, turn.branch_id, anchor, changes))

    @staticmethod
    def _heard_changes(turn: _AdmittedTurn, settlement: Any) -> tuple[MoodChange, ...]:
        order = {dialog_id: index for index, dialog_id in enumerate(getattr(settlement, "spoken_dialog_ids", ()))}
        last_said: dict[str, int] = {}
        for record in getattr(settlement, "segments", ()):
            if getattr(record, "said", False):
                dialog_id, index = record.key.dialog_id, int(record.key.segment_index)
                last_said[dialog_id] = max(index, last_said.get(dialog_id, index))
        chosen: dict[str, tuple[int, _Suggested]] = {}
        for item in turn.suggestions:
            position = order.get(item.dialog_id)
            if position is not None and position >= chosen.get(item.character_id, (-1, item))[0]:
                chosen[item.character_id] = (position, item)
        return tuple(
            MoodChange(
                character_id=item.character_id,
                character_name=item.character_name,
                suggestion=item.suggestion,
                at_ms=item.at_ms,
                source=MoodSource(turn.history_turn_id, item.dialog_id, last_said.get(item.dialog_id, 0)),
            )
            for _position, item in sorted(chosen.values(), key=lambda pair: pair[0])
        )

    def close(self) -> None:
        """At shutdown: write what settled; a turn that never settled changes nothing."""
        try:
            self.commits.flush()
        except Exception:  # noqa: BLE001 - shutdown goes on
            logger.warning("Character state not saved at shutdown", exc_info=True)
        if self.commits.waiting:
            logger.warning(
                "Character state changes could not be saved before shutdown",
                extra={"event": "character_state.write_dropped", "turns": self.commits.waiting},
            )
        with self._lock:
            self._turns.clear()
            self._latest = None


__all__ = ["CHAT_ORIGIN", "CharacterStateKeeper", "NameOf", "state_entry"]
