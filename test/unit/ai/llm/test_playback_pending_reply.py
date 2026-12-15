"""H01: the next request and compaction read a reply only as far as playback confirmed it."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from ai.llm.llm_manager import LLMManager
from core.chat_history.identity import CHAT_TURN_ID
from core.chat_history.in_memory import InMemorySessionStore
from core.chat_history.models import render_messages_to_ui_history
from core.chat_history.playback_marks import PLAYBACK_PENDING, PLAYBACK_SPOKEN
from core.chat_history.sqlite_session_store import close_all_session_stores
from core.chat_history.storage import open_session_store
from core.chat_history.turn_rewrite import rewrite_turn_message
from test.mocks import MockLLMAdapter

pytestmark = pytest.mark.unit


def _dialog(*speeches: str) -> str:
    return json.dumps(
        {"dialog": [{"character_name": "Alice", "sprite": "0", "speech": s} for s in speeches]},
        ensure_ascii=False,
    )


WRITTEN = _dialog("Heard line.", "Unheard line.")
HEARD = _dialog("Heard line.")


@pytest.fixture
def active(tmp_path: Path):
    path = tmp_path / "session" / "active.json"
    path.parent.mkdir()
    yield path
    close_all_session_stores()


def _turn(manager: LLMManager, text: str, turn_id: str):
    return manager.chat(
        text, stream=False, include_local_time=False, dialog_output_required=True,
        history_turn_id=turn_id, assistant_metadata={CHAT_TURN_ID: turn_id, PLAYBACK_PENDING: True},
    )


def _assistant_texts(call: dict) -> list[str]:
    return [str(m.get("content")) for m in call["messages"] if m.get("role") == "assistant"]


def test_a_pending_reply_is_left_out_of_the_next_request_until_settled(active):
    adapter = MockLLMAdapter(responses=[WRITTEN, _dialog("Second."), _dialog("Third.")])
    manager = LLMManager(adapter=adapter, user_template="S", history_file=str(active))

    _turn(manager, "hello", "t1")
    stored = [m for m in manager.get_messages() if m.get("role") == "assistant"][-1]
    assert stored[PLAYBACK_PENDING] is True and stored["content"] == WRITTEN
    assert "assistant_metadata" not in adapter.call_history[0]["kwargs"]

    _turn(manager, "are you there", "t2")
    assert _assistant_texts(adapter.call_history[1]) == []
    second_user = [m for m in adapter.call_history[1]["messages"] if m.get("role") == "user"]
    assert len(second_user) == 1 and "hello" in second_user[0]["content"]

    settled = manager.settle_pending_reply("t1", lambda content, fmt: HEARD)
    assert settled is not None and settled.said_content == HEARD
    _turn(manager, "and now", "t3")
    assert _assistant_texts(adapter.call_history[2])[0] == HEARD
    assert all(PLAYBACK_SPOKEN not in m for m in adapter.call_history[2]["messages"])


def test_settlement_rewrites_the_stored_row_but_not_what_the_transcript_shows(active):
    manager = LLMManager(adapter=MockLLMAdapter(responses=[WRITTEN]), user_template="S", history_file=str(active))
    _turn(manager, "hello", "t1")
    store = open_session_store(active)
    before = store.list_turns()[-1]

    manager.settle_pending_reply("t1", lambda content, fmt: HEARD)

    after = store.list_turns()[-1]
    assert after.seq == before.seq and after.raw_message["content"] == WRITTEN
    assert after.raw_message[PLAYBACK_SPOKEN] == HEARD and PLAYBACK_PENDING not in after.raw_message
    assert render_messages_to_ui_history([after.raw_message]) == render_messages_to_ui_history([before.raw_message])
    assert manager.settle_pending_reply("t1", lambda content, fmt: "") is None  # settled once


def test_a_reply_said_in_full_loses_its_marks_and_a_provisional_one_keeps_pending():
    manager = LLMManager(adapter=MockLLMAdapter(responses=[WRITTEN]), user_template="S")
    _turn(manager, "hello", "t1")

    provisional = manager.settle_pending_reply("t1", lambda content, fmt: HEARD, final=False)
    assert provisional.message[PLAYBACK_PENDING] is True and provisional.message[PLAYBACK_SPOKEN] == HEARD
    final = manager.settle_pending_reply("t1", lambda content, fmt: content)

    assert PLAYBACK_PENDING not in final.message and PLAYBACK_SPOKEN not in final.message
    assert manager.settle_pending_reply("", lambda content, fmt: content) is None


def test_compaction_summarizes_only_what_was_heard():
    adapter = MockLLMAdapter(responses=["summary"])
    manager = LLMManager(
        adapter=adapter, user_template="S", max_tokens=400, compact_threshold=0.45,
        compact_target_ratio=0.35, history_recent_messages=2, tools_enabled=False,
    )
    filler = "context " * 40
    manager.add_message("user", f"first {filler}")
    manager.add_message(
        "assistant", _dialog("SECRET-UNSAID"), **{CHAT_TURN_ID: "t1", PLAYBACK_PENDING: True},
    )
    manager.add_message("assistant", _dialog("cut"), **{PLAYBACK_SPOKEN: _dialog("HEARD-PART")})
    for index in range(6):
        manager.add_message("user", f"more {index} {filler}")

    prompts = json.dumps([call["messages"] for call in adapter.call_history], ensure_ascii=False)
    assert adapter.call_history, "compaction should have run"
    assert "SECRET-UNSAID" not in prompts and "HEARD-PART" in prompts
    # Settlement arriving after compaction folded the pending reply away settles its folded copy:
    # what was heard is reported (for memory), but nothing comes back into the model's history.
    settled = manager.settle_pending_reply("t1", lambda content, fmt: _dialog("LATE-HEARD"))
    assert settled is not None and settled.folded and settled.said_content == _dialog("LATE-HEARD")
    request = json.dumps(manager._before_chat_context(
        stream=False, tools_defs=None, generation_kwargs={},
    ).messages, ensure_ascii=False)
    assert "SECRET-UNSAID" not in request and "LATE-HEARD" not in request
    assert manager.settle_pending_reply("t1", lambda content, fmt: content) is None  # settled once


def test_rewrite_turn_message_touches_one_row_of_one_branch(tmp_path):
    memory = InMemorySessionStore()
    row = memory.append_raw_message({"role": "assistant", "content": "a"})
    assert rewrite_turn_message(memory, seq=row.seq, branch_id="main", message={"role": "assistant", "content": "b"})
    assert memory.list_turns()[-1].raw_message["content"] == "b"
    assert not rewrite_turn_message(memory, seq=row.seq, branch_id="other", message={"content": "c"})
    assert not rewrite_turn_message(object(), seq=1, branch_id="main", message={})
    store = open_session_store(tmp_path / "s")
    stored = store.append_raw_message({"role": "user", "content": "x"})
    assert not rewrite_turn_message(store, seq=stored.seq + 5, branch_id="main", message={"content": "y"})
    close_all_session_stores()
