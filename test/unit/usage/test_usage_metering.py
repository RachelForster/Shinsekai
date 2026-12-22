"""Usage is read from provider responses and streams without disturbing callers."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from ai.llm.adapters.common import send_with_stream_usage
from ai.llm.usage_metering import meter_llm_adapter, usage_counts
from sdk.adapters.usage import UsageEvent, bind_usage_sink, usage_feature


@pytest.fixture
def events():
    seen: list[UsageEvent] = []
    bind_usage_sink(seen.append)
    yield seen
    bind_usage_sink(None)


class _Adapter:
    provider = "ChatGPT"
    model = "gpt-4o"
    service_tier = None

    def __init__(self, response):
        self._response = response
        self._current_stream = None

    def chat(self, messages, stream=False, **kwargs):
        if stream:
            self._current_stream = self._response
        return self._response


def test_openai_usage_splits_cached_and_reasoning_tokens():
    usage = {
        "prompt_tokens": 1000,
        "completion_tokens": 200,
        "prompt_tokens_details": {"cached_tokens": 400, "cache_write_tokens": 50},
        "completion_tokens_details": {"reasoning_tokens": 120},
    }
    assert usage_counts(usage) == {
        "input_tokens": 1000,
        "cached_input_tokens": 400,
        "cache_write_tokens": 50,
        "output_tokens": 200,
        "reasoning_tokens": 120,
    }


def test_deepseek_cache_hits_and_openrouter_cost_are_read():
    assert usage_counts({"prompt_tokens": 10, "completion_tokens": 1, "prompt_cache_hit_tokens": 6})[
        "cached_input_tokens"
    ] == 6
    counts = usage_counts({"prompt_tokens": 10, "completion_tokens": 1, "cost": 0.0021})
    assert counts["reported_cost"] == 0.0021 and counts["reported_currency"] == "USD"


def test_anthropic_input_tokens_include_cache_reads_and_writes():
    counts = usage_counts(
        {"input_tokens": 100, "output_tokens": 20, "cache_read_input_tokens": 300, "cache_creation_input_tokens": 50}
    )
    assert counts["input_tokens"] == 450
    assert counts["cached_input_tokens"] == 300 and counts["cache_write_tokens"] == 50


def test_usage_without_counts_is_ignored():
    assert usage_counts(None) is None
    assert usage_counts({}) is None


@pytest.mark.parametrize(
    ("usage", "output", "thinking"),
    [
        ({"prompt_tokens": 15, "completion_tokens": 18, "total_tokens": 175}, 160, 142),
        ({"prompt_tokens": 15, "completion_tokens": 0, "total_tokens": 22}, 7, 7),
        ({"prompt_tokens": 15, "completion_tokens": 18, "total_tokens": 13}, 18, 0),
        ({"prompt_tokens": 15, "completion_tokens": 18}, 18, 0),
        ({"completion_tokens": 18, "total_tokens": 175}, 18, 0),
        ({"prompt_tokens": 15, "total_tokens": 175}, 0, 0),
        ({"prompt_tokens": 15, "completion_tokens": 18, "total_tokens": 33,
          "completion_tokens_details": {"reasoning_tokens": 6}}, 18, 6),
        ({"prompt_tokens": 15, "completion_tokens": 18, "total_tokens": 39,
          "completion_tokens_details": {"reasoning_tokens": 6}}, 24, 6),
    ],
)
def test_gemini_output_includes_hidden_thinking_only_once(events, usage, output, thinking):
    adapter = _Adapter(SimpleNamespace(usage=SimpleNamespace(**usage)))
    adapter.provider = "Gemini"
    meter_llm_adapter(adapter, base_url="https://generativelanguage.googleapis.com/v1beta/openai")
    adapter.chat([])
    (event,) = events
    assert (event.output_tokens, event.reasoning_tokens) == (output, thinking)


@pytest.mark.parametrize("provider", ["Gemini", "ChatGPT", "OpenRouter"])
def test_other_endpoints_keep_their_own_completion_semantics(events, provider):
    usage = {"prompt_tokens": 15, "completion_tokens": 18, "total_tokens": 175}
    adapter = _Adapter(SimpleNamespace(usage=usage))
    adapter.provider = provider
    meter_llm_adapter(adapter, base_url="https://proxy.example/v1")
    adapter.chat([])
    (event,) = events
    assert (event.output_tokens, event.reasoning_tokens) == (18, 0)


def test_non_stream_response_is_reported_with_the_tier_actually_used(events):
    response = SimpleNamespace(usage={"prompt_tokens": 12, "completion_tokens": 3}, service_tier="default")
    adapter = _Adapter(response)
    adapter.service_tier = "flex"
    meter_llm_adapter(adapter, base_url="https://api.openai.com/v1")

    with usage_feature("compact"):
        assert adapter.chat([], stream=False) is response

    (event,) = events
    assert (event.provider, event.model, event.feature) == ("ChatGPT", "gpt-4o", "compact")
    assert event.tier == ""  # asked for flex, served on the standard tier
    assert event.base_host == "api.openai.com"
    assert (event.input_tokens, event.output_tokens) == (12, 3)


def test_requested_tier_is_used_when_the_provider_does_not_echo_one(events):
    adapter = _Adapter(SimpleNamespace(usage={"prompt_tokens": 1, "completion_tokens": 1}))
    adapter.service_tier = "flex"
    meter_llm_adapter(adapter)
    adapter.chat([])
    assert events[0].tier == "flex"


def test_stream_hides_the_usage_only_chunk_and_reports_once(events):
    chunks = [
        SimpleNamespace(choices=[SimpleNamespace(delta="a")], usage=None),
        SimpleNamespace(choices=[], usage={"prompt_tokens": 7, "completion_tokens": 2}),
    ]
    adapter = _Adapter(iter(chunks))
    meter_llm_adapter(adapter)

    stream = adapter.chat([], stream=True)
    assert adapter._current_stream is stream
    assert list(stream) == [chunks[0]]
    stream.close()

    assert [(event.input_tokens, event.output_tokens, event.feature) for event in events] == [(7, 2, "other")]


def test_anthropic_stream_events_keep_the_last_cumulative_output(events):
    class _Stream:
        def __enter__(self):
            return iter(
                [
                    SimpleNamespace(type="message_start", message=SimpleNamespace(usage={"input_tokens": 9, "output_tokens": 1})),
                    SimpleNamespace(type="content_block_delta", delta=SimpleNamespace(type="text_delta", text="hi")),
                    SimpleNamespace(type="message_delta", usage={"output_tokens": 31}),
                ]
            )

        def __exit__(self, *exc_info):
            return False

    adapter = _Adapter(_Stream())
    adapter.provider, adapter.model = "Claude", "claude-sonnet-4-5"
    meter_llm_adapter(adapter)

    with adapter.chat([], stream=True) as stream:
        assert len(list(stream)) == 3

    assert [(event.input_tokens, event.output_tokens) for event in events] == [(9, 31)]


def test_a_failing_sink_never_breaks_the_request():
    def broken(_event):
        raise RuntimeError("disk full")

    bind_usage_sink(broken)
    try:
        response = SimpleNamespace(usage={"prompt_tokens": 1, "completion_tokens": 1})
        adapter = meter_llm_adapter(_Adapter(response))
        assert adapter.chat([]) is response
    finally:
        bind_usage_sink(None)


def test_stream_usage_option_is_dropped_for_endpoints_that_reject_it():
    adapter = SimpleNamespace()
    sent: list[dict] = []

    def send(kwargs):
        sent.append(kwargs)
        if "stream_options" in kwargs:
            raise ValueError("Unknown parameter: stream_options")
        return "ok"

    assert send_with_stream_usage(adapter, send, {"stream": True, "model": "m"}) == "ok"
    assert sent[0]["stream_options"] == {"include_usage": True} and "stream_options" not in sent[1]
    assert send_with_stream_usage(adapter, send, {"stream": True, "model": "m"}) == "ok"
    assert len(sent) == 3  # remembered: no second rejected attempt


def test_non_stream_requests_never_carry_stream_options():
    sent: list[dict] = []
    send_with_stream_usage(SimpleNamespace(), lambda kwargs: sent.append(kwargs), {"stream": False})
    assert sent == [{"stream": False}]
