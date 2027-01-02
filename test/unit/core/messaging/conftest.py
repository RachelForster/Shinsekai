"""Shared doubles for the chat turn service tests."""

from __future__ import annotations

import pytest

from core.messaging.chat_turn_service import ChatTurnOptions, ChatTurnService
from sdk.messages import USER_INPUT_SOURCE


class FakeClock:
    def __init__(self, now: float = 0.0) -> None:
        self.now = now

    def __call__(self) -> float:
        return self.now


class Pipeline:
    """A ChatTurnService with a recording sink, plus the workers' side of a turn."""

    def __init__(self, *, interrupt: bool = True, **kwargs) -> None:
        self.clock = FakeClock()
        self.delivered: list[tuple[str, dict]] = []
        self.events: list[str] = []
        self.interrupted: list[int] = []
        self.service = ChatTurnService(
            sink=lambda text, **kw: self.delivered.append((text, kw)),
            options=ChatTurnOptions(interrupt_enabled=interrupt),
            cancel_current=lambda: self.events.append("cancel"),
            clear_pending=(lambda: self.events.append("clear"),),
            stop_playback=lambda: self.events.append("stop"),
            on_interrupted=lambda turn, _seconds: self.interrupted.append(turn.id),
            clock=self.clock,
            **kwargs,
        )

    def texts(self) -> list[str]:
        return [text for text, _kwargs in self.delivered]

    def pick_up(self):
        """The LLM worker takes the last delivered turn and starts it."""
        text, kwargs = self.delivered[-1]
        source = kwargs.get("source", USER_INPUT_SOURCE)
        expires_at = kwargs.get("expires_at")
        ticket_id = kwargs.get("ticket_id")
        if not self.service.admit_dequeued(source=source, expires_at=expires_at, ticket_id=ticket_id):
            return None
        return self.service.begin_turn(source=source, expires_at=expires_at)

    def finish(self, turn) -> None:
        self.service.mark_generation_complete(turn)
        self.service.mark_idle(turn)


@pytest.fixture
def make_pipeline():
    """Build a :class:`Pipeline`; keyword arguments go to ChatTurnService."""
    return Pipeline
