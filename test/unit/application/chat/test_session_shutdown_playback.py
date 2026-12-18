"""Closing a session holds playback settlement until the workers stopped, then settles before saving."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from application.chat.runtime import session as session_runtime
from test.unit.application.chat.test_session_runtime import (  # noqa: F401 - autouse isolation
    _Initialization,
    _options,
    _reset_active_initialization,
    _startup,
    _Transport,
)

pytestmark = pytest.mark.unit


def _components() -> session_runtime._RuntimeComponents:
    return session_runtime._RuntimeComponents(
        workflow=SimpleNamespace(stop=Mock()),
        input_queue=None,
        dialog_queue=None,
        presentation_queue=None,
        ui_worker=None,
        presentation_assets=SimpleNamespace(bgm_paths=[]),
        effect_keyword_map={},
        text_processor=None,
        opencc=None,
    )


@pytest.fixture
def playback(monkeypatch):
    calls: list[str] = []
    settlement = SimpleNamespace(hold=lambda: calls.append("hold"), finish=Mock(), calls=calls)
    monkeypatch.setattr(
        "application.runtime.context.try_get_app_runtime", lambda: SimpleNamespace(playback=settlement)
    )
    captured: dict = {}
    monkeypatch.setattr("application.runtime.shutdown.shutdown_chat_runtime", lambda **kwargs: captured.update(kwargs))
    settlement.captured = captured
    return settlement


def test_streaming_close_holds_settlement_before_the_turns_end(playback) -> None:
    session = session_runtime.StreamingChatSession(_options(), _startup(), _Transport(streaming=True), _Initialization())
    session.runtime = _components()
    session.streaming_bindings = SimpleNamespace(runtime_asr=SimpleNamespace(close=lambda: playback.calls.append("asr")))
    session.chat_turn_service = SimpleNamespace(close=lambda: playback.calls.append("turns"))
    session.ui_updates = None

    session._shutdown()
    playback.captured["pre_shutdown"]()

    assert playback.calls == ["hold", "turns", "asr"]
    assert playback.captured["settle_playback"] == playback.finish


def test_headless_close_settles_playback_too(playback) -> None:
    options = _options(stream_endpoint="", headless=True, history="")
    session = session_runtime.HeadlessChatSession(options, _startup(), _Transport(streaming=False), _Initialization())
    session.runtime = _components()

    session._shutdown()

    assert playback.captured["settle_playback"] == playback.finish
