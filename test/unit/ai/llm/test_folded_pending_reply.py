"""A pending reply that compaction folded away still settles on what was heard (never the rest)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from ai.llm.llm_manager import LLMManager
from core.chat_history.identity import CHAT_TURN_ID
from core.chat_history.playback_marks import PLAYBACK_PENDING, PLAYBACK_SPOKEN
from core.chat_history.sqlite_session_store import close_all_session_stores
from core.chat_history.storage import open_session_store
from test.mocks import MockLLMAdapter

pytestmark = pytest.mark.unit

FILLER = "context " * 40


def _dialog(*speeches: str) -> str:
    return json.dumps({"dialog": [{"character_name": "Alice", "sprite": "0", "speech": s} for s in speeches]})


WRITTEN = _dialog("HEARD-LINE", "UNHEARD-LINE")
HEARD = _dialog("HEARD-LINE")


@pytest.fixture
def active(tmp_path: Path):
    path = tmp_path / "session" / "active.json"
    path.parent.mkdir()
    yield path
    close_all_session_stores()


def _manager(history_file: str = "") -> tuple[LLMManager, MockLLMAdapter]:
    adapter = MockLLMAdapter(responses=["summary"] * 4)
    manager = LLMManager(
        adapter=adapter, user_template="S", max_tokens=400, compact_threshold=0.45, compact_target_ratio=0.35,
        history_recent_messages=2, tools_enabled=False, history_file=history_file,
    )
    return manager, adapter


def _fold(manager: LLMManager, **reply_marks) -> None:
    """Store a pending reply, then keep talking until compaction folds it away."""
    manager.add_message("user", f"first {FILLER}")
    manager.add_message("assistant", WRITTEN, **{CHAT_TURN_ID: "t1", PLAYBACK_PENDING: True, **reply_marks})
    for index in range(6):
        manager.add_message("user", f"more {index} {FILLER}")
    assert not any(m.get(CHAT_TURN_ID) == "t1" for m in manager.get_messages()), "the reply should be folded"


def _prompts(adapter: MockLLMAdapter) -> str:
    return json.dumps([call["messages"] for call in adapter.call_history], ensure_ascii=False)


def test_a_folded_reply_marks_its_stored_row_as_heard(active):
    manager, adapter = _manager(str(active))
    _fold(manager)
    assert "HEARD-LINE" not in _prompts(adapter)  # compaction read nothing of the pending reply

    settled = manager.settle_pending_reply("t1", lambda content, fmt: HEARD)

    assert settled is not None and settled.folded and settled.said_content == HEARD
    [row] = [t for t in open_session_store(active).list_turns() if t.raw_message.get(CHAT_TURN_ID) == "t1"]
    assert row.seq == settled.turn_seq and row.raw_message["content"] == WRITTEN
    assert row.raw_message[PLAYBACK_SPOKEN] == HEARD and PLAYBACK_PENDING not in row.raw_message
    assert "UNHEARD-LINE" not in json.dumps(manager.get_messages(), ensure_ascii=False)


def test_a_folded_reply_whose_row_is_gone_is_not_settled(active):
    manager, _adapter = _manager(str(active))
    _fold(manager)
    store = open_session_store(active)
    [row] = [t for t in store.list_turns() if t.raw_message.get(CHAT_TURN_ID) == "t1"]
    store.truncate_after(row.seq - 1)  # reverted in the store

    assert manager.settle_pending_reply("t1", lambda content, fmt: HEARD) is None


def test_replacing_the_history_forgets_folded_replies():
    manager, _adapter = _manager()
    _fold(manager)
    manager.set_messages([{"role": "system", "content": "S"}])  # load, revert or reroll

    assert manager.settle_pending_reply("t1", lambda content, fmt: HEARD) is None


def test_a_provisional_settlement_leaves_the_folded_copy_for_the_final_one():
    manager, _adapter = _manager()
    _fold(manager)

    assert manager.settle_pending_reply("t1", lambda content, fmt: HEARD, final=False) is None
    assert manager.settle_pending_reply("t1", lambda content, fmt: HEARD).folded


def test_a_reply_compaction_already_read_as_heard_is_not_folded_news():
    manager, adapter = _manager()
    _fold(manager, **{PLAYBACK_SPOKEN: HEARD})  # snapshotted before compaction folded it
    assert "HEARD-LINE" in _prompts(adapter) and "UNHEARD-LINE" not in _prompts(adapter)

    settled = manager.settle_pending_reply("t1", lambda content, fmt: HEARD)
    assert settled is not None and settled.said_content == HEARD and not settled.folded


def test_a_folded_reply_nobody_heard_is_not_folded_news():
    manager, _adapter = _manager()
    _fold(manager)

    settled = manager.settle_pending_reply("t1", lambda content, fmt: "")
    assert settled is not None and settled.said_content == "" and not settled.folded
