"""Unit tests for streaming LLM generation and incremental dialog delivery."""

from __future__ import annotations

from queue import Queue
import re
from types import SimpleNamespace
from typing import Any

import pytest

import sdk
from application.session_behavior import HostSessionRuntimePort
from core.messaging.chat_turn_service import ChatTurnOptions, ChatTurnService
from sdk.messages import LLMDialogMessage
import sdk.session_behavior as sdk_behavior
import sdk.session_presentation as sdk_pres


def _make_config(provider: str = "OpenAI"):
    return SimpleNamespace(
        config=SimpleNamespace(api_config=SimpleNamespace(temperature=0.6), characters=[]),
        get_llm_api_config=lambda: (provider, "gpt-test", "https://api.example/v1", "sk-key"),
        merged_llm_factory_kwargs=lambda _provider, base: dict(base),
    )


class _BaseFakeAdapter:
    def get_supported_chat_params(self) -> set[str]:
        return {"temperature", "max_tokens"}


def test_stream_llm_yields_incremental_deltas_closes_on_break_and_respects_cancel(
    monkeypatch,
) -> None:
    events: list[str] = []
    seen_rf: list[Any] = []

    class _ClosableRawResponse:
        def __init__(self, items):
            self._it = iter(items)

        def __iter__(self):
            return self

        def __next__(self):
            return next(self._it)

        def close(self) -> None:
            events.append("response.close")

    class _ClosableDeltaIter:
        def __init__(self, items):
            self._it = iter(items)

        def __iter__(self):
            return self

        def __next__(self):
            return next(self._it)

        def close(self) -> None:
            events.append("deltas.close")

    class _StreamingAdapter:
        def get_supported_chat_params(self) -> set[str]:
            return {"temperature", "max_tokens"}

        def chat(self, messages, stream: bool = False, response_format=None, **_kw):
            del messages
            events.append(f"chat:stream={stream}")
            seen_rf.append(response_format)
            return _ClosableRawResponse(["raw1", "raw2", "raw3"])

        def iter_response_stream(self, response, cancelled=lambda: False):
            del response, cancelled
            return _ClosableDeltaIter(
                [
                    SimpleNamespace(reasoning="thinking...", content=""),
                    SimpleNamespace(reasoning="", content="First "),
                    SimpleNamespace(reasoning="", content="Second"),
                ]
            )

    monkeypatch.setattr(
        "application.session_behavior.runtime_port.LLMAdapterFactory.create_adapter",
        lambda **_kw: _StreamingAdapter(),
    )
    port = HostSessionRuntimePort(plugin_id="com.example.werewolf", config=_make_config())

    # Break early after the first content chunk; reasoning-only delta is skipped and iterators close.
    it = port.stream_llm(
        [{"role": "user", "content": "hi"}],
        extra_params={"response_format": {"type": "text"}},
    )
    collected: list[str] = []
    for chunk in it:
        collected.append(chunk)
        break
    it.close()
    assert collected == ["First "]
    assert seen_rf[-1] == {"type": "text"}
    assert "deltas.close" in events
    assert "response.close" in events

    # Strict adapter without response_format filters unsupported kwarg.
    class _StrictAdapter:
        def get_supported_chat_params(self) -> set[str]:
            return {"temperature"}

        def chat(self, messages, stream: bool = False, temperature: float = 0.5):
            del messages, temperature
            assert stream is True
            yield "strict-chunk"

    monkeypatch.setattr(
        "application.session_behavior.runtime_port.LLMAdapterFactory.create_adapter",
        lambda **_kw: _StrictAdapter(),
    )
    assert (
        list(
            port.stream_llm(
                [{"role": "user", "content": "hi"}],
                extra_params={"response_format": {"type": "json_object"}},
            )
        )
        == ["strict-chunk"]
    )

    # Pre-cancelled call skips adapter.chat completely.
    pre_cancelled_calls = 0

    class _NeverCalledAdapter(_BaseFakeAdapter):
        def chat(self, *_a, **_kw):
            nonlocal pre_cancelled_calls
            pre_cancelled_calls += 1
            return iter(["should-not-run"])

    monkeypatch.setattr(
        "application.session_behavior.runtime_port.LLMAdapterFactory.create_adapter",
        lambda **_kw: _NeverCalledAdapter(),
    )
    assert list(port.stream_llm([{"role": "user", "content": "hi"}], cancelled=lambda: True)) == []
    assert pre_cancelled_calls == 0


