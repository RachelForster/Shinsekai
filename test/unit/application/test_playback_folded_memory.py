"""Compaction folds a reply while it is still playing: memory learns what was heard, never the rest."""

from __future__ import annotations

import json
import threading
from types import SimpleNamespace

import pytest

import ai.llm.formats  # noqa: F401 - registers the built-in dialog formats
from ai.llm.compact_manager import CompactManager
from ai.llm.llm_manager import LLMManager
from ai.memory.hooks import MemoryAutoHooks
from ai.memory.queue import MemoryWriteQueue
from application.chat.capabilities.memory import MemorySessionCapability
from application.runtime.audio_playback_controller import VoicePlaybackController
from core.chat_history.identity import CHAT_TURN_ID, DialogIdentities
from core.chat_history.playback_marks import PLAYBACK_PENDING
from core.messaging.formats.registry import parse_dialog_content
from sdk.hooks import PluginHookDispatcher
from test.mocks import MockLLMAdapter
from test.unit.application.test_playback_settlement import _Backend, _present, _segment
from test.unit.application.test_turn_schedule_workers import (  # noqa: F401 - autouse isolation
    Clock,
    _isolate_app_runtime,
    _presentation_worker,
    _runtime,
)

pytestmark = pytest.mark.unit

FILLER = "context " * 40
REPLY = json.dumps({"dialog": [
    {"character_name": "Alice", "sprite": "0", "speech": "HEARD-LINE."},
    {"character_name": "Alice", "sprite": "0", "speech": "UNHEARD-LINE."},
]})


def test_a_reply_folded_while_playing_reaches_memory_only_as_heard(tmp_path):
    dispatcher = PluginHookDispatcher()
    summaries = MockLLMAdapter(responses=["summary"])
    manager = LLMManager(
        adapter=MockLLMAdapter(responses=[REPLY]), user_template="S", tools_enabled=False,
        hook_dispatcher=dispatcher, history_recent_messages=2, max_tokens=400,
        compactor=CompactManager(
            summaries, 400, 0.45, compact_target_ratio=0.35, recent_message_limit=2, hook_dispatcher=dispatcher,
        ),
    )
    hooks = MemoryAutoHooks(
        llm_adapter=MockLLMAdapter(), character_names=["Alice"],
        queue=MemoryWriteQueue(path=tmp_path / "queue.json", remember_func=lambda *_args: {"ok": True}),
        search_func=lambda *_a, **_k: {"memories": []}, extract_interval_turns=99,
    )
    extracted: list[str] = []
    hooks._extract_drafts = lambda messages, **_kw: extracted.append(json.dumps(messages)) or []
    hooks.register(dispatcher)

    runtime = _runtime(Clock(0.0))
    runtime.playback.bind(runtime.chat_turn_service, manager)
    backend = _Backend(runtime)
    controller = VoicePlaybackController(
        backend, interrupt_event=threading.Event(), observers=(runtime.playback,)
    )
    runtime.ui_playback.playback_controller = controller
    worker = _presentation_worker(runtime, [])
    worker.ui_out_dispatcher = SimpleNamespace(
        dispatch=lambda out: controller.play_and_wait(character_name=out.name, audio_path=out.audio_path),
    )
    memory = MemorySessionCapability()
    memory._hooks = hooks
    memory.configure_session_runtime(SimpleNamespace(transport=None, app_runtime=runtime, mode="test"))

    turn = runtime.chat_turn_service.begin_turn()
    runtime.playback.open_turn(turn.id, "h1")
    runtime.playback.note_clip("a.wav", "HEARD-LINE.")
    runtime.playback.note_clip("b.wav", "UNHEARD-LINE.")
    manager.chat(
        f"first {FILLER}", stream=False, include_local_time=False, dialog_output_required=True,
        history_turn_id="h1", assistant_metadata={CHAT_TURN_ID: "h1", PLAYBACK_PENDING: True},
    )
    first, second = (
        DialogIdentities("h1").next(item.model_dump(by_alias=True)) for item in parse_dialog_content(REPLY)
    )
    _present(runtime, worker, _segment(turn, first, 0, "a.wav"))  # the first line is heard

    for index in range(6):  # the conversation goes on while the reply is still playing
        manager.add_message("user", f"more {index} {FILLER}")
    assert summaries.call_history, "compaction should have run"
    assert not any(m.get(CHAT_TURN_ID) == "h1" and m.get("role") == "assistant" for m in manager.get_messages())
    assert extracted and not any("HEARD-LINE" in text for text in extracted)  # before_compact read none of it

    backend.states["b.wav"] = "stop"  # the user cuts in during the second line
    _present(runtime, worker, _segment(turn, second, 0, "b.wav"))
    runtime.playback.generation_done(turn.id)
    hooks.wait_for_idle()

    assert runtime.playback.settlement(turn.id).reply_folded
    assert "HEARD-LINE" in extracted[-1]
    everything = json.dumps([extracted, summaries.call_history], ensure_ascii=False)
    assert "UNHEARD-LINE" not in everything
