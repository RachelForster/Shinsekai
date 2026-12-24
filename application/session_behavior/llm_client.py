"""Isolated host LLM completion and incremental streaming helpers for SessionBehaviors."""

from __future__ import annotations

from collections.abc import Callable, Iterator, Mapping, Sequence
from contextlib import ExitStack
import inspect
from typing import Any

from ai.llm.adapters.common import filter_adapter_chat_params
from sdk.adapters.usage import usage_feature


def adapter_accepts_response_format(adapter: Any) -> bool:
    """Return True when ``adapter.chat`` declares or accepts ``response_format``."""
    chat_fn = getattr(adapter, "chat", None)
    if not callable(chat_fn):
        return False
    try:
        sig = inspect.signature(chat_fn)
    except (TypeError, ValueError):
        return False
    return any(
        name == "response_format" or param.kind == inspect.Parameter.VAR_KEYWORD
        for name, param in sig.parameters.items()
    )


def extract_chat_completion_text(adapter: Any, response: Any) -> str:
    """Normalize a non-streaming (or fallback iterator) adapter response to text."""
    if response is None:
        return ""
    if isinstance(response, str):
        return response
    if isinstance(response, Iterator):
        parts: list[str] = []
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
                        parts.append(str(piece))
                return "".join(parts)
            for chunk in response:
                if isinstance(chunk, str):
                    parts.append(chunk)
                else:
                    parts.append(str(getattr(chunk, "content", "") or ""))
            return "".join(parts)
    decode = getattr(adapter, "decode_response", None)
    if callable(decode):
        try:
            decoded = decode(response)
            content = getattr(decoded, "content", None)
            if isinstance(content, str):
                return content
        except (AttributeError, IndexError, KeyError, TypeError):
            pass
    text = getattr(response, "text", None)
    if isinstance(text, str):
        return text
    content = getattr(response, "content", None)
    if isinstance(content, str):
        return content
    if isinstance(content, (list, tuple)):
        return "".join(
            block_text
            for block in content
            if isinstance((block_text := getattr(block, "text", None)), str)
        )
    choices = getattr(response, "choices", None)
    if choices:
        message = getattr(choices[0], "message", None)
        if message is not None:
            msg_content = getattr(message, "content", None)
            if isinstance(msg_content, str):
                return msg_content
    return ""


def _prepare_llm_request(
    *,
    config: Any,
    messages: Sequence[Mapping[str, Any]],
    temperature: float | None,
    max_tokens: int | None,
    model: str | None,
    extra_params: Mapping[str, Any] | None,
    adapter_factory: Any,
) -> tuple[Any, list[dict[str, Any]], dict[str, Any]]:
    llm_provider, default_model, base_url, api_key = config.get_llm_api_config()
    if not llm_provider:
        raise RuntimeError("No language model provider is configured.")

    resolved_model = str(model or default_model or "")
    adapter = adapter_factory.create_adapter(
        **config.merged_llm_factory_kwargs(
            llm_provider,
            {
                "llm_provider": llm_provider,
                "api_key": api_key,
                "base_url": base_url,
                "model": resolved_model,
            },
        )
    )
    api_config = getattr(getattr(config, "config", None), "api_config", None)
    raw_params: dict[str, Any] = {}
    if extra_params:
        raw_params.update(dict(extra_params))
    raw_response_format = raw_params.pop("response_format", None)
    if temperature is not None:
        raw_params["temperature"] = float(temperature)
    elif api_config is not None and hasattr(api_config, "temperature"):
        raw_params.setdefault("temperature", float(api_config.temperature))
    if max_tokens is not None:
        raw_params["max_tokens"] = int(max_tokens)

    filtered = filter_adapter_chat_params(adapter, raw_params)
    if (
        isinstance(raw_response_format, Mapping)
        and adapter_accepts_response_format(adapter)
    ):
        filtered["response_format"] = dict(raw_response_format)
    payload_messages = [dict(message) for message in messages]
    return adapter, payload_messages, filtered


def complete_runtime_llm(
    *,
    config: Any,
    messages: Sequence[Mapping[str, Any]],
    temperature: float | None = None,
    max_tokens: int | None = None,
    model: str | None = None,
    extra_params: Mapping[str, Any] | None = None,
    adapter_factory: Any,
) -> str:
    """Execute an isolated synchronous LLM completion using host credentials."""
    adapter, payload_messages, filtered = _prepare_llm_request(
        config=config,
        messages=messages,
        temperature=temperature,
        max_tokens=max_tokens,
        model=model,
        extra_params=extra_params,
        adapter_factory=adapter_factory,
    )
    with usage_feature("behavior"):
        response = adapter.chat(payload_messages, stream=False, **filtered)
    return extract_chat_completion_text(adapter, response)


def stream_runtime_llm(
    *,
    config: Any,
    messages: Sequence[Mapping[str, Any]],
    temperature: float | None = None,
    max_tokens: int | None = None,
    model: str | None = None,
    extra_params: Mapping[str, Any] | None = None,
    cancelled: Callable[[], bool] | None = None,
    adapter_factory: Any,
) -> Iterator[str]:
    """Execute an isolated streaming LLM completion, yielding incremental content."""
    cancel_fn: Callable[[], bool] = cancelled if callable(cancelled) else (lambda: False)
    adapter, payload_messages, filtered = _prepare_llm_request(
        config=config,
        messages=messages,
        temperature=temperature,
        max_tokens=max_tokens,
        model=model,
        extra_params=extra_params,
        adapter_factory=adapter_factory,
    )

    def _iter_chunks() -> Iterator[str]:
        if cancel_fn():
            return
        with usage_feature("behavior"):
            response = adapter.chat(payload_messages, stream=True, **filtered)
        if response is None:
            return
        if isinstance(response, str):
            if response and not cancel_fn():
                yield response
            return
        if isinstance(response, Iterator):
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
                        piece = getattr(delta, "content", None)
                        if piece:
                            yield str(piece)
                    return
                for chunk in response:
                    if cancel_fn():
                        break
                    text = (
                        chunk
                        if isinstance(chunk, str)
                        else str(getattr(chunk, "content", "") or "")
                    )
                    if text:
                        yield text
                return
        if not cancel_fn():
            text = extract_chat_completion_text(adapter, response)
            if text:
                yield text

    return _iter_chunks()


__all__ = [
    "adapter_accepts_response_format",
    "complete_runtime_llm",
    "extract_chat_completion_text",
    "stream_runtime_llm",
]
