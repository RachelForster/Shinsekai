"""Focused regression tests for HostSessionRuntimePort, CastingMap, and identity isolation."""

from __future__ import annotations

from queue import Queue
import re
from types import SimpleNamespace
from typing import Any

from pydantic import BaseModel
import pytest

from application.session_behavior import (
    CastBinding,
    CastingMap,
    HostSessionRuntimePort,
    SessionBehaviorCapability,
)
from application.session_behavior.plugin_attachment import try_attach_plugin_behavior
from core.chat_history.behavior_state_store import BehaviorStateStore
from core.chat_history.sqlite_session_store import SqliteSessionStore
from core.chat_history.storage import chat_history_session_dir, open_session_store
from core.messaging.chat_turn_service import ChatTurnService
from sdk.exception.types import AppError
from sdk.frontend_ui import _bind_frontend_ui_dispatcher
from sdk.manager import PluginManager
from sdk.messages import LLMDialogMessage
from sdk.register import PluginCapabilityRegistry
from sdk.session_behavior import (
    BaseSessionBehavior,
    SessionBehaviorContribution,
    SessionBehaviorInitContext,
    SessionPresentationProfile,
)


def test_casting_map_two_pass_and_unified_resolve_display_name() -> None:
    casting = CastingMap(
        (
            CastBinding(character_name="Alice", display_name="Seer", aliases=("Seer", "Oracle")),
            CastBinding(character_name="Alice", display_name="Witch", aliases=("Witch",)),
        )
    )
    b1 = casting.resolve("Oracle")
    b2 = casting.resolve("Witch")
    assert b1 is not None and b2 is not None and b1 is not b2
    assert casting.resolve_display_name("Oracle", b1) == "Seer"
    assert casting.resolve_display_name("Oracle") == "Seer"
    assert casting.resolve_display_name(" Stranger ") == "Stranger"
    assert casting.bound_speaker_names() == ("Seer", "Oracle", "Witch")


def test_runtime_port_complete_llm_decodes_pydantic_non_stream_response(
    monkeypatch,
) -> None:
    class _FakeChoiceMessage(BaseModel):
        content: str

    class _FakeChoice(BaseModel):
        message: _FakeChoiceMessage

    class _FakeChatCompletion(BaseModel):
        # Pydantic BaseModel defines __iter__ (yielding field tuples), NOT Iterator.__next__.
        choices: list[_FakeChoice]

    class _Adapter:
        def get_supported_chat_params(self) -> set[str]:
            return {"temperature", "max_tokens"}

        def chat(self, messages, stream: bool = False, **_kw):
            assert stream is False
            return _FakeChatCompletion(
                choices=[_FakeChoice(message=_FakeChoiceMessage(content="decoded answer"))]
            )

        def decode_response(self, response: Any):
            return SimpleNamespace(content=response.choices[0].message.content)

        def iter_response_stream(self, *_a, **_kw):
            raise AssertionError("Non-stream response must not enter iter_response_stream")

    monkeypatch.setattr(
        "application.session_behavior.runtime_port.LLMAdapterFactory.create_adapter",
        lambda **_kw: _Adapter(),
    )
    cfg = SimpleNamespace(
        config=SimpleNamespace(api_config=SimpleNamespace(temperature=0.5), characters=[]),
        get_llm_api_config=lambda: ("OpenAI", "gpt-test", "https://api.example/v1", "sk-key"),
        merged_llm_factory_kwargs=lambda _provider, base: dict(base),
    )
    port = HostSessionRuntimePort(plugin_id="com.example.game", config=cfg)

    assert port.complete_llm([{"role": "user", "content": "hi"}]) == "decoded answer"