def test_stream_llm_handles_raw_iterator_non_stream_fallback_and_missing_provider(
    monkeypatch,
) -> None:
    empty_port = HostSessionRuntimePort(plugin_id="com.example.game", config=_make_config(provider=""))
    with pytest.raises(RuntimeError, match="No language model provider"):
        empty_port.stream_llm([{"role": "user", "content": "hi"}])

    class _RawIterAdapter(_BaseFakeAdapter):
        def chat(self, messages, stream: bool = False, **_kw):
            del messages
            assert stream is True
            yield "a"
            yield SimpleNamespace(content="b")
            yield SimpleNamespace(content="")

    monkeypatch.setattr(
        "application.session_behavior.runtime_port.LLMAdapterFactory.create_adapter",
        lambda **_kw: _RawIterAdapter(),
    )
    port = HostSessionRuntimePort(plugin_id="com.example.game", config=_make_config())
    assert list(port.stream_llm([{"role": "user", "content": "hi"}])) == ["a", "b"]

    class _NonStreamFallbackAdapter(_BaseFakeAdapter):
        def chat(self, messages, stream: bool = False, **_kw):
            del messages, stream
            return SimpleNamespace(text="fallback body")

    monkeypatch.setattr(
        "application.session_behavior.runtime_port.LLMAdapterFactory.create_adapter",
        lambda **_kw: _NonStreamFallbackAdapter(),
    )
    assert list(port.stream_llm([{"role": "user", "content": "hi"}])) == ["fallback body"]


@pytest.mark.parametrize(
    ("format_id", "chunks", "expected_texts"),
    [
        (
            "xml_v1",
            [
                '<say char="Alice" sprite="01">First beat</say>',
                '<say char="Alice" sprite="02">Second beat</say>',
            ],
            ["First beat", "Second beat"],
        ),
        (
            "json_v1",
            [
                '{"dialog":[{"character_name":"Alice","sprite":"01","speech":"First json"},',
                '{"character_name":"Alice","sprite":"02","speech":"Second json"}]}',
            ],
            ["First json", "Second json"],
        ),
    ],
)
def test_create_dialog_stream_parser_and_open_dialog_stream_deliver_before_completion(
    monkeypatch,
    format_id: str,
    chunks: list[str],
    expected_texts: list[str],
) -> None:
    observed_mid_stream: list[tuple[int, bool, bool]] = []
    queue: Queue[Any] = Queue()
    turn_service = ChatTurnService(options=ChatTurnOptions(interrupt_enabled=True))
    app_rt = SimpleNamespace(
        llm_manager=SimpleNamespace(output_format=format_id, media_selection_mode="indexed"),
        chat_turn_service=turn_service,
    )
    port = HostSessionRuntimePort(
        plugin_id="com.example.werewolf",
        config=_make_config(),
        runtime_components=SimpleNamespace(dialog_queue=queue),
        app_runtime=app_rt,
    )

    class _TwoChunkAdapter(_BaseFakeAdapter):
        def chat(self, messages, stream: bool = False, **_kw):
            del messages
            assert stream is True
            yield chunks[0]
            # First complete dialog beat MUST already be queued before chunk 2 arrives.
            observed_mid_stream.append(
                (
                    queue.qsize(),
                    turn_service.is_active(),
                    turn_service.current_turn().generation_complete.is_set(),
                )
            )
            yield chunks[1]

    monkeypatch.setattr(
        "application.session_behavior.runtime_port.LLMAdapterFactory.create_adapter",
        lambda **_kw: _TwoChunkAdapter(),
    )

    parser = port.create_dialog_stream_parser()
    with port.open_dialog_stream() as stream:
        assert turn_service.is_active() is True
        for piece in port.stream_llm([{"role": "user", "content": "speak"}], cancelled=stream.is_cancelled):
            for beat in parser.feed(piece):
                stream.deliver(beat)
        flush_fn = getattr(parser, "flush", None)
        if callable(flush_fn):
            for beat in flush_fn():
                stream.deliver(beat)
        assert turn_service.current_turn().generation_complete.is_set() is False
        total = stream.delivered_count

    assert observed_mid_stream == [(1, True, False)]
    assert turn_service.current_turn().generation_complete.is_set() is True
    assert total == 2
    d1 = queue.get_nowait()
    d2 = queue.get_nowait()
    assert [d1.text, d2.text] == expected_texts
    assert d1.turn_id == turn_service.current_turn().id == d2.turn_id
    assert re.fullmatch(r"[0-9a-f]{64}", d1.dialog_id)
    assert re.fullmatch(r"[0-9a-f]{64}", d2.dialog_id)
    assert d1.dialog_id != d2.dialog_id


