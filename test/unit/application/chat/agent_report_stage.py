"""A role chat's task-report path without the worker threads.

Real parts: the session database (``SqliteSessionStore`` + ``AgentReportStore``), the turn
service with the reporter as its first-output gate, the playback settlement, the reporter and
the delivery poller. The test plays the workers: it takes delivered turns like the LLM worker,
presents their lines like the presentation worker and ends voice clips like the player.
"""

from __future__ import annotations

import itertools
from pathlib import Path
from types import SimpleNamespace

from application.chat.capabilities.contracts import TurnAdmissionRequest
from application.chat.delegation.report_poller import DeliveryPoller, PollingRequester
from application.chat.delegation.reporter import AgentReporter
from application.runtime.playback_settlement import PlaybackSettlement
from core.chat_history.agent_report_store import AgentReportStore
from core.chat_history.sqlite_session_store import SqliteSessionStore
from core.messaging.chat_turn_service import ChatTurnOptions, ChatTurnService
from core.messaging.turn_lifecycle import TurnOutcome
from test.unit.application.chat.agent_delegation_fakes import FakeHost


class Clock:
    def __init__(self, now: float = 100.0) -> None:
        self.now = now

    def __call__(self) -> float:
        return self.now


class _History:
    """The reply store the settlement writes to; this stage keeps no replies."""

    def history_scope(self) -> tuple[str, str]:
        return "chat-01", "main"

    def settle_pending_reply(self, history_turn_id, said, *, final=True):
        return None


class ReportStage:
    """One chat process over ``db_path``; build another on the same path to restart it."""

    def __init__(self, db_path: Path, host: FakeHost, *, settlement_bound: bool = True) -> None:
        self.host = host
        self.clock = Clock()
        self.wall_ms = 1_000_000
        self.delivered: list[tuple[str, dict]] = []
        self.texts: dict[int, str] = {}
        self.behaviour = False  # a session behaviour (Novel Theater) is running
        self.history_turn_ids: dict[int, str] = {}
        self._history_numbers = itertools.count(1)
        self._playbacks = itertools.count(1)
        self.session = SqliteSessionStore(db_path)
        self.store = AgentReportStore.for_session(self.session)
        self.service = ChatTurnService(
            sink=lambda text, **kwargs: self.delivered.append((text, kwargs)),
            options=ChatTurnOptions(interrupt_enabled=True),
            clock=self.clock,
            first_output_gate=lambda turn, **kwargs: self.reporter.first_output_gate(turn, **kwargs),
        )
        self.settlement = PlaybackSettlement()
        self.reporter = AgentReporter(
            self.store,
            turn_service=self.service,
            branch_id="main",
            locale=lambda: "en",
            settlement_bound=lambda: self.settlement.bound,
            held=lambda: self.behaviour,
            on_work=lambda: self.poller.wake(),
            wall_ms=lambda: self.wall_ms,
            monotonic=self.clock,
        )
        self.poller = DeliveryPoller(requester=host, inbox=host, reporter=self.reporter, conversation_id="chat-01")
        self.requester = PollingRequester(host, on_change=self._changed)
        # Wired like the session: the reporter hears turns first, the stage binds playback later.
        self.service.add_turn_listener(on_end=self.reporter.on_turn_end)
        self.settlement.subscribe(self.reporter.on_settlement)
        if settlement_bound:
            self.settlement.bind(self.service, _History())

    def _changed(self, task_id: str) -> None:
        self.reporter.note_submitted(task_id)
        self.poller.wake(poll=True)

    def close(self) -> None:
        self.service.close()
        self.session.close()

    def crash(self) -> None:
        """The process dies: nothing settles, only what reached the database remains."""
        self.session.close()

    # -- the poller thread ----------------------------------------------------------------
    def cycle(self) -> float | None:
        return self.poller.step()

    def keys(self) -> list[str]:
        """Attempt keys of the turns delivered to the input queue and not taken yet."""
        return [kwargs.get("turn_key") for _text, kwargs in self.delivered]

    # -- the LLM worker -------------------------------------------------------------------
    def take_turn(self):
        """Take the oldest delivered turn: claim, begin, admit. None when it is refused."""
        text, kwargs = self.delivered.pop(0)
        source, expires_at = kwargs.get("source"), kwargs.get("expires_at")
        if not self.service.admit_dequeued(source=source, expires_at=expires_at, ticket_id=kwargs.get("ticket_id")):
            self.service.poll()  # what the input worker does once a refused claim is put back
            return None
        turn = self.service.begin_turn(source=source, expires_at=expires_at)
        history_turn_id = f"h{next(self._history_numbers)}"
        decision = self.reporter.admit(
            TurnAdmissionRequest(
                history_turn_id=history_turn_id, source=source, text=text,
                turn_id=turn.id, turn_key=kwargs.get("turn_key"),
            )
        )
        if decision is not None and not decision.admitted:
            self.service.note_outcome(turn, TurnOutcome.REJECTED)
            self.end_generation(turn)
            return None
        if self.settlement.bound:
            self.settlement.open_turn(turn.id, history_turn_id)
        self.texts[turn.id] = text
        self.history_turn_ids[turn.id] = history_turn_id
        return turn

    def end_generation(self, turn) -> None:
        self.service.mark_generation_complete(turn)
        self.settlement.generation_done(turn.id)
        self.service.mark_idle(turn)

    # -- the presentation worker and the player -------------------------------------------
    def speak(self, turn, *, lines: int = 2, heard: int | None = None, failed: bool = False) -> bool:
        """Present ``lines`` voiced lines; the user cuts in during line ``heard`` (all by default).

        ``failed``: every clip fails to play. False when the first-output gate refused the turn.
        """
        heard = lines if heard is None else heard
        for index in range(lines):
            if not self.service.admit_presentation(turn):
                self.end_generation(turn)
                return False
            out = SimpleNamespace(
                turn_id=turn.id, dialog_id=f"{turn.id}-d{index}", segment_index=0,
                audio_path=f"clip-{turn.id}-{index}.wav", is_final_segment=True, voice_failed=False,
                session_epoch=None,
            )
            playback = f"pb{next(self._playbacks)}"
            self.settlement.presenting(out)
            self.settlement.playback_requested(playback)
            if failed:
                self.settlement.playback_ended(playback, "failed")
            elif index >= heard:
                self.service.interrupt()
                self.settlement.playback_ended(playback, "interrupted")
                self.settlement.presented(out, interrupted=True)
                break
            else:
                self.settlement.playback_ended(playback, "finished")
            self.settlement.presented(out, interrupted=False)
        self.end_generation(turn)
        return True

    def tell(self, *, lines: int = 2, heard: int | None = None, failed: bool = False):
        """Take the next delivered turn and say it; returns the turn (None when refused)."""
        turn = self.take_turn()
        if turn is not None:
            self.speak(turn, lines=lines, heard=heard, failed=failed)
        return turn


__all__ = ["Clock", "ReportStage"]
