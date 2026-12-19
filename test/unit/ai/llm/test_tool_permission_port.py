"""The LLM tool loop asks the host permission port before running a tool."""

from __future__ import annotations

import json
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from ai.tools.tool_manager import ToolManager
from sdk.adapters.llm_response import ChatResponse
from sdk.host.llm_runtime import NullLLMHostRuntime
from test.unit.managers.test_llm_manager_contracts import Catalog, manager_for
from test.unit.managers.test_llm_manager_regression import ScriptedAdapter


class HiddenCatalog(Catalog):
    def get_tool_group(self, name):
        return "file_manage" if name == "file_write" else "file"

    def is_hidden_group(self, group):
        return group == "file_manage"


def call(name, args):
    return ChatResponse(
        tool_calls=[{"id": "c1", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}]
    )


def run(verdict, *, confirmed=True, name="file_read", catalog=None):
    host = SimpleNamespace(
        notify_tool_call=Mock(),
        confirm_risky_tool=Mock(return_value=confirmed),
        post_context_token_estimate=Mock(),
        check_tool_permission=verdict if callable(verdict) else Mock(return_value=verdict),
    )
    manager = manager_for(
        ScriptedAdapter(call(name, {"path": "C:/x"}), ChatResponse(content="done")),
        host=host,
        tools=catalog or Catalog(),
    )
    assert manager.chat("hello", stream=False, include_local_time=False) == "done"
    tool_result = next(m for m in manager.messages if m.get("role") == "tool")
    return manager.tool_executor.calls, host, json.loads(tool_result["content"])


def test_allowed_calls_run_without_asking():
    calls, host, _ = run("allow")
    assert calls == [("file_read", '{"path": "C:/x"}')]
    host.check_tool_permission.assert_called_once_with("file_read", '{"path": "C:/x"}')
    host.confirm_risky_tool.assert_not_called()


@pytest.mark.parametrize("confirmed", [True, False])
def test_confirm_verdict_uses_the_existing_confirmation_dialog(confirmed):
    calls, host, result = run("confirm", confirmed=confirmed)
    host.confirm_risky_tool.assert_called_once_with("file_read", "high", '{"path": "C:/x"}')
    assert bool(calls) is confirmed
    if not confirmed:
        assert result == {"status": "cancelled", "error": "permission_denied", "tool": "file_read"}


@pytest.mark.parametrize("verdict", ["deny", "maybe", None])
def test_deny_or_unknown_verdicts_never_run_or_ask(verdict):
    calls, host, result = run(verdict)
    assert calls == [] and result["error"] == "permission_denied"
    host.confirm_risky_tool.assert_not_called()


def test_a_failing_permission_port_refuses_the_call():
    def broken(name, args):
        raise RuntimeError("policy unavailable")

    calls, _, result = run(broken)
    assert calls == [] and result["error"] == "permission_denied"


def test_hosts_without_the_port_keep_running_tools():
    manager = manager_for(ScriptedAdapter(call("probe", {}), ChatResponse(content="done")))
    manager.chat("hello", stream=False, include_local_time=False)
    assert manager.tool_executor.calls == [("probe", "{}")]
    assert NullLLMHostRuntime().check_tool_permission("file_read", "{}") == "allow"


def test_hidden_group_tools_cannot_be_called_from_role_chat():
    calls, host, result = run("allow", name="file_write", catalog=HiddenCatalog())
    assert calls == [] and result["error"] == "tool_not_available"
    host.check_tool_permission.assert_not_called()


@pytest.fixture
def fresh_tool_manager(monkeypatch):
    """A private ToolManager instead of the process-wide singleton."""
    monkeypatch.setattr(ToolManager, "_instance", None)
    return ToolManager()


def test_file_tools_that_change_files_are_hidden_from_role_chat(fresh_tool_manager):
    import ai.tools.file_tools  # noqa: F401  (registers the built-in file tools)
    from ai.tools.file_tools import FILE_MANAGE_TOOL_NAMES
    from sdk.tool_registry import iter_registered_tools

    manager = fresh_tool_manager
    for fn, name, description, group, risk in iter_registered_tools():
        if (name or fn.__name__).startswith("file_"):
            manager.register_function(fn, name=name, description=description, group=group, risk=risk or "low")
    visible = {item["function"]["name"] for item in manager.get_definitions()}
    searchable = {item["name"] for item in manager.search_tools("file")}
    assert FILE_MANAGE_TOOL_NAMES.isdisjoint(visible | searchable)
    assert {"file_read", "file_list_dir", "file_search", "file_search_content", "file_info"} <= visible
    assert "file_manage" not in manager.get_groups()
    assert {manager.get_tool_group(name) for name in FILE_MANAGE_TOOL_NAMES} == {"file_manage"}