def test_runtime_port_deliver_dialogs_emits_64_hex_ids() -> None:
    queue: Queue[Any] = Queue()
    port = HostSessionRuntimePort(
        plugin_id="com.example.game",
        config=SimpleNamespace(),
        runtime_components=SimpleNamespace(dialog_queue=queue),
    )
    delivered = port.deliver_dialogs(
        [
            {"character_name": "Alice", "speech": "Line one", "sprite": "0"},
            {"character_name": "Alice", "speech": "Line one", "sprite": "0"},
        ]
    )
    assert delivered == 2
    d1 = queue.get_nowait()
    d2 = queue.get_nowait()
    assert re.fullmatch(r"[0-9a-f]{64}", d1.dialog_id)
    assert re.fullmatch(r"[0-9a-f]{64}", d2.dialog_id)
    assert d1.dialog_id != d2.dialog_id


def test_runtime_port_present_and_dismiss_plugin_page() -> None:
    dispatched: list[dict[str, Any]] = []
    port = HostSessionRuntimePort(plugin_id="com.example.game", config=SimpleNamespace())
    _bind_frontend_ui_dispatcher(dispatched.append)
    try:
        board_uuid = port.present_plugin_page("board", title="Board")
        notes_uuid = port.present_plugin_page("notes", title="Notes")
        assert board_uuid and notes_uuid and board_uuid != notes_uuid
        assert dispatched[-2]["pageId"] == "board"
        assert dispatched[-2]["presentationId"] == board_uuid

        # Dismiss by page_id resolves stored UUID rather than forwarding "board".
        port.dismiss_plugin_page("board")
        assert dispatched[-1] == {
            "type": "plugin.page.dismiss",
            "pluginId": "com.example.game",
            "presentationId": board_uuid,
        }

        # Re-dismissing the same page_id is a clean no-op.
        count_before = len(dispatched)
        port.dismiss_plugin_page("board")
        assert len(dispatched) == count_before

        # Dismissing with None pops the latest remaining page (notes).
        port.dismiss_plugin_page(None)
        assert dispatched[-1]["presentationId"] == notes_uuid

        # Explicit presentation_id dismissal also works when presented again.
        second_board = port.present_plugin_page("board")
        port.dismiss_plugin_page(second_board)
        assert dispatched[-1]["presentationId"] == second_board

        layer_uuid = port.present_plugin_page(
            "board",
            title="Backdrop Canvas",
            mode="layer",
            slot="backdrop",
            order=25,
            replaces=("background",),
            pointer_mode="auto",
            region="safe",
            chrome="none",
        )
        assert layer_uuid
        assert dispatched[-1] == {
            "type": "plugin.page.present",
            "mode": "layer",
            "pageId": "board",
            "payload": {"title": "Backdrop Canvas"},
            "pluginId": "com.example.game",
            "presentationId": layer_uuid,
            "slot": "backdrop",
            "order": 25,
            "replaces": ["background"],
            "pointerMode": "auto",
            "region": {"kind": "safe"},
            "chrome": "none",
        }
    finally:
        _bind_frontend_ui_dispatcher(None)


