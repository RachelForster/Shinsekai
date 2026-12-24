"""Read the usage a provider reports for each chat request and hand it to the usage sink.

:func:`meter_llm_adapter` wraps one adapter instance's ``chat``; every caller of
that adapter is then metered without knowing about it. Non-streaming responses
are read once; streams are wrapped so the usage carried by their last chunk (or,
for Anthropic, by ``message_start`` / ``message_delta``) is seen as the consumer
iterates. Nothing here may raise into the request path.
"""

from __future__ import annotations

from collections.abc import Iterator, Mapping
from contextvars import ContextVar
from typing import Any

from config.specs.llm import get_llm_provider_spec
from sdk.adapters.usage import USAGE_KIND_LLM, UsageEvent, current_usage_feature, report_usage, usage_host
from sdk.logging import get_logger

logger = get_logger(__name__)

_METERED_ATTR = "_usage_metered"
_GEMINI_SPEC = get_llm_provider_spec("Gemini")
_GEMINI_HOST = usage_host(_GEMINI_SPEC.default_base_url) if _GEMINI_SPEC else None

# Only the send is scoped here. A stream may be consumed after another request
# on the same adapter, so its observer must remember its own successful tier.
_active_send: ContextVar[_UsageObserver | None] = ContextVar("active_usage_send", default=None)


def note_standard_send(adapter: Any) -> None:
    """The transport succeeded without a service tier, even if Flex was requested."""
    observer = _active_send.get()
    if observer is not None and observer._adapter is adapter:
        observer._sent_tier = ""


def _get(value: Any, name: str, default: Any = None) -> Any:
    if value is None:
        return default
    if isinstance(value, Mapping):
        return value.get(name, default)
    return getattr(value, name, default)


def _int(value: Any) -> int:
    try:
        return max(0, int(value or 0))
    except (TypeError, ValueError):
        return 0


def _float_or_none(value: Any) -> float | None:
    try:
        return None if value is None else float(value)
    except (TypeError, ValueError):
        return None


def _gemini_thinking_gap(usage: Any) -> int:
    """Google's OpenAI endpoint can omit thinking from completion_tokens.

    Only a complete set of counters on the same chunk establishes a gap.
    The prompt already includes cached input. Reasoning details are a subset
    of output and must never be charged again on top of the total.
    """
    prompt = _get(usage, "prompt_tokens")
    completion = _get(usage, "completion_tokens")
    total = _get(usage, "total_tokens")
    if not all(type(value) is int and value >= 0 for value in (prompt, completion, total)):
        return 0
    return max(0, total - prompt - completion)


def usage_counts(usage: Any, *, base_host: str = "") -> dict[str, Any] | None:
    """Normalise an OpenAI-style or Anthropic-style ``usage`` object.

    Returns ``None`` when ``usage`` carries no token counts at all.
    """
    if usage is None:
        return None
    if _get(usage, "prompt_tokens") is not None or _get(usage, "completion_tokens") is not None:
        prompt_details = _get(usage, "prompt_tokens_details")
        completion_details = _get(usage, "completion_tokens_details")
        cached = (
            _int(_get(prompt_details, "cached_tokens"))
            or _int(_get(usage, "prompt_cache_hit_tokens"))  # DeepSeek
            or _int(_get(prompt_details, "prompt_cache_hit_tokens"))
            or _int(_get(usage, "cached_tokens"))  # Moonshot
        )
        counts: dict[str, Any] = {
            "input_tokens": _int(_get(usage, "prompt_tokens")),
            "cached_input_tokens": cached,
            "cache_write_tokens": _int(_get(prompt_details, "cache_write_tokens")),
            "output_tokens": _int(_get(usage, "completion_tokens")),
            "reasoning_tokens": _int(_get(completion_details, "reasoning_tokens")),
        }
        if base_host and base_host == _GEMINI_HOST:
            gap = _gemini_thinking_gap(usage)
            counts["output_tokens"] += gap
            counts["reasoning_tokens"] = max(counts["reasoning_tokens"], gap)
        cost = _float_or_none(_get(usage, "cost"))  # OpenRouter reports the charge itself
        if cost is not None:
            counts["reported_cost"] = cost
            counts["reported_currency"] = "USD"
        return counts
    if _get(usage, "input_tokens") is not None or _get(usage, "output_tokens") is not None:
        # Anthropic: input_tokens excludes cache reads and writes; fold them back in
        # so ``input_tokens`` always means "every prompt token".
        cache_read = _int(_get(usage, "cache_read_input_tokens"))
        cache_write = _int(_get(usage, "cache_creation_input_tokens"))
        return {
            "input_tokens": _int(_get(usage, "input_tokens")) + cache_read + cache_write,
            "cached_input_tokens": cache_read,
            "cache_write_tokens": cache_write,
            "output_tokens": _int(_get(usage, "output_tokens")),
            "reasoning_tokens": 0,
        }
    return None


