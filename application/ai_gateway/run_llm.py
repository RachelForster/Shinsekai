"""Host LLM completion and streaming use cases for the HTTP AI gateway."""

from __future__ import annotations

from collections.abc import Callable, Iterator, Mapping, Sequence
from contextlib import ExitStack
from dataclasses import dataclass
from typing import Any

from application.runtime.provider_bindings import configure_builtin_runtime_adapters
from application.session_behavior.llm_client import (
    _prepare_llm_request,
    extract_chat_completion_text,
)
from sdk.exception import AppError
from sdk.adapters.usage import usage_feature

_HOST_MODEL_SENTINELS = frozenset({"", "default", "auto", "__host__", "shinsekai-host"})


@dataclass(frozen=True, slots=True)
class GatewayLLMResult:
    """Normalized non-streaming gateway chat completion result."""

    content: str
    reasoning: str
    provider: str
    model: str
    finish_reason: str = "stop"


@dataclass(frozen=True, slots=True)
class GatewayLLMDelta:
    """Normalized incremental chunk emitted by a streaming gateway LLM call."""

    content: str = ""
    reasoning: str = ""


def _validate_messages(messages: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    if not isinstance(messages, Sequence) or isinstance(messages, (str, bytes)) or not messages:
        raise AppError(
            "ai_gateway.invalid_messages",
            fallback_message="messages must be a non-empty list of message objects.",
            http_status=400,
        )
    normalized: list[dict[str, Any]] = []
    for index, item in enumerate(messages):
        if not isinstance(item, Mapping):
            raise AppError(
                "ai_gateway.invalid_messages",
                params={"index": index},
                fallback_message=f"messages[{index}] must be an object.",
                http_status=400,
            )
        role = str(item.get("role") or "").strip()
        if not role:
            raise AppError(
                "ai_gateway.invalid_messages",
                params={"index": index},
                fallback_message=f"messages[{index}].role is required.",
                http_status=400,
            )
        entry = dict(item)
        entry["role"] = role
        normalized.append(entry)
    return normalized


def _resolve_requested_model(model: str | None, default_model: str) -> str:
    requested = str(model or "").strip()
    if requested.lower() in _HOST_MODEL_SENTINELS:
        return str(default_model or "").strip()
    return requested


def _prepare_gateway_llm(
    *,
    config: Any,
    messages: Sequence[Mapping[str, Any]],
    temperature: float | None = None,
    max_tokens: int | None = None,
    model: str | None = None,
    extra_params: Mapping[str, Any] | None = None,
    adapter_factory: Any = None,
) -> tuple[Any, list[dict[str, Any]], dict[str, Any], str, str]:
    normalized_messages = _validate_messages(messages)
    getter = getattr(config, "get_llm_api_config", None)
    if not callable(getter):
        raise AppError(
            "ai_gateway.llm_not_configured",
            fallback_message="No language model provider is configured.",
            http_status=503,
        )
    llm_provider, default_model, _base_url, _api_key = getter()
    provider_name = str(llm_provider or "").strip()
    if not provider_name:
        raise AppError(
            "ai_gateway.llm_not_configured",
            fallback_message="No language model provider is configured.",
            http_status=503,
        )

    factory = adapter_factory
    if factory is None:
        configure_builtin_runtime_adapters()
        from ai.llm.adapter_factory import LLMAdapterFactory

        factory = LLMAdapterFactory

    resolved_model = _resolve_requested_model(model, str(default_model or ""))

    # Default response_format to plain text unless explicitly requested so
    # adapters such as OpenAIAdapter/DeepSeekAdapter do not enforce json_object.
    merged_extra: dict[str, Any] = dict(extra_params or {})
    if "response_format" not in merged_extra:
        merged_extra["response_format"] = {"type": "text"}

    try:
        adapter, payload_messages, filtered = _prepare_llm_request(
            config=config,
            messages=normalized_messages,
            temperature=temperature,
            max_tokens=max_tokens,
            model=resolved_model,
            extra_params=merged_extra,
            adapter_factory=factory,
        )
    except ValueError as exc:
        raise AppError(
            "ai_gateway.llm_not_configured",
            fallback_message=str(exc),
            http_status=503,
        ) from exc

    return adapter, payload_messages, filtered, provider_name, resolved_model


def _extract_reasoning_fallback(response: Any) -> str:
    direct = getattr(response, "reasoning", None)
    if isinstance(direct, str) and direct:
        return direct
    choices = getattr(response, "choices", None)
    if choices:
        message = getattr(choices[0], "message", None)
        if message is not None:
            for attr in ("reasoning_content", "reasoning"):
                value = getattr(message, attr, None)
                if isinstance(value, str) and value:
                    return value
    return ""


def _is_stream_iterable(value: Any) -> bool:
    return isinstance(value, Iterator)


def _extract_complete_response(adapter: Any, response: Any) -> tuple[str, str]:
    if response is None:
        raise AppError(
            "ai_gateway.llm_empty_response",
            fallback_message="Language model adapter returned no response.",
            http_status=502,
        )
    if _is_stream_iterable(response):
        content_parts: list[str] = []
        reasoning_parts: list[str] = []
        with ExitStack() as stack:
            resp_close = getattr(response, "close", None)
            if callable(resp_close):
                stack.callback(resp_close)
            iter_stream = getattr(adapter, "iter_response_stream", None)
            if callable(iter_stream):
                deltas = iter_stream(response, cancelled=lambda: False)
                delta_close = getattr(deltas, "close", None)
                if callable(delta_close):
                    stack.callback(delta_close)
                for delta in deltas:
                    piece = getattr(delta, "content", None)
                    if piece:
                        content_parts.append(str(piece))
                    thought = getattr(delta, "reasoning", None)
                    if thought:
                        reasoning_parts.append(str(thought))
                return "".join(content_parts), "".join(reasoning_parts)
            for chunk in response:
                if isinstance(chunk, str):
                    content_parts.append(chunk)
                else:
                    content_parts.append(str(getattr(chunk, "content", "") or ""))
                    thought = getattr(chunk, "reasoning", None)
                    if thought:
                        reasoning_parts.append(str(thought))
            return "".join(content_parts), "".join(reasoning_parts)

    decode = getattr(adapter, "decode_response", None)
    if callable(decode):
        try:
            decoded = decode(response)
            content = getattr(decoded, "content", None)
            reasoning = getattr(decoded, "reasoning", None)
            if isinstance(content, str):
                return content, str(reasoning or "")
        except (AttributeError, IndexError, KeyError, TypeError):
            pass

    return extract_chat_completion_text(adapter, response), _extract_reasoning_fallback(response)


def complete_gateway_llm(
    *,
    config: Any,
    messages: Sequence[Mapping[str, Any]],
    temperature: float | None = None,
    max_tokens: int | None = None,
    model: str | None = None,
    extra_params: Mapping[str, Any] | None = None,
    adapter_factory: Any = None,
) -> GatewayLLMResult:
    """Execute a synchronous chat completion using the host's configured LLM."""
    adapter, payload_messages, filtered, provider, resolved_model = _prepare_gateway_llm(
        config=config,
        messages=messages,
        temperature=temperature,
        max_tokens=max_tokens,
        model=model,
        extra_params=extra_params,
        adapter_factory=adapter_factory,
    )
    with usage_feature("plugin", override=False):
        response = adapter.chat(payload_messages, stream=False, **filtered)
    content, reasoning = _extract_complete_response(adapter, response)
    return GatewayLLMResult(
        content=content,
        reasoning=reasoning,
        provider=provider,
        model=resolved_model,
    )


def stream_gateway_llm(
    *,
    config: Any,
    messages: Sequence[Mapping[str, Any]],
    temperature: float | None = None,
    max_tokens: int | None = None,
    model: str | None = None,
    extra_params: Mapping[str, Any] | None = None,
    cancelled: Callable[[], bool] | None = None,
    adapter_factory: Any = None,
) -> tuple[str, str, Iterator[GatewayLLMDelta]]:
    """Prepare and return ``(provider, model, delta_iterator)`` for SSE streaming."""
    cancel_fn: Callable[[], bool] = cancelled if callable(cancelled) else (lambda: False)
    adapter, payload_messages, filtered, provider, resolved_model = _prepare_gateway_llm(
        config=config,
        messages=messages,
        temperature=temperature,
        max_tokens=max_tokens,
        model=model,
        extra_params=extra_params,
        adapter_factory=adapter_factory,
    )

    def _iter_deltas() -> Iterator[GatewayLLMDelta]:
        if cancel_fn():
            return
        with usage_feature("plugin", override=False):
            response = adapter.chat(payload_messages, stream=True, **filtered)
        if response is None:
            raise AppError(
                "ai_gateway.llm_empty_response",
                fallback_message="Language model adapter returned no response.",
                http_status=502,
            )
        if isinstance(response, str):
            if response and not cancel_fn():
                yield GatewayLLMDelta(content=response)
            return
        if _is_stream_iterable(response):
            with ExitStack() as stack:
                resp_close = getattr(response, "close", None)
                if callable(resp_close):
                    stack.callback(resp_close)
                iter_stream = getattr(adapter, "iter_response_stream", None)
                if callable(iter_stream):
                    deltas = iter_stream(response, cancelled=cancel_fn)
                    delta_close = getattr(deltas, "close", None)
                    if callable(delta_close):
                        stack.callback(delta_close)
                    for delta in deltas:
                        if cancel_fn():
                            break
                        piece = str(getattr(delta, "content", "") or "")
                        thought = str(getattr(delta, "reasoning", "") or "")
                        if piece or thought:
                            yield GatewayLLMDelta(content=piece, reasoning=thought)
                    return
                for chunk in response:
                    if cancel_fn():
                        break
                    if isinstance(chunk, str):
                        if chunk:
                            yield GatewayLLMDelta(content=chunk)
                    else:
                        piece = str(getattr(chunk, "content", "") or "")
                        thought = str(getattr(chunk, "reasoning", "") or "")
                        if piece or thought:
                            yield GatewayLLMDelta(content=piece, reasoning=thought)
                return
        if not cancel_fn():
            content, reasoning = _extract_complete_response(adapter, response)
            if content or reasoning:
                yield GatewayLLMDelta(content=content, reasoning=reasoning)

    return provider, resolved_model, _iter_deltas()


__all__ = [
    "GatewayLLMDelta",
    "GatewayLLMResult",
    "complete_gateway_llm",
    "stream_gateway_llm",
]
