"""Local paths in a plugin tool's arguments respect the assistant's authorized folders.

Regression: ``plugins.tools.invoke`` handed a plugin tool whatever paths the
assistant chose; a ``risk="low"`` tool ran without any card, so a file or
folder outside the authorized folders could be read through a plugin.
Paths the plugin declares (``@tool(paths=...)``) and paths recognized
conservatively are now decided like the executor's reads; other arguments
are left alone.
"""

from __future__ import annotations

import os

import pytest

from ai.tools.tool_manager import ToolManager
from application.agent.permissions.check_host_tool_paths import AgentAppFolders
from application.agent.management import AgentProfile, AgentService
from frontend_bridge_core.transport.agent_http_tools import build_bridge_http_tools
from sdk.agent import AgentBackendConfig
from sdk.tool_registry import declare_tool_paths
from test.unit.application.agent.gate_support import Folders, terminal
from test.unit.application.agent.test_bridge_http_tools import bridge  # noqa: F401  (fixture)
from test.unit.application.agent.permissions.test_host_tool_path_scope import (
    READ_OUTSIDE,
    asked,
    questions,
    real,
    reply,
    run,
    sent,
)

PLUGIN = "fixture.notes"


@pytest.fixture
def plugin_tools(monkeypatch):
    def read_note(file_path: str, query: str = ""):
        return {"file": file_path}

    def convert(source: str, target_format: str = "txt"):
        return {"source": source}

    def open_page(url: str):
        return {"url": url}

    def load_folder(folder: str):
        return {"folder": folder}

    def erase_note(file_path: str):
        return {"file": file_path}

    functions = (read_note, convert, open_page, load_folder, erase_note)
    for function in functions:
        function.__module__ = f"{PLUGIN}.llm_tool"
    declare_tool_paths(read_note, "file_path")
    declare_tool_paths(erase_note, "file_path")
    monkeypatch.setattr(ToolManager, "_instance", None)  # Restored after the test.
    registry = ToolManager()
    for function in functions:
        risk = "high" if function is erase_note else "low"
        registry.register_function(function, name=function.__name__, group="notes", risk=risk)
    return registry


@pytest.fixture
def folders(tmp_path):
    value = Folders(tmp_path)
    value.app = tmp_path / "app"
    (value.app / "notes").mkdir(parents=True)
    (value.app / "notes" / "app.txt").write_bytes(b"app")
    (value.authorized / "mine.txt").write_bytes(b"inside")
    (value.private / "secret.txt").write_bytes(b"secret")
    return value


@pytest.fixture
def owner(tmp_path, folders, bridge, plugin_tools):
    server, _, _ = bridge
    tools = build_bridge_http_tools(*server.server_address, "private-bridge-token")
    service = AgentService(
        tmp_path / "agent.sqlite",
        backend=AgentBackendConfig(
            backend_id="mock", backend_version="1", state_ref=str(folders.state)
        ),
        tools=tools,
        profiles=(AgentProfile(tool_names=tuple(t.definition.name for t in tools), tool_gate=True),),
        authorized_roots=lambda: list(folders.roots),
        app_folders=AgentAppFolders(str(folders.app)),
    )
    service.start()
    yield service
    service.close()


def invoke(tool_name, call_id="p1", **arguments) -> dict:
    return {
        "callId": call_id,
        "name": "shinsekai.bridge.write",
        "arguments": {
            "operation": "plugins.tools.invoke",
            "params": {"plugin_id": PLUGIN, "tool_name": tool_name},
            "body": {"arguments": arguments},
        },
    }


def ran(tool_name, **arguments) -> tuple[str, dict]:
    return (f"/api/plugins/{PLUGIN}/tools/{tool_name}/invoke", {"arguments": arguments})


def test_a_declared_path_outside_is_asked_and_a_refusal_runs_nothing(owner, folders, bridge):
    folders.roots.clear()  # No authorized folder: as before, the user is asked.
    secret = folders.private / "secret.txt"
    client, task_id = run(owner, invoke("read_note", file_path=str(secret)))
    request = asked(client, task_id, READ_OUTSIDE)
    assert request["messageParams"]["path"] == real(secret)
    assert request["messageParams"]["operation"] == "plugins.tools.invoke"
    reply(client, task_id, request, False)
    task = terminal(client, task_id)
    assert task.error.code == "TOOL_DENIED"
    assert [effect.state for effect in task.result.effects] == ["not_applied"]
    assert sent(bridge) == []