def test_capability_and_plugin_attachment_reject_identity_mismatch(tmp_path) -> None:
    history_arg = str(tmp_path / "shared_hist.json")
    session_dir = chat_history_session_dir(history_arg)
    session_store = open_session_store(history_arg)
    try:
        behavior_store = BehaviorStateStore(session_store, session_dir)  # type: ignore[arg-type]
        behavior_store.initialize_state(
            branch_id="main",
            behavior_id="alpha",
            state={"owner": "alpha"},
        )

        class _BetaBehavior(BaseSessionBehavior):
            behavior_id = "beta"

        cap = SessionBehaviorCapability()
        with pytest.raises(AppError) as cap_err:
            cap.attach_behavior(
                _BetaBehavior(),
                state_store=BehaviorStateStore(SqliteSessionStore(session_dir / "history.db"), session_dir),
                initial_state={"owner": "beta"},
            )
        assert cap_err.value.error_code == "behavior.identity_mismatch"
        assert cap_err.value.http_status == 409
        assert cap.behavior is None

        reg = PluginCapabilityRegistry()
        reg.set_settings_ui_plugin_context("com.example.beta", "1.0.0")
        reg.register_session_behavior(
            SessionBehaviorContribution(behavior_id="beta", factory=lambda _ctx: _BetaBehavior())
        )
        mgr = PluginManager()
        mgr._capabilities = reg
        mgr._instantiated = True
        mgr._initialized = True

        args = SimpleNamespace(history=history_arg, behavior_id="beta", behavior_config="{}")
        startup = SimpleNamespace(plugin_manager=mgr, character_names=("Alice",))
        with pytest.raises(AppError) as attach_err:
            try_attach_plugin_behavior(
                cap,
                args=args,
                config=SimpleNamespace(config=SimpleNamespace(characters=[])),
                startup=startup,
                runtime_components=None,
                app_runtime=None,
            )
        assert attach_err.value.error_code == "behavior.identity_mismatch"
        assert cap.behavior is None
        assert cap.runtime_port is None
        assert behavior_store.get_latest_state("main").behavior_id == "alpha"  # type: ignore[union-attr]
    finally:
        session_store.close()


def test_capability_includes_plugin_id_when_runtime_port_provides_it(tmp_path) -> None:
    session_store = open_session_store(str(tmp_path / "hist.json"))
    events: list[dict[str, Any]] = []
    cap = SessionBehaviorCapability(emit_event=events.append)
    cap.set_runtime_port(SimpleNamespace(plugin_id="com.example.werewolf"))
    try:

        class _GameBehavior(BaseSessionBehavior):
            behavior_id = "werewolf"

        cap.attach_behavior(
            _GameBehavior(),
            state_store=BehaviorStateStore(session_store, tmp_path),  # type: ignore[arg-type]
            initial_state={"phase": "night"},
        )
        payload = cap.snapshot_payload()
        assert payload is not None
        assert payload["pluginId"] == "com.example.werewolf"
        assert events[-1]["type"] == "behavior.state.replace"
        assert events[-1]["behavior"]["pluginId"] == "com.example.werewolf"
    finally:
        session_store.close()


def test_runtime_port_presentation_profile_and_parse_xml_and_turn_lifecycle() -> None:
    cfg = SimpleNamespace(
        config=SimpleNamespace(
            api_config=SimpleNamespace(tts_provider="gpt-sovits"),
            system_config=SimpleNamespace(ui_language="zh_CN", voice_language="en"),
            characters=[
                SimpleNamespace(
                    name="Alice",
                    display_name="Alice",
                    character_brief="Detective",
                    emotion_tags="立绘 1：平静\n立绘 2：指认\n",
                    sprites=[{"path": "a1.png"}, {"path": "a2.png"}],
                    sprite_groups=[],
                    refer_audio_path="ref.wav",
                )
            ],
        )
    )
    queue: Queue[Any] = Queue()
    completed_turns: list[Any] = []
    fake_turn = SimpleNamespace(id=77)
    turn_service = SimpleNamespace(
        _active=False,
        is_active=lambda: turn_service._active,
        begin_turn=lambda: (setattr(turn_service, "_active", True) or fake_turn),
        mark_generation_complete=lambda turn: completed_turns.append(turn.id),
        mark_idle=lambda _turn: None,
    )
    app_rt = SimpleNamespace(
        llm_manager=SimpleNamespace(output_format="xml_v1", media_selection_mode="indexed"),
        tts_manager=object(),
        chat_turn_service=turn_service,
    )
    port = HostSessionRuntimePort(
        plugin_id="com.example.game",
        config=cfg,
        runtime_components=SimpleNamespace(dialog_queue=queue),
        app_runtime=app_rt,
    )

    chars = port.list_characters()
    assert len(chars) == 1
    assert chars[0].sprite_tags == ("平静", "指认")
    assert chars[0].tags == ("平静", "指认")

    profile = port.get_presentation_profile(speaker_names=("Alice",), locale="zh_CN")
    assert isinstance(profile, SessionPresentationProfile)
    assert profile.output_format == "xml_v1"
    assert profile.response_format_type == "text"
    assert profile.media_selection_mode == "indexed"
    assert profile.use_llm_translation is True
    assert "<say" in profile.schema_hint
    assert "<tr>" in profile.schema_hint
    assert any("必填" in rule for rule in profile.requirements)

    app_rt.llm_manager.output_format = "json_v1"
    json_profile = port.get_presentation_profile(speaker_names=("Alice",), locale="zh_CN")
    assert json_profile.response_format_type == "json_object"
    app_rt.llm_manager.output_format = "xml_v1"

    parsed = port.parse_dialog_output(
        '<say char="Alice" sprite="02" motion="nod">指认凶手<tr>Accuse the culprit</tr></say>'
    )
    assert len(parsed) == 1
    msg = parsed[0]
    assert isinstance(msg, LLMDialogMessage)
    assert msg.name == "Alice"
    assert msg.asset_id == "02"
    assert msg.motion == "nod"
    assert msg.translate == "Accuse the culprit"

    delivered = port.deliver_dialogs(parsed)
    assert delivered == 1
    queued_msg = queue.get_nowait()
    assert queued_msg.turn_id == 77
    assert completed_turns == [77]


