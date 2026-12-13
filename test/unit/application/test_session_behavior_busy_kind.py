"""SessionBehavior busy indicators carry a structured kind for the stage status rail."""

from __future__ import annotations

from queue import Queue
from types import SimpleNamespace
from typing import Any

from application.session_behavior import HostSessionRuntimePort, SessionBehaviorCapability
from core.chat_history.behavior_state_store import BehaviorStateStore
from core.chat_history.storage import open_session_store
from core.messaging.chat_turn_service import ChatTurnService
from sdk.session_behavior import BaseSessionBehavior


def test_set_busy_forwards_known_kinds_and_defaults_unknown_ones_to_reply(tmp_path) -> None:
    events: list[dict[str, Any]] = []
    session_store = open_session_store(str(tmp_path / "busy_kind.json"))
    try:
        cap = SessionBehaviorCapability(emit_event=events.append)
        port = HostSessionRuntimePort(
            plugin_id="com.example.werewolf",
            config=SimpleNamespace(config=SimpleNamespace(characters=[])),
            capability=cap,
            runtime_components=SimpleNamespace(dialog_queue=Queue()),
            app_runtime=SimpleNamespace(chat_turn_service=ChatTurnService()),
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

        port.set_busy("Casting vote", kind="tool")
        port.set_busy("Odd", kind="unknown")

        assert [(event["text"], event["kind"]) for event in events] == [("Casting vote", "tool"), ("Odd", "reply")]
    finally:
        session_store.close()
