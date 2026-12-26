"""Role-chat delegation tools: offered only with a real requester, context from the host."""

from __future__ import annotations

import json
from datetime import datetime, timezone

import pytest

import ai.llm.template.integrations.tools  # noqa: F401  (imports every built-in tool module)
from ai.tools.agent_tools import (
    AGENT_DELEGATION_TOOL_EFFECTS,
    AGENT_TOOL_NAMES,
    delegation_context,
    register_agent_tools,
)
from ai.tools.tool_manager import BUILTIN_TOOL_MODULE_PREFIX, ToolManager
from core.agent.permissions.tool_effects import decide_tool_call
from core.chat_history.identity import CHAT_TURN_ID
from sdk.agent import (
    AGENT_CONTEXT_RECENT_DIALOGUE,
    AGENT_CONTEXT_USER_UTTERANCE,
    AgentError,
    AgentRequestError,
    AgentTask,
    AgentTaskReceipt,
    NullAgentRequester,
)
from sdk.messages import AGENT_REPORT_SOURCE
from sdk.tool_registry import iter_registered_tools

NOW = datetime(2026, 12, 15, tzinfo=timezone.utc).isoformat()


def _task(status="cancelling"):
    return AgentTask.model_validate({
        "requestId": "rq", "sessionId": "as", "taskId": "at-1", "status": status,
        "origin": {"kind": "user", "callerId": "x"}, "input": {"text": "x"}, "lifetime": "detached",
        "createdAt": NOW, "updatedAt": NOW,
    })


class FakeRequester:
    def __init__(self, error: str | None = None):
        self.requests, self.calls, self.error = [], [], error

    def _maybe_fail(self):
        if self.error:
            raise AgentRequestError(AgentError(code=self.error, message="refused"))

    def request_agent(self, request):
        self.requests.append(request)
        self._maybe_fail()
        return AgentTaskReceipt(task_id=f"at-{len(self.requests)}")

    def get_agent_task(self, task_id):
        return _task()

    def cancel_agent_task(self, task_id):
        self.calls.append(("cancel", task_id))
        self._maybe_fail()
        return _task()

    def list_agent_tasks(self, *, recent=10):
        raise AssertionError("not a role tool")

    def answer_agent_question(self, task_id, question_id, answer):
        self.calls.append(("answer", task_id, question_id, answer))
        self._maybe_fail()
        return _task("running")


HISTORY = [
    {"role": "system", "content": "persona"},
    {"role": "user", "content": "hi", "input_text": "hi", CHAT_TURN_ID: "turn-1"},
    {"role": "assistant", "content": json.dumps({"dialog": [{"character_name": "Mia", "speech": "Hello!"}]})},
    {"role": "user", "content": "[Shinsekai:memory] ...\nplease tidy my notes folder",
     "input_text": "please tidy my notes folder", CHAT_TURN_ID: "turn-2"},
    {"role": "tool", "content": "{}"},
    {"role": "user", "content": "Task report: done", "source": AGENT_REPORT_SOURCE},
]


@pytest.fixture
def tools(monkeypatch):
    monkeypatch.setattr(ToolManager, "_instance", None)
    return ToolManager()


def test_no_tools_without_a_real_requester(tools):
    assert register_agent_tools(tools, FakeRequester())
    assert all(tools.get_tool_effects(name) is not None for name in AGENT_TOOL_NAMES)
    assert not register_agent_tools(tools, NullAgentRequester())
    assert not register_agent_tools(tools, None)
    assert all(tools.get_tool_effects(name) is None for name in AGENT_TOOL_NAMES)
    decorated = {
        name or fn.__name__
        for fn, name, *_ in iter_registered_tools()
        if fn.__module__.startswith(BUILTIN_TOOL_MODULE_PREFIX)
    }
    assert decorated and not set(AGENT_TOOL_NAMES) & decorated