def test_an_approved_path_runs_on_the_checked_real_path(owner, folders, bridge):
    client, task_id = run(owner, invoke("read_note", file_path="notes/sub/../app.txt"))
    request = asked(client, task_id, READ_OUTSIDE)  # The app folder is not authorized.
    assert request["messageParams"]["path"] == real(folders.app / "notes" / "app.txt")
    reply(client, task_id, request, True)
    task = terminal(client, task_id)
    assert task.status == "succeeded", task.error
    assert sent(bridge) == [ran("read_note", file_path=real(folders.app / "notes" / "app.txt"))]


def test_a_path_inside_the_folders_runs_without_asking(owner, folders, bridge):
    client, task_id = run(owner, invoke("read_note", file_path=str(folders.authorized / "mine.txt")))
    task = terminal(client, task_id)
    assert task.status == "succeeded", task.error
    assert questions(client, task_id) == 0
    assert sent(bridge) == [ran("read_note", file_path=real(folders.authorized / "mine.txt"))]


@pytest.mark.parametrize(
    ("call", "target"),
    [
        pytest.param(
            lambda f: invoke("convert", source=str(f.private / "secret.txt")),
            lambda f: f.private / "secret.txt",
            id="drive-path-whatever-the-name",
            marks=pytest.mark.skipif(os.name != "nt", reason="a drive path is a Windows path"),
        ),
        pytest.param(
            lambda f: invoke("open_page", url=(f.private / "secret.txt").as_uri()),
            lambda f: f.private / "secret.txt",
            id="file-url-checked-as-its-file",
        ),
        pytest.param(
            lambda f: invoke("load_folder", folder="../private"),
            lambda f: f.private,
            id="path-word-naming-an-entry",
        ),
    ],
)
def test_undeclared_arguments_that_name_local_paths_are_asked(
    owner, folders, bridge, call, target
):
    client, task_id = run(owner, call(folders))
    request = asked(client, task_id, READ_OUTSIDE)
    assert request["messageParams"]["path"] == real(target(folders))
    reply(client, task_id, request, False)
    assert terminal(client, task_id).error.code == "TOOL_DENIED"
    assert sent(bridge) == []


def test_an_approved_file_url_is_passed_on_unchanged(owner, folders, bridge):
    url = (folders.private / "secret.txt").as_uri()
    client, task_id = run(owner, invoke("open_page", url=url))
    reply(client, task_id, asked(client, task_id, READ_OUTSIDE), True)
    assert terminal(client, task_id).status == "succeeded"
    assert sent(bridge) == [ran("open_page", url=url)]


def test_other_arguments_are_left_alone(owner, folders, bridge):
    calls = [
        invoke("convert", "p1", source="report", target_format="pdf"),
        invoke("open_page", "p2", url="https://example.com/C:/x"),
        invoke("load_folder", "p3", folder="new-folder"),  # Nothing there to read.
        invoke("read_note", "p4", file_path=str(folders.authorized / "mine.txt"), query="/etc"),
    ]
    client, task_id = run(owner, *calls)
    task = terminal(client, task_id)
    assert task.status == "succeeded", task.error
    assert questions(client, task_id) == 0
    assert sent(bridge) == [
        ran("convert", source="report", target_format="pdf"),
        ran("open_page", url="https://example.com/C:/x"),
        ran("load_folder", folder="new-folder"),
        ran("read_note", file_path=real(folders.authorized / "mine.txt"), query="/etc"),
    ]


@pytest.mark.parametrize("value", ["bad\x01name.txt", "file://elsewhere/share/a.txt"])
def test_a_declared_path_that_cannot_be_checked_is_refused_without_asking(owner, bridge, value):
    client, task_id = run(owner, invoke("read_note", file_path=value))
    task = terminal(client, task_id)
    assert task.error.code == "TOOL_DENIED"
    assert questions(client, task_id) == 0
    assert sent(bridge) == []


def test_a_risky_tool_asks_for_the_path_then_for_itself(owner, folders, bridge):
    client, task_id = run(owner, invoke("erase_note", file_path=str(folders.private / "secret.txt")))
    reply(client, task_id, asked(client, task_id, READ_OUTSIDE), True)
    reply(client, task_id, asked(client, task_id, "agent.confirm.hostWrite"), False)
    assert terminal(client, task_id).error.code == "TOOL_DENIED"
    assert sent(bridge) == []