class _UsageObserver:
    """Collects usage from one response and reports it once."""

    def __init__(self, adapter: Any, requested_tier: str, feature: str) -> None:
        self._adapter = adapter
        self._sent_tier = requested_tier
        self._feature = feature
        self._counts: dict[str, Any] | None = None
        self._tier = ""
        self._reported = False

    def see(self, item: Any) -> None:
        """Inspect a whole response, a stream chunk, or an Anthropic stream event."""
        try:
            tier = _get(item, "service_tier")
            if isinstance(tier, str) and tier:
                self._tier = tier
            host = getattr(self._adapter, "usage_base_host", "")
            counts = usage_counts(_get(item, "usage"), base_host=host)
            message = _get(item, "message")
            if counts is None and message is not None and not isinstance(message, str):
                counts = usage_counts(_get(message, "usage"))  # Anthropic message_start
            if counts is None:
                return
            if self._counts is None:
                self._counts = counts
                return
            # Anthropic message_delta repeats cumulative counts; keep the larger of each.
            for key, value in counts.items():
                if isinstance(value, int):
                    self._counts[key] = max(_int(self._counts.get(key)), value)
                else:
                    self._counts[key] = value
        except Exception:
            logger.debug("Could not read usage from a response", exc_info=True)

    def finish(self) -> None:
        if self._reported or self._counts is None:
            return
        self._reported = True
        try:
            adapter = self._adapter
            report_usage(
                UsageEvent(
                    kind=USAGE_KIND_LLM,
                    provider=str(getattr(adapter, "provider", "") or ""),
                    model=str(getattr(adapter, "model", "") or ""),
                    feature=self._feature,
                    tier=self._actual_tier(),
                    base_host=str(getattr(adapter, "usage_base_host", "") or ""),
                    **self._counts,
                )
            )
        except Exception:
            logger.debug("Could not report usage", exc_info=True)

    def _actual_tier(self) -> str:
        """Prefer the provider's tier, then the tier of the successful send."""
        reported = self._tier.strip().lower()
        if reported in {"flex", "priority", "batch"}:
            return reported
        if reported in {"default", "standard", "auto", "on_demand"}:
            return ""
        return self._sent_tier


def _is_usage_only_chunk(chunk: Any) -> bool:
    """The trailing ``include_usage`` chunk: usage set, ``choices`` empty."""
    choices = _get(chunk, "choices", None)
    return _get(chunk, "usage") is not None and choices is not None and len(choices) == 0


class MeteredStream:
    """Transparent stand-in for a provider stream that watches it for usage.

    Works both as an iterator (OpenAI-style) and as a context manager yielding an
    iterator (Anthropic ``messages.stream``). The usage-only trailing chunk is
    not passed on, so consumers that index ``choices[0]`` keep working.
    """

    def __init__(self, inner: Any, observer: _UsageObserver) -> None:
        self._inner = inner
        self._observer = observer

    def __iter__(self) -> Iterator[Any]:
        try:
            for item in self._inner:
                self._observer.see(item)
                if _is_usage_only_chunk(item):
                    continue
                yield item
        finally:
            self._observer.finish()

    def __enter__(self) -> MeteredStream:
        entered = self._inner.__enter__()
        return MeteredStream(entered, self._observer) if entered is not self._inner else self

    def __exit__(self, *exc_info: Any) -> Any:
        try:
            return self._inner.__exit__(*exc_info)
        finally:
            self._observer.finish()

    def close(self) -> None:
        close = getattr(self._inner, "close", None)
        try:
            if callable(close):
                close()
        finally:
            self._observer.finish()

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)


def meter_llm_adapter(adapter: Any, *, base_url: Any = "") -> Any:
    """Make ``adapter.chat`` report usage; returns the same adapter.

    A request is filed under the ``usage_feature`` scope that ``chat`` is called
    in. The label is read at that moment, so a stream may be consumed later.
    """
    if adapter is None or getattr(adapter, _METERED_ATTR, False):
        return adapter
    original_chat = getattr(adapter, "chat", None)
    if not callable(original_chat):
        return adapter
    try:
        adapter.usage_base_host = usage_host(base_url)
    except Exception:
        return adapter

    def metered_chat(messages: Any, stream: bool = False, **kwargs: Any) -> Any:
        requested_tier = str(getattr(adapter, "service_tier", "") or "").strip().lower()
        observer = _UsageObserver(adapter, requested_tier, current_usage_feature())
        token = _active_send.set(observer)
        try:
            response = original_chat(messages, stream=stream, **kwargs)
        finally:
            _active_send.reset(token)
        if response is None:
            return response
        try:
            if not stream:
                observer.see(response)
                observer.finish()
                return response
            wrapped = MeteredStream(response, observer)
            if getattr(adapter, "_current_stream", None) is response:
                adapter._current_stream = wrapped
            return wrapped
        except Exception:
            logger.debug("Usage metering skipped for one request", exc_info=True)
            return response

    try:
        adapter.chat = metered_chat
        setattr(adapter, _METERED_ATTR, True)
    except Exception:
        logger.debug("Adapter does not allow metering", exc_info=True)
    return adapter


__all__ = ["MeteredStream", "meter_llm_adapter", "note_standard_send", "usage_counts"]
