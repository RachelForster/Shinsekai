"""Role chat: a tool that changes something, or whose effects are unknown, runs only after a yes.

Regression for the mid-term review item A02: an MCP tool declaring side effects
ran without the confirmation callback ever being asked.
"""

from __future__ import annotations

import json
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from ai.tools.tool_executor import ToolExecutor
from ai.tools.tool_manager import ToolManager
from application.runtime.check_tool_permission import check_chat_tool_permission
from application.runtime.context import ToolConfirmationController, _ApplicationLLMHostRuntime
from sdk.adapters.llm_response import ChatResponse
from sdk.tool_registry import iter_registered_tools
from test.unit.managers.test_llm_manager_contracts import manager_for
from test.unit.managers.test_llm_manager_regression import ScriptedAdapter

DESTRUCTIVE = {"readOnlyHint": False, "destructiveHint": True, "openWorldHint": False}
READ_ONLY = {"readOnlyHint": True}


class CountingServer:
    """Stands in for an MCP server: counts how often a tool really ran."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, dict]] = []

    def __call__(self, name: str, arguments: dict) -> dict:
        self.calls.append((name, arguments))
        return {"result": "done"}


@pytest.fixture
def tools(monkeypatch):
    """A private ToolManager instead of the process-wide singleton."""
    monkeypatch.setattr(ToolManager, "_instance", None)
    return ToolManager()


def register_mcp(tools: ToolManager, annotations: dict | None) -> CountingServer:
    server = CountingServer()
    item = {"name": "act", "description": "Acts.", "inputSchema": {"type": "object", "properties": {}}}
    if annotations is not None:
        item["annotations"] = annotations
    tools.register_mcp_tools([item], invoke=server, name_prefix="fake_")
    return server


def chat_host(confirm) -> SimpleNamespace:
    return SimpleNamespace(
        notify_tool_call=Mock(),
        post_context_token_estimate=Mock(),
        confirm_risky_tool=confirm,
        check_tool_permission=lambda name, args: check_chat_tool_permission(name, args, authorized_dirs=()),
    )


def run_turn(tools: ToolManager, host, name: str) -> dict | list:
    call = {"id": "c1", "type": "function", "function": {"name": name, "arguments": "{}"}}
    adapter = ScriptedAdapter(ChatResponse(tool_calls=[call]), ChatResponse(content="done"))
    manager = manager_for(adapter, tools=tools, executor=ToolExecutor(tools), host=host)
    assert manager.chat("hello", stream=False, include_local_time=False) == "done"
    return json.loads(next(m for m in manager.messages if m.get("role") == "tool")["content"])


@pytest.mark.parametrize("annotations", [DESTRUCTIVE, None], ids=["side-effect", "no-annotations"])
def test_refused_mcp_call_never_reaches_the_server(tools, annotations):
    server = register_mcp(tools, annotations)
    confirm = Mock(return_value=False)
    result = run_turn(tools, chat_host(confirm), "fake_act")
    assert server.calls == []
    confirm.assert_called_once_with("fake_act", "high", "{}")
    assert result["error"] == "permission_denied"


@pytest.mark.parametrize("annotations", [DESTRUCTIVE, None], ids=["side-effect", "no-annotations"])
def test_executor_alone_asks_before_running_an_mcp_tool(tools, annotations):
    """Without a host permission port the executor's own confirmation still applies."""
    server = register_mcp(tools, annotations)
    refuse = Mock(return_value=False)
    result = json.loads(ToolExecutor(tools).execute("fake_act", "{}", risk_confirm=refuse))
    assert server.calls == []
    refuse.assert_called_once()
    assert result["cancelled"] is True


class _Unanswered(ToolConfirmationController):
    """The card stays on screen until the wait times out."""

    def create(self, tool_name):
        prompt = super().create(tool_name)
        prompt.event = SimpleNamespace(wait=lambda timeout=None: False, set=lambda: None)
        return prompt


def test_unanswered_confirmation_times_out_without_running(tools, monkeypatch):
    server = register_mcp(tools, DESTRUCTIVE)
    ui = Mock()
    runtime = SimpleNamespace(
        ui_update_manager=ui,
        tool_confirmations=_Unanswered(),
        config=SimpleNamespace(config=SimpleNamespace(system_config=SimpleNamespace(agent_authorized_dirs=[]))),
    )
    monkeypatch.setattr("application.runtime.context.try_get_app_runtime", lambda: runtime)
    result = run_turn(tools, _ApplicationLLMHostRuntime(), "fake_act")
    assert server.calls == []
    ui.post_tool_confirmation.assert_called_once()
    ui.post_notification.assert_called_once()  # "timed out" notice
    assert result["error"] == "permission_denied"


def test_approved_mcp_call_runs_once_and_is_asked_once(tools):
    server = register_mcp(tools, None)
    confirm = Mock(return_value=True)
    result = run_turn(tools, chat_host(confirm), "fake_act")
    assert server.calls == [("fake_act", {})]
    confirm.assert_called_once()
    assert result == {"result": "done"}


def test_read_only_mcp_tool_runs_without_asking(tools):
    server = register_mcp(tools, READ_ONLY)
    confirm = Mock(return_value=False)
    run_turn(tools, chat_host(confirm), "fake_act")
    assert server.calls == [("fake_act", {})]
    confirm.assert_not_called()


@pytest.mark.parametrize("name", ["search_tools", "list_tool_groups"])
def test_builtin_read_only_tools_run_without_asking(tools, name):
    import ai.tools.tool_search  # noqa: F401  (declares the built-in search tools)

    for fn, tool_name, description, group, risk in iter_registered_tools():
        if tool_name == name:
            tools.register_function(fn, name=tool_name, description=description, group=group, risk=risk)
    confirm = Mock(return_value=False)
    result = run_turn(tools, chat_host(confirm), name)
    confirm.assert_not_called()
    assert isinstance(result, list)


def test_mcp_listing_keeps_the_servers_behaviour_hints(tools):
    from mcp import types

    from ai.tools.mcp_tool_setup import _mcp_tool_to_dict

    listed = types.Tool(
        name="look",
        inputSchema={"type": "object"},
        annotations=types.ToolAnnotations(readOnlyHint=True),
    )
    plain = SimpleNamespace(name="wipe", description="", inputSchema=None, annotations={"destructiveHint": True})
    tools.register_mcp_tools([_mcp_tool_to_dict(listed), _mcp_tool_to_dict(plain)], invoke=CountingServer())
    assert tools.get_tool_effects("look").kinds == {"read"}
    assert tools.get_tool_effects("wipe").kinds == {"write", "send"}
    assert (tools.get_tool_risk("look"), tools.get_tool_risk("wipe")) == ("low", "high")
