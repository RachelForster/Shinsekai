"""An assistant plugin tool call asks by that tool's own declaration, as role chat does.

``plugins.tools.invoke`` runs one plugin tool. Role chat judges that tool by its
SDK ``risk``: ``low`` runs, anything else asks. The assistant used to ask about
every invocation, so a browser plugin asked at each step.
"""

from __future__ import annotations

import pytest

from ai.tools.tool_manager import ToolManager
from application.runtime.check_tool_permission import check_chat_tool_permission
from test.unit.application.agent.test_bridge_http_tools import bridge  # noqa: F401  (fixture)
from test.unit.application.agent.permissions.test_host_tool_confirmation import (
    confirmation,
    plan,
    reply,
    service_for,
)
from test.unit.application.agent.test_management import client_session, submit, terminal

PLUGIN = "fixture.browser"


@pytest.fixture
def plugin_tools(monkeypatch):
    def browser_search(query: str):
        return {"query": query}

    def browser_checkout(item: str):
        return {"item": item}

    browser_search.__module__ = browser_checkout.__module__ = "fixture.browser.llm_tool"
    monkeypatch.setattr(ToolManager, "_instance", None)  # Restored after the test.
    registry = ToolManager()
    registry.register_function(browser_search, name="browser_search", group="browser")
    registry.register_function(
        browser_checkout, name="browser_checkout", group="browser", risk="high"
    )
    return registry


def invoke(tool_name: str, **arguments) -> tuple[str, dict]:
    return (
        "shinsekai.bridge.write",
        {
            "operation": "plugins.tools.invoke",
            "params": {"plugin_id": PLUGIN, "tool_name": tool_name},
            "body": {"arguments": arguments},
        },
    )


def test_low_risk_plugin_tool_runs_without_asking(tmp_path, bridge, plugin_tools):
    _, requests, _ = bridge
    with service_for(tmp_path, bridge) as owner:
        client, session = client_session(owner)
        receipt = submit(client, session, plan=plan(invoke("browser_search", query="wiki")))
        task = terminal(client, receipt.task_id)
        events = client.read_events(task.task_id, limit=1000).events
    assert task.status == "succeeded", task.error
    assert not any(event.type == "input.requested" for event in events)
    assert [request[:2] for request in requests] == [
        ("POST", f"/api/plugins/{PLUGIN}/tools/browser_search/invoke")
    ]


@pytest.mark.parametrize(
    ("call", "key"),
    [
        (invoke("browser_checkout", item="book"), "agent.confirm.hostWrite"),
        (invoke("not_a_loaded_tool"), "agent.confirm.hostUnknown"),
        (invoke(""), "agent.confirm.hostUnknown"),
        (
            (
                "shinsekai.bridge.write",
                {
                    "operation": "plugins.action",
                    "params": {"plugin_id": PLUGIN, "page_id": "main", "action_id": "go"},
                    "body": {"values": {}},
                },
            ),
            "agent.confirm.hostUnknown",
        ),
    ],
    ids=["high-risk", "not-found", "unnamed", "plugin-action"],
)
def test_other_plugin_calls_ask_first(tmp_path, bridge, plugin_tools, call, key):
    _, requests, _ = bridge
    with service_for(tmp_path, bridge) as owner:
        client, session = client_session(owner)
        receipt = submit(client, session, plan=plan(call))
        request = confirmation(client, receipt.task_id)
        assert request["messageKey"] == key
        reply(client, receipt.task_id, request, False)
        task = terminal(client, receipt.task_id)
    assert requests == []
    assert task.error.code == "TOOL_DENIED"


def test_role_chat_and_the_assistant_judge_a_plugin_tool_alike(plugin_tools):
    def chat(name: str) -> str:
        return check_chat_tool_permission(name, "{}", authorized_dirs=(), tools=plugin_tools)

    assert chat("browser_search") == "allow"
    assert chat("browser_checkout") == "confirm"
