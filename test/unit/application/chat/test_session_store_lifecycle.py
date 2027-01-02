"""Regression tests for pre-session and mid-setup ``AppStores`` ownership cleanup."""

from __future__ import annotations

from contextlib import nullcontext
import importlib
from pathlib import Path
import sys
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from application.chat.capabilities import SessionCapabilitySet
from application.chat.runtime import runtime_builder as rb_mod
from application.chat.runtime import session as session_runtime


class _Transport:
    def __init__(self, *, streaming: bool = False) -> None:
        from application.media.resource_urls import UnconfiguredResourceUrls

        self.streaming = streaming
        self.stream_sink = object() if streaming else None
        self.resource_urls = UnconfiguredResourceUrls()
        self.events: list[dict[str, object]] = []
        self.initialization_events: list[dict[str, object]] = []
        self.closed_initialization = 0
        self.closed = 0

    def emit(self, payload) -> None:
        self.events.append(payload)

    def emit_initialization(self, payload) -> None:
        self.initialization_events.append(payload)

    def bind_command_dispatcher(self, dispatcher) -> None:
        self.dispatcher = dispatcher

    def close_initialization(self) -> None:
        self.closed_initialization += 1

    def close(self) -> None:
        self.closed += 1


class _Initialization:
    service = SimpleNamespace(report=Mock())

    def phase(self, _name):
        return nullcontext()

    def complete(self) -> None:
        return None


def _options(*, stores=None, **overrides):
    args = {
        "bg": "",
        "effect_names": "",
        "headless": True,
        "history": "",
        "init_sprite_path": "",
        "media_selection_mode": "indexed",
        "room_id": "",
        "stream_endpoint": "",
        "template": "default",
        "tts": "none",
        "t2i": "",
        "workflow": "workflow.yaml",
    }
    args.update(overrides)
    return session_runtime.ChatLaunchOptions(
        args=SimpleNamespace(**args),
        config=SimpleNamespace(),
        translate=lambda key, **_kwargs: key,
        translate_bundle=lambda key, _locale, **_kwargs: key,
        create_asr_adapter=Mock(),
        asr_language=lambda _config: "en",
        started_at=0.0,
        stores=stores,
    )


def _startup(config=None, *, stores=None):
    return SimpleNamespace(
        config=config or SimpleNamespace(),
        llm_manager=SimpleNamespace(get_messages=lambda: []),
        tts_manager=None,
        t2i_manager=None,
        plugin_manager=None,
        messages=[],
        character_names=(),
        stores=stores,
    )


def _fake_runtime():
    return session_runtime._RuntimeComponents(
        workflow=SimpleNamespace(start=Mock(), stop=Mock()),
        input_queue=None,
        dialog_queue=None,
        presentation_queue=None,
        ui_worker=None,
        presentation_assets=SimpleNamespace(bgm_paths=[]),
        effect_keyword_map={},
        text_processor=None,
        opencc=None,
    )


@pytest.fixture(autouse=True)
def _reset_active_initialization(monkeypatch):
    monkeypatch.setattr(session_runtime, "_active_initialization", None)


def test_launch_options_take_stores_and_close_are_idempotent() -> None:
    close_stores = SimpleNamespace(close=Mock())
    options = _options(stores=close_stores)

    options.close()
    options.close()

    close_stores.close.assert_called_once_with()
    assert options.stores is None
    assert options.take_stores() is None

    transferred_stores = SimpleNamespace(close=Mock())
    options_taken = _options(stores=transferred_stores)

    assert options_taken.take_stores() is transferred_stores
    assert options_taken.stores is None
    assert options_taken.take_stores() is None

    options_taken.close()
    transferred_stores.close.assert_not_called()


def test_create_chat_session_closes_stores_on_early_and_mode_exit_errors(
    monkeypatch,
) -> None:
    early_stores = SimpleNamespace(close=Mock())
    early_options = _options(stores=early_stores)
    monkeypatch.setattr(
        session_runtime._si,
        "resolve_effective_media_selection_mode",
        Mock(side_effect=RuntimeError("probe failed")),
    )

    with pytest.raises(RuntimeError, match="probe failed"):
        session_runtime.create_chat_session(
            early_options,
            _Transport(),
            capabilities=SessionCapabilitySet(()),
        )

    early_stores.close.assert_called_once_with()
    assert early_options.stores is None

    monkeypatch.undo()
    retired_stores = SimpleNamespace(close=Mock())
    retired_options = _options(
        stores=retired_stores,
        stream_endpoint="",
        headless=False,
    )
    monkeypatch.setattr(
        session_runtime,
        "create_chat_startup_context",
        lambda *_args, config, **_kwargs: _startup(config, stores=retired_stores),
    )

    with pytest.raises(SystemExit, match="retired"):
        session_runtime.create_chat_session(
            retired_options,
            _Transport(),
            capabilities=SessionCapabilitySet(()),
        )

    retired_stores.close.assert_called_once_with()
    assert retired_options.stores is None


