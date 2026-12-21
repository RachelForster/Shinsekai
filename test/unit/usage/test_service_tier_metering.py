"""Exercise the real adapter and usage sink together without contacting a provider."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from threading import Event
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from ai.llm.adapters.openai import OpenAIAdapter
from ai.llm.usage_metering import meter_llm_adapter
from core.usage.pricing import cost_at_price, price_from_table_entry
from sdk.adapters.usage import UsageEvent, bind_usage_sink
from sdk.exception.types import AppError

pytestmark = pytest.mark.unit


@pytest.fixture
def events():
    seen: list[UsageEvent] = []
    bind_usage_sink(seen.append)
    try:
        yield seen
    finally:
        bind_usage_sink(None)


class _HttpError(RuntimeError):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status_code = status


def _adapter(*responses, fallback=True):
    adapter = OpenAIAdapter(
        api_key="unused", model="gemini-4-hydrogen", service_tier="flex", flex_standard_fallback=fallback,
    )
    adapter.provider = "Gemini"
    create = Mock(side_effect=responses)
    adapter.client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))
    adapter._sleep = lambda _: None
    return meter_llm_adapter(adapter, base_url="https://generativelanguage.googleapis.com/v1beta/openai"), create


def _usage(**metadata):
    return SimpleNamespace(usage={"prompt_tokens": 11502, "completion_tokens": 49}, choices=[], **metadata)


def _busy():
    return [_HttpError(503, "UNAVAILABLE: at capacity") for _ in range(3)]


def test_disabled_fallback_reports_no_cost_for_failed_attempts(events):
    adapter, create = _adapter(*_busy(), _usage(), fallback=False)
    with pytest.raises(AppError):
        adapter.chat([])
    assert create.call_count == 3
    assert events == []
    adapter.chat([])
    assert [event.tier for event in events] == ["flex"]


def test_capacity_fallback_costs_standard_once_and_next_request_can_still_use_flex(events):
    adapter, create = _adapter(*_busy(), _usage(), _usage())
    adapter.chat([])
    adapter.chat([])
    assert [c.kwargs.get("service_tier") for c in create.call_args_list] == ["flex"] * 3 + [None, "flex"]
    assert [event.tier for event in events] == ["", "flex"]
    price = price_from_table_entry({
        "input_cost_per_token": 1.5e-6, "output_cost_per_token": 7.5e-6,
        "input_cost_per_token_flex": 0.75e-6, "output_cost_per_token_flex": 3.75e-6,
    })
    assert [cost_at_price(price, event) for event in events] == pytest.approx([0.0176205, 0.00881025])


@pytest.mark.parametrize("status", [400, 404, 422])
def test_rejected_tier_is_metered_as_standard_even_when_a_later_call_can_retry_it(events, status):
    adapter, _ = _adapter(_HttpError(status, "unsupported service_tier"), _usage())
    adapter.chat([])
    assert [event.tier for event in events] == [""]
    assert adapter.service_tier == ("flex" if status == 404 else None)


def test_stream_keeps_its_own_tier_when_consumed_after_another_call(events):
    adapter, _ = _adapter(*_busy(), iter([_usage()]), _usage())
    stream = adapter.chat([], stream=True)
    adapter.chat([])
    assert list(stream) == []
    stream.close()
    assert [event.tier for event in events] == ["flex", ""]


def test_overlapping_calls_on_one_adapter_keep_separate_tiers(events):
    adapter, create = _adapter()
    standard_started = Event()
    flex_started = Event()
    standard_done = Event()

    def send(**kwargs):
        if not kwargs.get("service_tier"):
            standard_started.set()
            assert flex_started.wait(timeout=5)
        elif not standard_started.is_set():
            raise _HttpError(503, "UNAVAILABLE: at capacity")
        else:
            flex_started.set()
            assert standard_done.wait(timeout=5)
        return _usage()

    create.side_effect = send
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(adapter.chat, [])
        assert standard_started.wait(timeout=5)
        second = pool.submit(adapter.chat, [])
        try:
            assert first.result(timeout=5) is not None
        finally:
            standard_done.set()
        assert second.result(timeout=5) is not None
    assert [event.tier for event in events] == ["", "flex"]


def test_reported_tier_wins_over_the_successful_request(events):
    adapter, _ = _adapter(*_busy(), _usage(service_tier="flex"), _usage(service_tier="standard"))
    adapter.chat([])
    adapter.chat([])
    assert [event.tier for event in events] == ["flex", ""]


def test_failed_standard_send_never_marks_a_later_success_as_standard(events):
    adapter, _ = _adapter(*_busy(), _HttpError(400, "unknown stream_options"), iter([_usage()]))
    assert list(adapter.chat([], stream=True)) == []
    assert [event.tier for event in events] == ["flex"]


def test_standard_retry_and_gemini_thinking_are_priced_together_once(events):
    response = _usage()
    response.usage.update(total_tokens=11851, prompt_tokens_details={"cached_tokens": 1000})
    adapter, _ = _adapter(*_busy(), iter([response]))
    assert list(adapter.chat([], stream=True)) == []
    (event,) = events
    assert (event.tier, event.input_tokens, event.cached_input_tokens) == ("", 11502, 1000)
    assert (event.output_tokens, event.reasoning_tokens) == (349, 300)
    price = price_from_table_entry({
        "input_cost_per_token": 1.5e-6,
        "cache_read_input_token_cost": 0.075e-6,
        "output_cost_per_token": 7.5e-6,
    })
    assert cost_at_price(price, event) == pytest.approx((10502 * 1.5 + 1000 * 0.075 + 349 * 7.5) / 1e6)
