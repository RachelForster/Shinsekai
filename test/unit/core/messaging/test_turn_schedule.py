"""Scheduling policy for host-initiated chat turns (pure functions)."""

from __future__ import annotations

import pytest

from core.chat_history.models import PERCEPTION_SOURCE
from core.messaging.turn_schedule import (
    PERCEPTION_TTL_SEC,
    PROACTIVE_TTL_SEC,
    PendingTurn,
    TurnPriority,
    admits,
    drop_unadmitted,
    enqueue,
    expiry_for,
    is_quiet_sensitive,
    priority_of,
    select_next,
    take_next,
)
from sdk.messages import (
    AGENT_QUESTION_SOURCE,
    AGENT_REPORT_SOURCE,
    PLUGIN_PROMPT_SOURCE,
    USER_INPUT_SOURCE,
)

pytestmark = pytest.mark.unit


def _turn(source: str, text: str = "", *, at: float = 0.0, ttl: float | None = None, key: str | None = None):
    return PendingTurn(
        text=text or source,
        source=source,
        created_at=at,
        expires_at=expiry_for(source, now=at, ttl_sec=ttl),
        dedupe_key=key,
    )


def test_priority_runs_user_question_report_perception_proactive() -> None:
    order = [USER_INPUT_SOURCE, AGENT_QUESTION_SOURCE, AGENT_REPORT_SOURCE, PERCEPTION_SOURCE, PLUGIN_PROMPT_SOURCE]

    assert [priority_of(source) for source in order] == sorted(
        (priority_of(source) for source in order), reverse=True
    )
    assert priority_of("custom_plugin_source") == TurnPriority.PROACTIVE


def test_select_next_takes_the_highest_priority_then_the_earliest() -> None:
    pending = [
        _turn(PLUGIN_PROMPT_SOURCE, at=0.0),
        _turn(AGENT_REPORT_SOURCE, "first report", at=1.0),
        _turn(PERCEPTION_SOURCE, at=2.0),
        _turn(AGENT_REPORT_SOURCE, "second report", at=3.0),
    ]

    assert select_next(pending, now=4.0, quiet_until=None).text == "first report"
    pending.append(_turn(AGENT_QUESTION_SOURCE, "question", at=5.0))
    assert select_next(pending, now=5.0, quiet_until=None).text == "question"


def test_equal_timestamps_keep_arrival_order() -> None:
    pending = [_turn(AGENT_REPORT_SOURCE, "a"), _turn(AGENT_REPORT_SOURCE, "b")]

    chosen, remaining = take_next(pending, now=0.0, quiet_until=None)

    assert chosen.text == "a"
    assert [item.text for item in remaining] == ["b"]


def test_default_lifetimes_by_source() -> None:
    assert expiry_for(PERCEPTION_SOURCE, now=10.0) == 10.0 + PERCEPTION_TTL_SEC == 30.0
    assert expiry_for(PLUGIN_PROMPT_SOURCE, now=10.0) == 10.0 + PROACTIVE_TTL_SEC == 70.0
    assert expiry_for(AGENT_REPORT_SOURCE, now=10.0) is None
    assert expiry_for(AGENT_QUESTION_SOURCE, now=10.0) is None
    assert expiry_for(USER_INPUT_SOURCE, now=10.0, ttl_sec=1.0) is None
    assert expiry_for(PERCEPTION_SOURCE, now=10.0, ttl_sec=5.0) == 15.0


def test_expired_turns_are_dropped() -> None:
    pending = [_turn(PERCEPTION_SOURCE, at=0.0), _turn(PLUGIN_PROMPT_SOURCE, at=0.0)]

    assert select_next(pending, now=19.9, quiet_until=None).source == PERCEPTION_SOURCE
    chosen, remaining = take_next(pending, now=20.0, quiet_until=None)
    assert chosen.source == PLUGIN_PROMPT_SOURCE
    assert remaining == []
    assert take_next(pending, now=60.0, quiet_until=None) == (None, [])


def test_task_reports_and_questions_never_expire() -> None:
    report = _turn(AGENT_REPORT_SOURCE, at=0.0)
    question = _turn(AGENT_QUESTION_SOURCE, at=0.0)

    assert drop_unadmitted([report, question], now=86_400.0, quiet_until=None) == [report, question]


def test_do_not_disturb_drops_optional_chatter_but_keeps_task_turns() -> None:
    pending = [
        _turn(PERCEPTION_SOURCE, at=0.0),
        _turn(PLUGIN_PROMPT_SOURCE, at=0.0),
        _turn(AGENT_REPORT_SOURCE, "report", at=0.0),
    ]

    chosen, remaining = take_next(pending, now=1.0, quiet_until=600.0)

    assert chosen.text == "report"
    assert remaining == []
    assert is_quiet_sensitive(PERCEPTION_SOURCE) and is_quiet_sensitive(PLUGIN_PROMPT_SOURCE)
    assert not is_quiet_sensitive(AGENT_REPORT_SOURCE)
    assert not is_quiet_sensitive(AGENT_QUESTION_SOURCE)


def test_dropped_chatter_is_not_replayed_after_do_not_disturb_ends() -> None:
    pending = [_turn(PLUGIN_PROMPT_SOURCE, at=0.0)]

    _chosen, pending = take_next(pending, now=1.0, quiet_until=30.0)

    assert take_next(pending, now=31.0, quiet_until=None) == (None, [])


def test_user_input_always_passes_a_checkpoint() -> None:
    assert admits(USER_INPUT_SOURCE, 0.0, now=100.0, quiet_until=1_000.0)
    assert admits("", None, now=100.0, quiet_until=1_000.0)
    assert not admits(PERCEPTION_SOURCE, None, now=100.0, quiet_until=1_000.0)
    assert admits(PERCEPTION_SOURCE, 120.0, now=100.0, quiet_until=100.0)
    assert not admits(AGENT_REPORT_SOURCE, 100.0, now=100.0, quiet_until=None)


def test_same_dedupe_key_keeps_only_the_latest() -> None:
    pending: list[PendingTurn] = []
    pending = enqueue(pending, _turn(AGENT_REPORT_SOURCE, "attempt-1 old", key="attempt-1"))
    pending = enqueue(pending, _turn(AGENT_REPORT_SOURCE, "attempt-2", key="attempt-2"))
    pending = enqueue(pending, _turn(AGENT_REPORT_SOURCE, "attempt-1 new", key="attempt-1"))
    pending = enqueue(pending, _turn(AGENT_QUESTION_SOURCE, "no key"))
    pending = enqueue(pending, _turn(AGENT_QUESTION_SOURCE, "no key"))

    assert [item.text for item in pending] == ["attempt-2", "attempt-1 new", "no key", "no key"]
