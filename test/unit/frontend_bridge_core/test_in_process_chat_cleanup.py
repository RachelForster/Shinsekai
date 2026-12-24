"""Regression tests for ``AppStores`` cleanup on early exits in ``in_process_chat``."""

from __future__ import annotations

from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from application.chat.capabilities import SessionCapabilitySet
from application.chat.runtime.session import (
    ChatLaunchOptions,
    HeadlessChatSession,
)
from frontend_bridge_core.transport import in_process_chat as ipc_mod


class _DummyTransport:
    streaming = False
    stream_sink = None

    def close_initialization(self) -> None:
        return None

    def close(self) -> None:
        return None


def _make_options(stores: object) -> ChatLaunchOptions:
    return ChatLaunchOptions(
        args=SimpleNamespace(
            bg="",
            effect_names="",
            headless=True,
            history="",
            init_sprite_path="",
            media_selection_mode="indexed",
            room_id="",
            stream_endpoint="",
            template="default",
            tts="none",
            t2i="",
            workflow="workflow.yaml",
        ),
        config=SimpleNamespace(),
        translate=lambda key, **_kw: key,
        translate_bundle=lambda key, _loc, **_kw: key,
        create_asr_adapter=Mock(),
        asr_language=lambda _cfg: "en",
        started_at=0.0,
        stores=stores,
    )


@pytest.fixture(autouse=True)
def _reset_in_process_handle(monkeypatch):
    monkeypatch.setattr(ipc_mod, "_active_session_handle", None)
    monkeypatch.setattr(ipc_mod, "cancel_chat_initialization", lambda: None)
    monkeypatch.setattr(ipc_mod, "fail_chat_initialization", lambda _exc: None)


def test_in_process_chat_closes_options_when_stopped_after_parse_launch_options(
    monkeypatch,
    tmp_path: Path,
) -> None:
    stores = SimpleNamespace(close=Mock())
    options = _make_options(stores)
    create_transport = Mock()

    def parse_then_stop(_transport, **_kwargs):
        handle = ipc_mod._active_session_handle
        assert handle is not None
        handle.terminate()
        return options

    monkeypatch.setattr(
        ipc_mod, "create_initialization_transport", lambda _endpoints: _DummyTransport()
    )
    monkeypatch.setattr(ipc_mod, "parse_launch_options", parse_then_stop)
    monkeypatch.setattr(ipc_mod, "create_transport", create_transport)

    handle, _ = ipc_mod.spawn_in_process_chat(
        ["in-process-mobile-chat"], cwd=tmp_path, env={}
    )
    assert handle.wait(timeout=5.0) == 0
    create_transport.assert_not_called()
    stores.close.assert_called_once_with()
    assert options.stores is None


def test_in_process_chat_closes_options_when_create_transport_raises(
    monkeypatch,
    tmp_path: Path,
) -> None:
    stores = SimpleNamespace(close=Mock())
    options = _make_options(stores)

    monkeypatch.setattr(
        ipc_mod, "create_initialization_transport", lambda _endpoints: _DummyTransport()
    )
    monkeypatch.setattr(ipc_mod, "parse_launch_options", lambda *_a, **_kw: options)
    monkeypatch.setattr(
        ipc_mod,
        "create_transport",
        Mock(side_effect=RuntimeError("bind failed")),
    )

    handle, _ = ipc_mod.spawn_in_process_chat(
        ["in-process-mobile-chat"], cwd=tmp_path, env={}
    )
    assert handle.wait(timeout=5.0) == 1
    stores.close.assert_called_once_with()
    assert options.stores is None


def test_in_process_chat_closes_unstarted_session_when_stopped_before_bind_session(
    monkeypatch,
    tmp_path: Path,
) -> None:
    stores = SimpleNamespace(close=Mock())
    options = _make_options(stores)
    startup = SimpleNamespace(
        config=SimpleNamespace(),
        llm_manager=SimpleNamespace(get_messages=lambda: []),
        tts_manager=None,
        t2i_manager=None,
        plugin_manager=None,
        messages=[],
        character_names=(),
        stores=stores,
    )
    initialization = SimpleNamespace(phase=lambda _name: nullcontext())
    transport = _DummyTransport()
    run_spy = Mock()

    def build_session_and_stop(opts, trans):
        session = HeadlessChatSession(
            opts,
            startup,
            trans,
            initialization,
            capabilities=SessionCapabilitySet(()),
            stores=stores,
        )
        monkeypatch.setattr(session, "run", run_spy)
        handle = ipc_mod._active_session_handle
        assert handle is not None
        handle.terminate()
        return session

    monkeypatch.setattr(
        ipc_mod, "create_initialization_transport", lambda _endpoints: transport
    )
    monkeypatch.setattr(ipc_mod, "parse_launch_options", lambda *_a, **_kw: options)
    monkeypatch.setattr(ipc_mod, "create_transport", lambda _opts, trans: trans)
    monkeypatch.setattr(ipc_mod, "create_chat_session", build_session_and_stop)

    handle, _ = ipc_mod.spawn_in_process_chat(
        ["in-process-mobile-chat"], cwd=tmp_path, env={}
    )
    assert handle.wait(timeout=5.0) == 0
    run_spy.assert_not_called()
    assert options.stores is None
    stores.close.assert_called_once_with()
