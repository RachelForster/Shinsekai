"""§8.8: a delegated task's report prompt is never mined for memories; the role's own reply is.

A report or question turn is stored as a user message with ``source`` ``agent_report`` or
``agent_question`` (the LLM worker passes ``user_source``). Its text is the Agent's task data,
not something the user said, so memory extraction must skip it, both periodically and before
compaction. The role's reply to it is an ordinary assistant line and is extracted as usual.
"""

from __future__ import annotations

from ai.memory.hooks import MemoryAutoHooks
from ai.memory.queue import MemoryWriteQueue
from application.chat.delegation.report_text import report_turn_text
from sdk.hooks import BeforeCompactContext, MessageAddedContext
from sdk.messages import AGENT_QUESTION_SOURCE, AGENT_REPORT_SOURCE
from test.mocks import MockLLMAdapter
from test.unit.application.chat.agent_delegation_fakes import question_delivery, result_delivery

RESULT = "The user's tax files are in D:/Private/Taxes."
QUESTION = "Should the old invoices be deleted?"
REPLY = "Your photos are sorted by year now!"


def _hooks(tmp_path) -> tuple[MemoryAutoHooks, MockLLMAdapter]:
    adapter = MockLLMAdapter(responses=["[]", "[]"])
    hooks = MemoryAutoHooks(
        llm_adapter=adapter,
        character_names=["Mika"],
        queue=MemoryWriteQueue(path=tmp_path / "queue.json", remember_func=lambda *_a, **_k: {"ok": True}),
        extract_interval_turns=1,
    )
    return hooks, adapter


def _task_turns() -> list[dict]:
    return [
        {"role": "user", "content": report_turn_text(result_delivery("ad_1", summary=RESULT), locale="en"),
         "source": AGENT_REPORT_SOURCE},
        {"role": "assistant", "content": REPLY},
        {"role": "user", "content": report_turn_text(question_delivery("ad_2", question=QUESTION), locale="en"),
         "source": AGENT_QUESTION_SOURCE},
        {"role": "assistant", "content": "One more thing: may I clear out the old invoices?"},
        {"role": "user", "content": "I prefer hiking on weekends."},
        {"role": "assistant", "content": "Then let's plan a trail."},
    ]


def _prompt(adapter: MockLLMAdapter) -> str:
    (call,) = adapter.call_history
    return "\n".join(str(message.get("content") or "") for message in call["messages"])


def test_periodic_extraction_skips_task_report_prompts_but_keeps_the_roles_reply(tmp_path):
    hooks, adapter = _hooks(tmp_path)

    for message in _task_turns():
        hooks.message_added(MessageAddedContext(role=message["role"], message=message, messages=[]))
    hooks.wait_for_idle()

    prompt = _prompt(adapter)  # one extraction: only the user's own line counts as a turn
    assert RESULT not in prompt and QUESTION not in prompt and "taskId" not in prompt
    assert REPLY in prompt and "I prefer hiking on weekends." in prompt


def test_extraction_before_compaction_skips_task_report_prompts_too(tmp_path):
    hooks, adapter = _hooks(tmp_path)
    older = _task_turns()

    hooks.before_compact(BeforeCompactContext(messages=older, older_messages=older, recent_messages=[]))
    hooks.wait_for_idle()

    prompt = _prompt(adapter)
    assert RESULT not in prompt and QUESTION not in prompt and "taskId" not in prompt
    assert REPLY in prompt and "I prefer hiking on weekends." in prompt