def test_runtime_port_preserves_response_format_and_clears_options_on_ready(
    monkeypatch,
    tmp_path,
) -> None:
    from application.session_behavior.runtime_binding import notify_behavior_session_ready

    seen_rf: list[Any] = []

    class _DeepSeekLikeAdapter:
        def get_supported_chat_params(self) -> set[str]:
            return {"temperature", "max_tokens"}

        def chat(self, messages, stream: bool = False, response_format=None, **_kw):
            del messages, stream
            seen_rf.append(response_format if response_format is not None else {"type": "json_object"})
            return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content="<say>ok</say>"))])

    class _StrictAdapter:
        def get_supported_chat_params(self) -> set[str]:
            return {"temperature"}

        def chat(self, messages, stream: bool = False, temperature: float = 0.5):
            del messages, stream, temperature
            seen_rf.append("strict_no_rf")
            return SimpleNamespace(text="strict ok")

    cfg = SimpleNamespace(
        config=SimpleNamespace(api_config=SimpleNamespace(temperature=0.5), characters=[]),
        get_llm_api_config=lambda: ("Deepseek", "deepseek-chat", "https://api.example/v1", "sk-key"),
        merged_llm_factory_kwargs=lambda _provider, base: dict(base),
    )
    port = HostSessionRuntimePort(plugin_id="com.example.game", config=cfg)

    monkeypatch.setattr(
        "application.session_behavior.runtime_port.LLMAdapterFactory.create_adapter",
        lambda **_kw: _DeepSeekLikeAdapter(),
    )
    assert (
        port.complete_llm(
            [{"role": "user", "content": "hi"}],
            extra_params={"response_format": {"type": "text"}},
        )
        == "<say>ok</say>"
    )
    assert seen_rf[-1] == {"type": "text"}

    monkeypatch.setattr(
        "application.session_behavior.runtime_port.LLMAdapterFactory.create_adapter",
        lambda **_kw: _StrictAdapter(),
    )
    assert (
        port.complete_llm(
            [{"role": "user", "content": "hi"}],
            extra_params={"response_format": {"type": "text"}},
        )
        == "strict ok"
    )
    assert seen_rf[-1] == "strict_no_rf"

    events: list[dict[str, Any]] = []
    ready_calls: list[int] = []

    class _ReadyBehavior(BaseSessionBehavior):
        behavior_id = "demo"

        def on_session_ready(self, *, state, state_version: int, branch_id: str, runtime):
            del state, branch_id, runtime
            ready_calls.append(state_version)
            return None

    session_store = open_session_store(str(tmp_path / "ready_hist.json"))
    try:
        cap = SessionBehaviorCapability(emit_event=events.append)
        cap.set_runtime_port(SimpleNamespace(plugin_id="com.example.game"))
        cap.attach_behavior(
            _ReadyBehavior(),
            state_store=BehaviorStateStore(session_store, tmp_path),  # type: ignore[arg-type]
            initial_state={"phase": "lobby"},
        )
        events.clear()
        notify_behavior_session_ready(cap)
        assert ready_calls == [1]
        assert events[0] == {"type": "options.clear"}
    finally:
        session_store.close()


