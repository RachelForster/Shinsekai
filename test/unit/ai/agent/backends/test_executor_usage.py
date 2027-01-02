"""Task-level costs and tokens stay scoped to an individual prompt."""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from ai.agent.backends.external.claude_usage import task_cost
from ai.agent.backends.pi_events import PiEventMapper


@pytest.mark.parametrize(
    "previous,total,delta",
    [(0, 0.13, 0.13), (0.13, 0.15, 0.02), (0.13, 0.13, 0.0),
     (None, 0.15, None), (0.13, 0.10, None), (0.13, None, None), (0.13, True, None)],
)
def test_claude_cumulative_total_only_bills_this_prompt(previous, total, delta):
    saved = []
    state = {}
    session = SimpleNamespace(state=state, save=lambda: saved.append(json.dumps(state)))
    assert task_cost(session, previous, total) == delta
    if type(total) is float:
        assert json.loads(saved[0])["cumulativeCostUSD"] == total
    else:
        assert not saved


@pytest.mark.parametrize("identified", [True, False])
def test_pi_one_usage_per_message_not_per_end_or_token_tuple(identified):
    events = PiEventMapper("attempt", {})
    reported = []
    for number in (1, 2):
        msg = {"role": "assistant", "content": [], "stopReason": "stop",
               "usage": {"input": 3, "output": 2, "totalTokens": 5}}
        if identified:
            msg["id"] = f"message-{number}"
        list(events.map_record({"type": "message_start", "message": msg}))
        for _ in range(2):
            result = events.map_record({"type": "message_end", "message": msg})
            reported.extend(e.payload.total_tokens for e in result if e.type == "usage.updated")
    assert reported == [5, 10]
    assert events.completion({}).result.data["usage"]["total_tokens"] == 10


@pytest.mark.parametrize("error", ["HTTP 402 Payment Required", "RESOURCE_EXHAUSTED: project credits"])
def test_pi_quota_error_is_specific_and_private(error):
    events = PiEventMapper("attempt", {})
    events.stop_reason = "error"
    events.provider_error = error + " private details"
    result = events.completion({})
    assert result.error.code == "LIMIT_EXCEEDED"
    assert "private details" not in result.error.message
