"""The LLM worker tells the turn service how a turn that did not complete normally ends."""

from __future__ import annotations

from unittest.mock import MagicMock

import pytest

from core.messaging.turn_lifecycle import TurnOutcome
from sdk.messages import PLUGIN_PROMPT_SOURCE, UserInputMessage
from test.unit.application.test_turn_schedule_workers import (  # noqa: F401 - autouse isolation
    LINE,
    Clock,
    _isolate_app_runtime,
    _run_llm_worker,
    _runtime,
)

pytestmark = pytest.mark.unit


def _outcomes(runtime) -> list[str]:
    ended: list[str] = []
    runtime.chat_turn_service.add_turn_listener(on_end=lambda _turn, outcome: ended.append(outcome.value))
    return ended


def _go_idle(runtime) -> None:
    runtime.chat_turn_service.mark_idle(runtime.chat_turn_service.current_turn())


def test_a_reply_that_plays_out_completes():
    runtime = _runtime(Clock(0.0))
    runtime.llm_manager.chat.return_value = LINE
    ended = _outcomes(runtime)

    _run_llm_worker(runtime, UserInputMessage(text="hello"))
    _go_idle(runtime)

    assert ended == ["completed"]


def test_chatter_that_stays_silent_ends_silent():
    runtime = _runtime(Clock(0.0))
    runtime.llm_manager.chat.return_value = '{"dialog": []}'
    ended = _outcomes(runtime)

    _run_llm_worker(runtime, UserInputMessage(text="nudge", source=PLUGIN_PROMPT_SOURCE, expires_at=60.0))
    _go_idle(runtime)

    assert ended == ["silent"]


@pytest.mark.parametrize("reply", ["not a dialog", RuntimeError("provider down")])
def test_a_model_failure_ends_failed(reply):
    runtime = _runtime(Clock(0.0))
    if isinstance(reply, Exception):
        runtime.llm_manager.chat.side_effect = reply
    else:
        runtime.llm_manager.chat.return_value = reply
    ended = _outcomes(runtime)

    _run_llm_worker(runtime, UserInputMessage(text="hello"))
    _go_idle(runtime)

    assert ended == ["failed"]


def test_a_turn_a_capability_refuses_ends_rejected(monkeypatch):
    runtime = _runtime(Clock(0.0))
    pipeline = MagicMock()
    pipeline.admit_turn.return_value = MagicMock(admitted=False)
    monkeypatch.setattr(
        "application.runtime.workers.llm_worker.get_turn_context_pipeline", lambda _runtime: pipeline
    )
    ended = _outcomes(runtime)

    _run_llm_worker(runtime, UserInputMessage(text="hello"))

    assert ended == ["rejected"]
    runtime.llm_manager.chat.assert_not_called()
    assert runtime.chat_turn_service.turn_outcome(1) is TurnOutcome.REJECTED