def test_run_closes_stores_when_setup_fails_after_build_runtime_before_install(
    monkeypatch,
) -> None:
    streaming_stores = SimpleNamespace(close=Mock())
    streaming_options = _options(
        stores=streaming_stores,
        stream_endpoint="ws://chat",
        headless=False,
    )
    streaming_session = session_runtime.StreamingChatSession(
        streaming_options,
        _startup(stores=streaming_stores),
        _Transport(streaming=True),
        _Initialization(),
        capabilities=SessionCapabilitySet(()),
    )
    monkeypatch.setattr(
        streaming_session,
        "_build_runtime",
        lambda: setattr(streaming_session, "runtime", _fake_runtime())
        or streaming_session.runtime,
    )
    monkeypatch.setattr(
        rb_mod,
        "create_streaming_ui_updates",
        Mock(side_effect=RuntimeError("ui setup boom")),
    )
    shutdown_spy = Mock(side_effect=streaming_session._shutdown)
    monkeypatch.setattr(streaming_session, "_shutdown", shutdown_spy)

    with pytest.raises(RuntimeError, match="ui setup boom"):
        streaming_session.run()

    shutdown_spy.assert_called_once_with()
    assert streaming_session.application_services is None
    streaming_stores.close.assert_called_once_with()

    headless_stores = SimpleNamespace(close=Mock())
    headless_options = _options(stores=headless_stores)
    headless_session = session_runtime.HeadlessChatSession(
        headless_options,
        _startup(stores=headless_stores),
        _Transport(streaming=False),
        _Initialization(),
        capabilities=SessionCapabilitySet(()),
    )
    monkeypatch.setattr(
        "application.chat.presentation.updates.HeadlessUIUpdateManager",
        lambda **_kwargs: "headless-ui",
    )
    monkeypatch.setattr(
        headless_session,
        "_build_runtime",
        lambda: setattr(headless_session, "runtime", _fake_runtime())
        or headless_session.runtime,
    )
    monkeypatch.setattr(headless_session, "_create_turn_service", Mock())
    monkeypatch.setattr(
        rb_mod,
        "build_app_runtime",
        Mock(side_effect=RuntimeError("app runtime boom")),
    )

    with pytest.raises(RuntimeError, match="app runtime boom"):
        headless_session.run()

    assert headless_session.application_services is None
    headless_stores.close.assert_called_once_with()


def test_run_closes_stores_only_once_after_install_app_runtime_takes_ownership(
    monkeypatch,
) -> None:
    owned_stores = SimpleNamespace(close=Mock())
    options = _options(stores=owned_stores)
    startup = _startup(stores=owned_stores)
    session = session_runtime.HeadlessChatSession(
        options,
        startup,
        _Transport(streaming=False),
        _Initialization(),
        capabilities=SessionCapabilitySet(()),
    )
    monkeypatch.setattr(
        "application.chat.presentation.updates.HeadlessUIUpdateManager",
        lambda **_kwargs: "headless-ui",
    )
    monkeypatch.setattr(
        session,
        "_build_runtime",
        lambda: setattr(session, "runtime", _fake_runtime()) or session.runtime,
    )
    monkeypatch.setattr(session, "_create_turn_service", Mock())
    monkeypatch.setattr("application.runtime.context.set_app_runtime", Mock())
    monkeypatch.setattr(
        session,
        "_configure_capabilities_runtime",
        Mock(return_value=None),
    )
    monkeypatch.setattr(
        session,
        "_start_workflow",
        Mock(side_effect=RuntimeError("workflow failed")),
    )

    with pytest.raises(RuntimeError, match="workflow failed"):
        session.run()

    assert session.application_services is not None
    owned_stores.close.assert_called_once_with()


def test_unstarted_session_close_releases_owned_stores(monkeypatch) -> None:
    stores = SimpleNamespace(close=Mock())
    options = _options(stores=stores)
    monkeypatch.setattr(
        session_runtime,
        "create_chat_startup_context",
        lambda *_args, config, **_kwargs: _startup(config, stores=stores),
    )

    session = session_runtime.create_chat_session(
        options,
        _Transport(streaming=False),
        capabilities=SessionCapabilitySet(()),
    )
    assert options.stores is None
    assert session.runtime is None

    session.close()
    session.close()
    stores.close.assert_called_once_with()


def test_main_closes_launch_options_when_create_transport_fails(
    monkeypatch,
) -> None:
    monkeypatch.setattr("sdk.logging.configure_logging", lambda *_a, **_kw: None)
    monkeypatch.setattr(
        "sdk.exception.handler.install_main_exception_hook",
        lambda **_kw: None,
    )
    if "main" in sys.modules:
        main_mod = sys.modules["main"]
    else:
        main_mod = importlib.import_module("main")
        monkeypatch.setitem(sys.modules, "main", main_mod)

    stores = SimpleNamespace(close=Mock())
    options = _options(stores=stores)
    init_transport = object()

    monkeypatch.setattr(
        "application.chat.runtime.session.peek_launch_endpoints",
        lambda: session_runtime.ChatBootstrapEndpoints(),
    )
    monkeypatch.setattr(
        "frontend_bridge_core.transport.chat_session.create_initialization_transport",
        lambda _endpoints: init_transport,
    )
    monkeypatch.setattr(
        "application.chat.runtime.session.parse_launch_options",
        lambda _transport: options,
    )
    monkeypatch.setattr(
        "frontend_bridge_core.transport.chat_session.create_transport",
        Mock(side_effect=RuntimeError("transport connect failed")),
    )

    with pytest.raises(RuntimeError, match="transport connect failed"):
        main_mod.main()

    stores.close.assert_called_once_with()
    assert options.stores is None