def test_runtime_port_dialog_stream_status_and_set_busy(tmp_path) -> None:
    events: list[dict[str, Any]] = []
    queue: Queue[Any] = Queue()
    turn_service = ChatTurnService()
    session_store = open_session_store(str(tmp_path / "stream_busy.json"))
    try:
        cap = SessionBehaviorCapability(emit_event=events.append)
        port = HostSessionRuntimePort(
            plugin_id="com.example.werewolf",
            config=SimpleNamespace(config=SimpleNamespace(characters=[])),
            capability=cap,
            runtime_components=SimpleNamespace(dialog_queue=queue),
            app_runtime=SimpleNamespace(chat_turn_service=turn_service),
        )

        class _StubBehavior(BaseSessionBehavior):
            behavior_id = "werewolf"

        cap.set_runtime_port(port)
        cap.attach_behavior(
            _StubBehavior(),
            state_store=BehaviorStateStore(session_store, tmp_path),  # type: ignore[arg-type]
            initial_state={"phase": "free_discussion"},
        )
        events.clear()

        port.set_busy("Seat 2 is thinking...")
        port.set_busy("Casting vote", kind="tool")
        port.set_busy("Odd", kind="unknown")
        port.set_busy(None)
        assert events == [
            {"type": "busy.show", "text": "Seat 2 is thinking...", "durationSeconds": 0.0, "kind": "reply"},
            {"type": "busy.show", "text": "Casting vote", "durationSeconds": 0.0, "kind": "tool"},
            {"type": "busy.show", "text": "Odd", "durationSeconds": 0.0, "kind": "reply"},
            {"type": "busy.hide"},
        ]

        no_cap_port = HostSessionRuntimePort(
            plugin_id="com.example.werewolf",
            config=SimpleNamespace(config=SimpleNamespace(characters=[])),
        )
        no_cap_port.set_busy("Ignored")
        no_cap_port.set_busy(None)

        events.clear()
        with port.open_dialog_stream() as empty_stream:
            turn1 = turn_service.current_turn()
            assert empty_stream.delivered_count == 0
            assert turn_service.is_active() is True
        assert turn1.generation_complete.is_set() is True
        assert turn_service.is_active() is False
        assert events == [
            {"type": "status.change", "status": "streaming"},
            {"type": "status.change", "status": "idle"},
        ]

        events.clear()
        with port.open_dialog_stream() as populated_stream:
            turn2 = turn_service.current_turn()
            populated_stream.deliver({"name": "NARR", "text": "Dawn breaks."})
            assert populated_stream.delivered_count == 1
        assert turn2.generation_complete.is_set() is True
        assert turn_service.is_active() is True
        assert events == [{"type": "status.change", "status": "streaming"}]
        assert queue.get_nowait().turn_id == turn2.id
        assert turn_service.mark_idle(turn2) is True

        events.clear()
        with port.open_dialog_stream() as stale_empty_stream:
            old_turn = turn_service.current_turn()
            newer_turn = turn_service.begin_turn()
            assert stale_empty_stream.delivered_count == 0
        assert old_turn.generation_complete.is_set() is True
        assert turn_service.current_turn().id == newer_turn.id
        assert turn_service.is_active() is True
        assert events == [{"type": "status.change", "status": "streaming"}]
    finally:
        session_store.close()
