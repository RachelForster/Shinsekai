"""Long-term memory learns a reply only as heard, once its turn settled."""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from ai.memory.hooks import MemoryAutoHooks
from ai.memory.queue import MemoryWriteQueue
from application.chat.capabilities.memory import MemorySessionCapability
from core.chat_history.playback_marks import PLAYBACK_PENDING
from sdk.hooks import MessageAddedContext
from test.mocks import MockLLMAdapter

pytestmark = pytest.mark.unit


def _reply(*speeches: str) -> str:
    return json.dumps({"dialog": [{"character_name": "Mika", "sprite": "0", "speech": s} for s in speeches]})


def _hooks(tmp_path, *, extract_interval_turns: int = 99) -> MemoryAutoHooks:
    return MemoryAutoHooks(
        llm_adapter=MockLLMAdapter(),
        character_names=["Mika"],
        queue=MemoryWriteQueue(path=tmp_path / "queue.json", remember_func=lambda *_args: {"ok": True}),
        search_func=lambda *_a, **_k: {"memories": []},
        extract_interval_turns=extract_interval_turns,
    )


def _added(hooks, role, content, seq, **extra) -> None:
    hooks.message_added(MessageAddedContext(
        role=role, message={"role": role, "content": content, **extra}, messages=[], session_id="s", turn_seq=seq,
    ))


def _buffered(hooks) -> list[tuple[str, int | None, str]]:
    return [(item["role"], item["turn_seq"], item["content"]) for item in hooks._buffer]


def test_a_pending_reply_is_held_back_and_learned_as_heard_in_history_order(tmp_path):
    hooks = _hooks(tmp_path)
    _added(hooks, "user", "hello", 1)
    _added(hooks, "assistant", _reply("Heard.", "UNHEARD"), 2, **{PLAYBACK_PENDING: True})
    _added(hooks, "user", "next", 3)
    assert [seq for _role, seq, _text in _buffered(hooks)] == [1, 3]

    assert hooks.playback_settled(2, {"role": "assistant", "content": _reply("Heard.")}) is True

    assert [seq for _role, seq, _text in _buffered(hooks)] == [1, 2, 3]
    assert "Heard." in _buffered(hooks)[1][2] and "UNHEARD" not in json.dumps(hooks._buffer)


def test_nothing_heard_is_not_learned(tmp_path):
    hooks = _hooks(tmp_path)
    assert hooks.playback_settled(2, {"role": "assistant", "content": ""}) is False
    assert hooks.playback_settled(2, {"role": "assistant", "content": "x", PLAYBACK_PENDING: True}) is False
    assert hooks._buffer == []


def test_the_memory_capability_feeds_final_settlements_only(tmp_path):
    learned: list[tuple] = []
    capability = MemorySessionCapability()
    capability._hooks = SimpleNamespace(playback_settled=lambda seq, message: learned.append((seq, message)))
    listeners: list = []
    playback = SimpleNamespace(subscribe=lambda fn: listeners.append(fn) or (lambda: listeners.remove(fn)))
    capability.configure_session_runtime(SimpleNamespace(transport=None, app_runtime=SimpleNamespace(playback=playback), mode="test"))

    [listen] = listeners
    listen(SimpleNamespace(provisional=True, said_content="a", reply_turn_seq=1))
    listen(SimpleNamespace(provisional=False, said_content="", reply_turn_seq=2))
    listen(SimpleNamespace(provisional=False, said_content=None, reply_turn_seq=3))
    listen(SimpleNamespace(provisional=False, said_content="heard", reply_turn_seq=4))
    capability.on_shutdown()

    assert learned == [(4, {"role": "assistant", "content": "heard"})]
    assert listeners == []


def _extractions(hooks) -> list[str]:
    seen: list[str] = []
    hooks._extract_drafts = lambda messages, **_kw: seen.append(json.dumps(messages)) or []
    return seen


def test_a_reply_compaction_folded_is_extracted_at_once_and_only_as_heard(tmp_path):
    hooks = _hooks(tmp_path)
    seen = _extractions(hooks)
    hooks._last_extracted_seq = 5  # compaction already extracted past the reply, without reading it

    assert hooks.playback_settled(4, {"role": "assistant", "content": _reply("Heard.")}, folded=True) is True
    hooks.wait_for_idle()

    [extracted] = seen
    assert "Heard." in extracted and "speech" not in extracted  # the said text, not the stored payload
    assert hooks._buffer == [] and hooks._last_extracted_seq == 5


def test_a_reply_an_extraction_passed_while_pending_is_extracted_alone_as_heard(tmp_path):
    hooks = _hooks(tmp_path, extract_interval_turns=1)
    seen = _extractions(hooks)
    _added(hooks, "user", "hello", 9)
    _added(hooks, "assistant", _reply("Heard.", "UNHEARD"), 10, **{PLAYBACK_PENDING: True})
    _added(hooks, "user", "next", 11)
    _added(hooks, "assistant", _reply("Later."), 12)  # its periodic extraction runs up to 12
    hooks.wait_for_idle()
    assert hooks._last_extracted_seq == 12 and len(seen) == 1 and "Heard." not in seen[0]

    assert hooks.playback_settled(10, {"role": "assistant", "content": _reply("Heard.")}) is True
    hooks.wait_for_idle()

    assert len(seen) == 2 and "Heard." in seen[1] and "UNHEARD" not in seen[1]
    assert hooks._last_extracted_seq == 12


def test_a_folded_reply_from_before_the_memory_scope_or_unheard_is_not_extracted(tmp_path):
    hooks = _hooks(tmp_path)
    seen = _extractions(hooks)
    hooks._memory_mode_start_seq = 6
    assert hooks.playback_settled(4, {"role": "assistant", "content": _reply("Heard.")}, folded=True) is False
    assert hooks.playback_settled(9, {"role": "assistant", "content": ""}, folded=True) is False
    hooks.wait_for_idle()
    assert seen == []


def test_the_memory_capability_passes_a_folded_reply_on_as_folded():
    learned: list[tuple] = []
    capability = MemorySessionCapability()
    capability._hooks = SimpleNamespace(playback_settled=lambda seq, message, **kw: learned.append((seq, kw)))
    capability._learn_settled_reply(SimpleNamespace(said_content="a", reply_turn_seq=1, reply_folded=True))
    capability._learn_settled_reply(SimpleNamespace(said_content="b", reply_turn_seq=2))
    assert learned == [(1, {"folded": True}), (2, {})]