def test_open_dialog_stream_handles_empty_exception_and_cancellation(monkeypatch) -> None:
    queue: Queue[Any] = Queue()
    turn_service = ChatTurnService(options=ChatTurnOptions(interrupt_enabled=True))
    port = HostSessionRuntimePort(
        plugin_id="com.example.werewolf",
        config=_make_config(),
        runtime_components=SimpleNamespace(dialog_queue=queue),
        app_runtime=SimpleNamespace(
            llm_manager=SimpleNamespace(output_format="xml_v1"),
            chat_turn_service=turn_service,
        ),
    )

    assert port.deliver_dialogs([]) == 0
    assert turn_service.current_turn().id == 0

    with port.open_dialog_stream() as empty_stream:
        assert turn_service.is_active() is True
        with pytest.raises(TypeError, match="LLMDialogMessage or mapping"):
            empty_stream.deliver("not-a-dialog")  # type: ignore[arg-type]
    assert turn_service.current_turn().generation_complete.is_set() is True
    assert turn_service.is_active() is False

    with pytest.raises(RuntimeError, match="boom"):
        with port.open_dialog_stream():
            raise RuntimeError("boom")
    assert turn_service.current_turn().generation_complete.is_set() is True
    assert turn_service.is_active() is False

    # Cancellation stops stream_llm and ignores subsequent deliver() calls.
    class _CancelMidwayAdapter(_BaseFakeAdapter):
        def chat(self, messages, stream: bool = False, **_kw):
            del messages, stream
            yield '<say char="Alice">Keep</say>'
            turn_service.interrupt()
            yield '<say char="Alice">Drop</say>'

    monkeypatch.setattr(
        "application.session_behavior.runtime_port.LLMAdapterFactory.create_adapter",
        lambda **_kw: _CancelMidwayAdapter(),
    )
    parser = port.create_dialog_stream_parser()
    with port.open_dialog_stream() as stream:
        for piece in port.stream_llm([{"role": "user", "content": "speak"}], cancelled=stream.is_cancelled):
            for beat in parser.feed(piece):
                stream.deliver(beat)
        assert stream.is_cancelled() is True
        assert stream.deliver(LLMDialogMessage(name="Alice", text="Ignored")) is None
        assert stream.delivered_count == 1
    assert queue.qsize() == 1
    assert queue.get_nowait().text == "Keep"


def test_sdk_exports_dialog_stream_session() -> None:
    assert sdk.DialogStreamSession is sdk_behavior.DialogStreamSession
    assert sdk.DialogStreamSession is sdk_pres.DialogStreamSession