def test_handing_out_a_job_always_asks_while_cancel_and_answer_change_state(tools):
    register_agent_tools(tools, FakeRequester())
    assert set(AGENT_TOOL_NAMES) == set(AGENT_DELEGATION_TOOL_EFFECTS)
    decision = decide_tool_call(tools.get_tool_effects("request_agent", {"task": "x"}))
    assert (decision.verdict, decision.reason) == ("confirm", "cost")
    assert tools.get_tool_risk("request_agent") == "high"
    for name in ("cancel_agent_task", "answer_agent_question"):
        assert tools.get_tool_effects(name).kinds == {"state"}
        assert decide_tool_call(tools.get_tool_effects(name)).verdict == "allow"
    groups = {tools.get_tool_group(name) for name in AGENT_TOOL_NAMES}
    assert groups == {"default"}  # Always offered, no tool search needed.
    schema = next(
        item["function"] for item in tools.get_definitions() if item["function"]["name"] == "request_agent"
    )
    assert schema["parameters"]["required"] == ["task"]
    assert set(schema["parameters"]["properties"]) == {
        "task", "effort", "executor", "requires", "continue_from", "project_dir"
    }


def test_request_returns_at_once_with_host_context(tools):
    requester = FakeRequester()
    register_agent_tools(tools, requester, history=lambda: HISTORY, user_display_name=lambda: "Ann")
    arguments = {"task": "Tidy the notes folder.", "effort": "light"}
    payload = json.loads(tools.execute("request_agent", json.dumps(arguments)))
    assert payload["ok"] and payload["taskId"] == "at-1" and payload["status"] == "queued"
    sent = requester.requests[0]
    assert (sent.task, sent.effort, sent.source_turn_id) == ("Tidy the notes folder.", "light", "turn-2")
    context = {item.source: item.text for item in sent.context}
    assert context[AGENT_CONTEXT_USER_UTTERANCE] == "please tidy my notes folder"
    assert context[AGENT_CONTEXT_RECENT_DIALOGUE].splitlines() == [
        "Ann: hi", "Mia: Hello!", "Ann: please tidy my notes folder",
    ]
    tools.execute("request_agent", json.dumps({"task": "Again."}))
    assert requester.requests[1].request_id != sent.request_id
    assert requester.requests[1].effort == "heavy"


def test_bad_arguments_and_refusals_come_back_as_results():
    requester = FakeRequester()
    from ai.tools.agent_tools import AgentDelegationTools

    tools = AgentDelegationTools(requester)
    assert tools.request_agent("x", effort="huge")["ok"] is False
    assert tools.request_agent("   ")["ok"] is False
    assert requester.requests == []
    refused = AgentDelegationTools(FakeRequester(error="CONFIRMATION_REQUIRED"))
    answer = refused.answer_agent_question("at-1", "q-1", "yes")
    assert answer == {"ok": False, "errorCode": "CONFIRMATION_REQUIRED", "error": "refused"}
    assert tools.cancel_agent_task("at-1") == {"ok": True, "taskId": "at-1", "status": "cancelling"}
    assert tools.answer_agent_question("at-1", "q-1", "the docs") == {
        "ok": True, "taskId": "at-1", "status": "running",
    }
    assert requester.calls[-1] == ("answer", "at-1", "q-1", "the docs")


def test_context_keeps_only_real_dialogue_and_the_latest_lines():
    many = [
        {"role": "user" if index % 2 == 0 else "assistant", "content": f"line {index}"}
        for index in range(10)
    ]
    context, turn_id = delegation_context(many + [HISTORY[-1]], user_display_name="Ann")
    lines = {item.source: item.text for item in context}[AGENT_CONTEXT_RECENT_DIALOGUE].splitlines()
    assert lines == [
        "Ann: line 4", "assistant: line 5", "Ann: line 6",
        "assistant: line 7", "Ann: line 8", "assistant: line 9",
    ]
    assert turn_id is None
    assert {item.source: item.text for item in context}[AGENT_CONTEXT_USER_UTTERANCE] == "line 8"
    assert delegation_context([]) == ((), None)
    long_words = [{"role": "user", "content": "w " * 3000}]
    (utterance, _), _ = delegation_context(long_words)
    assert len(utterance.text) <= 2000 and utterance.text.endswith("...")


