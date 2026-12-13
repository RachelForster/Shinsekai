"""Flex (service_tier) request rules of the OpenAI adapter: no double billing, no silent standard price."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from ai.llm.adapters.openai import OpenAIAdapter
from ai.llm.adapters.service_tier import (
    FLEX_CAPACITY_EXHAUSTED_ERROR_CODE,
    FLEX_CAPACITY_RETRY_DELAYS,
    FLEX_REQUEST_TIMEOUT_SECONDS,
    MAX_RETRY_AFTER_SECONDS,
)
from sdk.exception.presenter import format_llm_exception_message
from sdk.exception.types import AppError

pytestmark = pytest.mark.unit


class _TierError(Exception):
    def __init__(self, status_code: int | None, message: str, *, headers: dict | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.response = SimpleNamespace(status_code=status_code, headers=headers or {})


def _capacity(headers: dict | None = None) -> _TierError:
    return _TierError(429, "Resource Unavailable for flex processing", headers=headers)


class _Completions:
    def __init__(self, *errors: Exception) -> None:
        self.calls: list[dict] = []
        self.errors = list(errors)

    def create(self, **kwargs):
        self.calls.append(kwargs)
        if self.errors:
            raise self.errors.pop(0)
        return SimpleNamespace(choices=[])


def _flex_adapter(*errors: Exception, standard_fallback: bool = False):
    adapter = OpenAIAdapter(
        api_key="sk",
        model="gpt-5-mini",
        service_tier="flex",
        flex_standard_fallback=standard_fallback,
    )
    completions = _Completions(*errors)
    adapter.client = SimpleNamespace(chat=SimpleNamespace(completions=completions))
    sleeps: list[float] = []
    adapter._sleep = sleeps.append
    return adapter, completions, sleeps


def _tiers(completions: _Completions) -> list:
    return [call.get("service_tier") for call in completions.calls]


def _chat(adapter: OpenAIAdapter):
    return adapter.chat([{"role": "user", "content": "hi"}])


def test_flex_tier_is_sent() -> None:
    adapter, completions, sleeps = _flex_adapter()

    assert _chat(adapter) is not None
    assert _tiers(completions) == ["flex"]
    assert sleeps == []


def test_adapter_without_tier_sends_no_service_tier() -> None:
    adapter = OpenAIAdapter(api_key="sk", model="gpt-4o")
    completions = _Completions()
    adapter.client = SimpleNamespace(chat=SimpleNamespace(completions=completions))

    _chat(adapter)

    assert "service_tier" not in completions.calls[0]


def test_unsupported_tier_is_dropped_for_this_model() -> None:
    adapter, completions, _sleeps = _flex_adapter(_TierError(400, "Unsupported parameter: 'service_tier'"))

    assert _chat(adapter) is not None
    _chat(adapter)

    assert _tiers(completions) == ["flex", None, None]


def test_capacity_errors_are_retried_on_flex_with_growing_backoff() -> None:
    adapter, completions, sleeps = _flex_adapter(_capacity(), _capacity())

    assert _chat(adapter) is not None

    assert _tiers(completions) == ["flex", "flex", "flex"]
    assert sleeps == list(FLEX_CAPACITY_RETRY_DELAYS)
    assert sleeps == sorted(sleeps)


@pytest.mark.parametrize(
    "error",
    [
        # Gemini Flex inference: "The system is currently at capacity."
        _TierError(503, "The system is currently at capacity. status: UNAVAILABLE"),
        _TierError(429, "Resource has been exhausted (e.g. check quota). status: RESOURCE_EXHAUSTED"),
    ],
)
def test_gemini_capacity_errors_are_retried_on_flex(error) -> None:
    adapter, completions, sleeps = _flex_adapter(error)

    assert _chat(adapter) is not None

    assert _tiers(completions) == ["flex", "flex"]
    assert sleeps == [FLEX_CAPACITY_RETRY_DELAYS[0]]


def test_openrouter_without_a_flex_endpoint_drops_the_tier() -> None:
    adapter, completions, _sleeps = _flex_adapter(_TierError(404, "No endpoints found that support service_tier flex"))

    _chat(adapter)

    assert _tiers(completions) == ["flex", None]
    assert adapter.service_tier is None


def test_flex_adapters_get_a_long_client_timeout() -> None:
    flex = OpenAIAdapter(api_key="sk", model="gemini-2.5-flash", service_tier="flex")
    plain = OpenAIAdapter(api_key="sk", model="gemini-2.5-flash")

    assert flex.client.timeout == FLEX_REQUEST_TIMEOUT_SECONDS
    assert plain.client.timeout != FLEX_REQUEST_TIMEOUT_SECONDS


def test_retry_after_header_is_honoured_and_capped() -> None:
    adapter, _completions, sleeps = _flex_adapter(_capacity({"retry-after": "7"}), _capacity({"retry-after": "999"}))

    _chat(adapter)

    assert sleeps == [7.0, MAX_RETRY_AFTER_SECONDS]


def test_exhausted_capacity_raises_without_any_standard_price_request() -> None:
    adapter, completions, sleeps = _flex_adapter(_capacity(), _capacity(), _capacity())

    with pytest.raises(AppError) as raised:
        _chat(adapter)

    assert raised.value.error_code == FLEX_CAPACITY_EXHAUSTED_ERROR_CODE
    assert raised.value.error_params == {"attempts": 3}
    assert _tiers(completions) == ["flex", "flex", "flex"]
    assert len(sleeps) == 2
    # Flex stays on for later requests.
    assert adapter.service_tier == "flex"


def test_standard_price_fallback_sends_exactly_one_standard_request_after_the_retries(caplog) -> None:
    adapter, completions, _sleeps = _flex_adapter(_capacity(), _capacity(), _capacity(), standard_fallback=True)

    with caplog.at_level("WARNING"):
        assert _chat(adapter) is not None

    assert _tiers(completions) == ["flex", "flex", "flex", None]
    assert any(getattr(r, "event", "") == "llm.service_tier.standard_fallback" for r in caplog.records)
    assert adapter.service_tier == "flex"


@pytest.mark.parametrize(
    "error",
    [
        _TierError(None, "Request timed out"),
        _TierError(500, "server error"),
        _TierError(502, "bad gateway"),
        _TierError(404, "model not found"),
        _TierError(400, "bad messages"),
        _TierError(429, "Rate limit reached for requests"),
    ],
)
def test_other_failures_are_never_resent(error) -> None:
    adapter, completions, sleeps = _flex_adapter(error, standard_fallback=True)

    try:
        _chat(adapter)
    except Exception:
        pass

    assert _tiers(completions) == ["flex"]
    assert sleeps == []


def test_capacity_error_is_shown_as_a_localized_chat_message() -> None:
    from i18n import bind_language

    error = AppError(FLEX_CAPACITY_EXHAUSTED_ERROR_CODE, {"attempts": 3})
    with bind_language("en"):
        message = format_llm_exception_message(error, fallback_message="fallback")

    assert "3" in message and "standard price" in message
