"""Proactive screen turns go through the turn scheduler, behind the perception busy gate."""

from __future__ import annotations

from queue import Queue
from types import SimpleNamespace

import pytest

from application.chat.capabilities.perception import PerceptionSessionCapability
from core.chat_history.models import PERCEPTION_SOURCE
from core.messaging.chat_turn_service import ChatTurnService
from sdk.messages import UserInputMessage

pytestmark = pytest.mark.unit


def _capability(*, now: float = 100.0, with_service: bool = True):
    input_queue: Queue = Queue()

    def deliver(text: str, **kwargs) -> None:
        input_queue.put(UserInputMessage(text=text, **kwargs))

    service = ChatTurnService(sink=deliver, clock=lambda: now) if with_service else None
    capability = PerceptionSessionCapability()
    capability._context = SimpleNamespace(
        runtime=SimpleNamespace(input_queue=input_queue),
        chat_turn_service=service,
        transport=SimpleNamespace(),
    )
    return capability, service, input_queue


def test_proactive_screen_turn_is_scheduled_with_its_lifetime() -> None:
    capability, _service, input_queue = _capability(now=100.0)

    assert capability._enqueue_proactive_perception_turn("comment on the screen") is True

    message = input_queue.get_nowait()
    assert (message.text, message.source, message.expires_at) == (
        "comment on the screen",
        PERCEPTION_SOURCE,
        120.0,
    )


def test_busy_gate_still_comes_first() -> None:
    capability, service, input_queue = _capability()
    turn = service.begin_turn()

    assert capability._enqueue_proactive_perception_turn("comment") is False
    service.mark_generation_complete(turn)
    assert service.mark_idle(turn) is True
    assert input_queue.empty()  # it was refused, not queued for later


def test_do_not_disturb_refuses_the_screen_turn() -> None:
    capability, service, input_queue = _capability()
    service.set_quiet_for(600)

    assert capability._enqueue_proactive_perception_turn("comment") is False
    assert input_queue.empty()


def test_no_turn_service_means_no_proactive_turn() -> None:
    capability, _service, input_queue = _capability(with_service=False)

    assert capability._enqueue_proactive_perception_turn("comment") is False
    assert input_queue.empty()