def test_the_role_may_name_an_installed_executor(monkeypatch):
    import ai.tools.agent_tools as module

    monkeypatch.setattr(module, "find_external_agent", lambda kind: "x" if kind == "codex" else None)
    description = module._request_agent_description()
    assert "'codex' (Codex)" in description and "claude" not in description
    requester = FakeRequester()
    tools = module.AgentDelegationTools(requester)
    assert tools.request_agent("Fix the build.", executor="Codex")["ok"] is True
    assert tools.request_agent("Fix it.", executor="unavailable")["ok"] is False
    assert tools.request_agent("Look.")["ok"] is True
    assert [request.executor for request in requester.requests] == ["codex", None]


def test_executor_candidates_come_from_host_and_requirements_survive_the_tool():
    import ai.tools.agent_tools as module

    description = module._request_agent_description(("codex", "cursor"))
    assert "'codex' (Codex)" in description and "'cursor' (Cursor Agent)" in description
    requester = FakeRequester()
    tools = module.AgentDelegationTools(requester)
    assert tools.request_agent("Read profile", executor="builtin", requires="app_tools")["ok"]
    assert requester.requests[0].requires == "app_tools"
    assert tools.request_agent("Follow up", continue_from="at-1")["ok"]
    assert requester.requests[-1].continue_from == "at-1"
    assert tools.request_agent("Inspect", project_dir="/work/demo")["ok"]
    assert requester.requests[-1].project_dir == "/work/demo"
    assert not tools.request_agent("Read profile", requires="anything")["ok"]


@pytest.mark.parametrize("locale", ["zh_CN", "en", "ja"])
def test_capability_refusal_explains_the_requirement_in_the_chat_locale(locale):
    from ai.tools.agent_tools import AgentDelegationTools

    class Unsupported(FakeRequester):
        def request_agent(self, request):
            raise AgentRequestError(AgentError(
                code="CAPABILITY_UNSUPPORTED", message="missing app_tools",
                details={"reason": "executor_capability"},
            ))

    tools = AgentDelegationTools(Unsupported(), locale=lambda: locale)
    response = tools.request_agent("Read profile", executor="codex", requires="app_tools")
    assert not response["ok"] and "app_tools" in response["note"]


@pytest.mark.parametrize("locale,folder,followup", [
    ("zh_CN", "项目目录", "接续"),
    ("ja", "フォルダー", "続行"),
    ("en", "project folder", "continued"),
])
def test_project_and_continuation_refusals_are_distinct(locale, folder, followup):
    from ai.tools.agent_tools import AgentDelegationTools

    class Unavailable(FakeRequester):
        def request_agent(self, request):
            details = {"reason": "project_unavailable"} if request.project_dir else {}
            raise AgentRequestError(AgentError(
                code="AUTH_REQUIRED", message="unavailable", details=details,
            ))

    tools = AgentDelegationTools(Unavailable(), locale=lambda: locale)
    response = tools.request_agent("Read", project_dir="/project", continue_from="at-1")
    assert not response["ok"] and folder in response["note"]
    response = tools.request_agent("Continue", continue_from="at-1")
    assert not response["ok"] and followup in response["note"]


def test_continuing_a_task_of_a_removed_executor_does_not_offer_another_one():
    from ai.tools.agent_tools import AgentDelegationTools

    class Removed(FakeRequester):
        def request_agent(self, request):
            raise AgentRequestError(AgentError(
                code="CAPABILITY_UNSUPPORTED", message="No task adapter for executor 'gone'",
                details={"reason": "executor_unknown", "executor": "gone"},
            ))

    note = AgentDelegationTools(Removed(), locale=lambda: "en").request_agent("Go on", continue_from="at-1")["note"]
    assert "was not continued" in note and "choose a known one" not in note


@pytest.mark.parametrize("locale,consent", [("zh_CN", "未经同意"), ("en", "without consent"), ("ja", "同意なく")])
def test_unknown_executor_is_refused_with_the_registered_names(locale, consent):
    from ai.tools.agent_tools import AgentDelegationTools
    from core.agent.external_agents import EXTERNAL_AGENTS

    requester = FakeRequester()
    response = AgentDelegationTools(requester, locale=lambda: locale).request_agent("Fix it.", executor="gemini")
    assert not response["ok"] and response["errorCode"] == "CAPABILITY_UNSUPPORTED"
    assert all(name in response["error"] for name in ("gemini", "builtin", *EXTERNAL_AGENTS))
    assert consent in response["note"] and requester.requests == []
