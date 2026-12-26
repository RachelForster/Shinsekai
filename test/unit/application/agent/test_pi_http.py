"""Desktop composition and public HTTP API against a verified official Pi."""

from __future__ import annotations

import http.client
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace

import pytest

from application.agent.runtime import AgentRuntime
from application.runtime.services import ApplicationServices
from ai.agent.backends.pi import PI_BUILTIN_TOOLS
from application.agent.record_work_plan import WORK_PLAN_TOOL
from application.agent.skills import BUNDLED_SKILL_NAMES, bundled_skill_paths
from core.agent.pi_runtime import PiRuntime, PiRuntimeManager
from frontend_bridge_core.routes.api import FrontendBridgeHandler
from frontend_bridge_core.transport.agent_http_tools import build_bridge_http_tools
from test.unit.application.agent.test_pi_configuration import ModelConfig
from test.unit.application.agent.test_runtime import wait_for
from test.unit.application.agent.test_plugin_tools import loaded_tools  # noqa: F401


def _skill_location(system: str, skill_name: str) -> str:
    # Fixed delimiters avoid backtracking on repeated, unterminated tags.
    for fragment in system.split("<location>")[1:]:
        value, closing, _ = fragment.partition("</location>")
        if closing and skill_name in value:
            return value
    raise AssertionError(f"Pi did not advertise skill {skill_name}")


@pytest.mark.parametrize(
    "system",
    [
        "<location>/skills/other/SKILL.md</location>"
        "<location>/skills/shinsekai-guide/SKILL.md</location>",
        "<location>/skills/shinsekai-guide/SKILL.md</location>"
        + "<location>a" * 100_000,
        "<location>a" * 100_000
        + "<location>/skills/shinsekai-guide/SKILL.md</location>",
    ],
    ids=["multiple-skills", "unterminated-suffix", "unterminated-prefix"],
)
def test_skill_location_handles_repeated_unterminated_tags(system):
    assert _skill_location(system, "shinsekai-guide") == (
        "/skills/shinsekai-guide/SKILL.md"
    )


@pytest.mark.parametrize(
    "system",
    [
        "",
        "<location>/skills/other/SKILL.md</location>",
        "<location>/skills/shinsekai-guide/SKILL.md",
        "/skills/shinsekai-guide/SKILL.md</location>",
        "<location>a" * 100_000,
    ],
    ids=["empty", "other-skill", "missing-close", "missing-open", "unclosed-tags"],
)
def test_skill_location_requires_a_complete_matching_location(system):
    with pytest.raises(AssertionError, match="Pi did not advertise skill"):
        _skill_location(system, "shinsekai-guide")


@pytest.mark.skipif(
    not os.environ.get("SHINSEKAI_TEST_PI_BINARY"),
    reason="Set SHINSEKAI_TEST_PI_BINARY to a verified official Pi binary",
)
@pytest.mark.parametrize(
    "behavior", ["restart", "continuation", "shutdown", "bridge-tools", "native-skills", "plugin-tools"]
)
def test_official_pi_through_application_lifecycle_and_http(
    tmp_path, behavior, request, monkeypatch
):
    if behavior == "plugin-tools":
        _, plugin_calls, _, _ = request.getfixturevalue("loaded_tools")
    uses_bridge = behavior in {"bridge-tools", "native-skills", "plugin-tools"}
    requests = []
    received, release = threading.Event(), threading.Event()

    class ModelHandler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            requests.append(body)
            assert self.headers["Authorization"] == "Bearer fixture-http-key"
            functions = [tool["function"] for tool in body["tools"]]
            assert set(PI_BUILTIN_TOOLS) <= {tool["name"] for tool in functions}
            # AgentRuntime always registers the work plan, including without the bridge.
            expected = {WORK_PLAN_TOOL}
            if uses_bridge:
                expected.update({"shinsekai.bridge.read", "shinsekai.bridge.write"})
            host_names = [
                tool["description"].removeprefix("Host tool ").split(":", 1)[0]
                for tool in functions if tool["description"].startswith("Host tool ")
            ]
            assert sorted(host_names) == sorted(expected)
            assert len(functions) == len(PI_BUILTIN_TOOLS) + len(expected)
            if behavior == "shutdown":
                received.set()
                release.wait(10)
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            deltas = [
                ({"role": "assistant"}, None),
                ({"content": "真实 Pi HTTP 验证完成。"}, None),
                ({}, "stop"),
            ]
            call = None
            if behavior == "plugin-tools":
                read_tool = next(
                    tool["name"]
                    for tool in functions
                    if "Host tool shinsekai.bridge.read:" in tool["description"]
                )
                write_tool = next(
                    tool["name"]
                    for tool in functions
                    if "Host tool shinsekai.bridge.write:" in tool["description"]
                )
                assert not any(
                    tool["name"].startswith("playwright_") for tool in functions
                )
                steps = [
                    (
                        read_tool,
                        {
                            "operation": "plugins.tools",
                            "params": {"plugin_id": "fixture.browser"},
                        },
                    ),
                    (
                        write_tool,
                        {
                            "operation": "plugins.tools.invoke",
                            "params": {
                                "plugin_id": "fixture.browser",
                                "tool_name": "playwright_search_web",
                            },
                            "body": {"arguments": {"query": "character wiki"}},
                        },
                    ),
                    (
                        write_tool,
                        {
                            "operation": "plugins.tools.invoke",
                            "params": {
                                "plugin_id": "fixture.browser",
                                "tool_name": "playwright_get_text",
                            },
                            "body": {"arguments": {}},
                        },
                    ),
                ]
                index = sum(
                    message.get("role") == "tool" for message in body["messages"]
                )
                if index < len(steps):
                    call = steps[index]
            if behavior == "bridge-tools" and not any(
                message.get("role") == "tool" for message in body["messages"]
            ):
                function = next(
                    tool["function"]
                    for tool in body["tools"]
                    if "shinsekai.bridge.read" in tool["function"]["description"]
                )
                call = (function["name"], {"operation": "characters.list"})
            if behavior == "native-skills":
                messages = body["messages"]
                system = "\n".join(
                    str(message["content"])
                    for message in messages
                    if message["role"] == "system"
                )
                location = _skill_location(system, "shinsekai-guide")
                steps = [
                    ("read", {"path": location}),
                    (
                        "write",
                        {"path": "native-tool-check.txt", "content": "before-edit"},
                    ),
                    (
                        "edit",
                        {
                            "path": "native-tool-check.txt",
                            "oldText": "before-edit",
                            "newText": "after-edit",
                        },
                    ),
                    (
                        "powershell" if os.name == "nt" else "bash",
                        {
                            "command": (
                                "Get-Content -LiteralPath 'native-tool-check.txt'"
                                if os.name == "nt"
                                else "cat native-tool-check.txt"
                            )
                        },
                    ),
                    (
                        next(
                            tool["name"]
                            for tool in functions
                            if "Host tool shinsekai.bridge.read:" in tool["description"]
                        ),
                        {"operation": "characters.list"},
                    ),
                ]
                index = sum(message["role"] == "tool" for message in messages)
                if index < len(steps):
                    call = steps[index]
            if call is not None:
                deltas = [
                    ({"role": "assistant"}, None),
                    (
                        {
                            "tool_calls": [
                                {
                                    "index": 0,
                                    "id": f"fixture-call-{len(requests)}",
                                    "type": "function",
                                    "function": {
                                        "name": call[0],
                                        "arguments": json.dumps(call[1]),
                                    },
                                }
                            ]
                        },
                        None,
                    ),
                    ({}, "tool_calls"),
                ]
            for delta, finish in deltas:
                event = {
                    "id": "http-completion",
                    "object": "chat.completion.chunk",
                    "created": 1,
                    "model": "test-model",
                    "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
                }
                self.wfile.write(
                    ("data: " + json.dumps(event, ensure_ascii=False) + "\n\n").encode()
                )
            self.wfile.write(b"data: [DONE]\n\n")
            self.wfile.flush()

    model = ThreadingHTTPServer(("127.0.0.1", 0), ModelHandler)
    model_thread = threading.Thread(target=model.serve_forever, daemon=True)
    model_thread.start()
    config = ModelConfig(
        key="fixture-http-key", url=f"http://127.0.0.1:{model.server_port}/v1"
    )

    preparations = []

    def prepare(self, **kwargs):
        preparations.append(self.root)
        return PiRuntime(Path(os.environ["SHINSEKAI_TEST_PI_BINARY"]))

    monkeypatch.setattr(PiRuntimeManager, "ensure", prepare)

    bridge = ThreadingHTTPServer(("127.0.0.1", 0), FrontendBridgeHandler)
    tools = (
        build_bridge_http_tools(*bridge.server_address, "http-bridge-token")
        if uses_bridge
        else ()
    )
    if uses_bridge:
        config.config = SimpleNamespace(
            api_config=config.config.api_config,
            characters=[
                {"name": "HTTP 人物", "character_setting": "unrequested-setting-marker"}
            ],
        )
    runtime = AgentRuntime(config, tmp_path, tools=tools)
    runtime.start()
    wait_for(lambda: runtime.snapshot()["status"] == "ready")
    bridge.state = SimpleNamespace(
        auth_token="http-bridge-token",
        services=ApplicationServices(agent=runtime),
        config_manager=config,
    )
    bridge_thread = threading.Thread(target=bridge.serve_forever, daemon=True)
    bridge_thread.start()

    def request(method, path, body=None):
        connection = http.client.HTTPConnection(*bridge.server_address, timeout=10)
        connection.request(
            method,
            "/api/agent" + path,
            None if body is None else json.dumps(body),
            {
                "Content-Type": "application/json",
                "X-Shinsekai-Bridge-Token": "http-bridge-token",
            },
        )
        response = connection.getresponse()
        payload = json.loads(response.read())
        connection.close()
        assert response.status < 400, payload
        return payload

    try:
        if behavior == "continuation":
            from test.unit.application.agent.test_task_continuation import check_pi_history

            check_pi_history(runtime, config, tmp_path, requests)
            return
        session = request("POST", "/sessions", {})
        assert session["executorId"] == "builtin" and not preparations
        for index in range(2 if behavior == "restart" else 1):
            receipt = request(
                "POST",
                f'/sessions/{session["sessionId"]}/tasks',
                {"requestId": f"message-{index}", "text": f"public message {index}"},
            )
            task_path = f'/tasks/{receipt["taskId"]}'
            if behavior == "shutdown":
                assert received.wait(15)
                process = runtime._service._supervisor.process
                assert request("POST", "/runtime/stop", {})["status"] == "stopped"
                assert process.poll() is not None
                assert runtime._service._closed
                break
            def completed():
                value = request("GET", task_path)
                if value["status"] == "waiting_input":
                    assert behavior == "native-skills"
                    events = request("GET", task_path + "/events?afterSeq=0&limit=1000")["events"]
                    question = next(
                        event["payload"] for event in reversed(events) if event["type"] == "input.requested"
                    )
                    assert question["kind"] == "confirmation"
                    key, args = question["messageKey"], question["messageParams"]
                    if key == "agent.confirm.execute":
                        assert args["command"] in {
                            "Get-Content -LiteralPath 'native-tool-check.txt'", "cat native-tool-check.txt"
                        }
                    elif key == "agent.confirm.readOutside":
                        assert Path(args["path"]).name == "SKILL.md"
                    else:
                        assert key in {"agent.confirm.createFile", "agent.confirm.overwrite", "agent.confirm.writeOutside"}
                        path = Path(args["path"]).resolve()
                        assert path.is_relative_to(tmp_path.resolve()) and path.name == "native-tool-check.txt"
                    request("POST", task_path + "/input", {"inputRequestId": question["inputRequestId"], "value": True})
                    return None
                return value if value["status"] in {"succeeded", "failed", "interrupted", "cancelled"} else None

            task = wait_for(completed, timeout=45 if behavior == "native-skills" else 25)
            assert task["status"] == "succeeded", task["error"]
            assert task["result"]["summary"] == "真实 Pi HTTP 验证完成。"
            page = request("GET", task_path + "/events?afterSeq=0&limit=1000")
            assert any(event["type"] == "message.delta" for event in page["events"])
            if index == 0:
                runtime.close()
                runtime = AgentRuntime(config, tmp_path, tools=tools)
                runtime.start()
                wait_for(lambda: runtime.snapshot()["status"] == "ready")
                bridge.state.services.agent = runtime
                assert (
                    request("GET", "/sessions")["sessions"][0]["sessionId"]
                    == session["sessionId"]
                )
        if behavior in {"bridge-tools", "native-skills"}:
            assert len(requests) == (6 if behavior == "native-skills" else 2)
            messages = requests[-1]["messages"]
            response = next(
                json.loads(message["content"])
                for message in reversed(messages)
                if message.get("role") == "tool"
            )
            assert response["data"] == ["HTTP 人物"]
            assert "unrequested-setting-marker" not in json.dumps(requests)
            assert any(event["type"] == "tool.completed" for event in page["events"])
        if behavior == "native-skills":
            activities = [
                event["payload"]
                for event in page["events"]
                if event["type"] == "activity.updated"
            ]
            tools = [value for value in activities if value["kind"] == "tool"]
            assert [(value["name"], value["status"]) for value in tools] == [
                (name, status)
                for name in (
                    "read",
                    "write",
                    "edit",
                    "powershell" if os.name == "nt" else "bash",
                )
                for status in ("running", "succeeded")
            ]
            assert tools[0]["target"].endswith("SKILL.md")
            assert sum(event["type"] == "tool.started" for event in page["events"]) == 1
            assert (
                sum(event["type"] == "tool.completed" for event in page["events"]) == 1
            )
            initial = "\n".join(
                message["content"]
                for message in requests[0]["messages"]
                if message["role"] == "system"
            )
            assert "<available_skills>" in initial
            for source in bundled_skill_paths().values():
                assert Path(source).read_text(encoding="utf-8") not in initial
            result = next(
                message["content"]
                for message in requests[1]["messages"]
                if message["role"] == "tool"
            )
            guide = next(
                Path(source).read_text(encoding="utf-8")
                for reference, source in bundled_skill_paths().items()
                if "shinsekai-guide" in reference
            )
            assert guide.strip() in result.replace("\r\n", "\n")
            tool_messages = [
                message
                for message in requests[-1]["messages"]
                if message["role"] == "tool"
            ]
            assert "after-edit" in tool_messages[3]["content"]
            assert (
                tmp_path
                / "pi-sessions"
                / session["sessionId"]
                / "workspace"
                / "native-tool-check.txt"
            ).read_text() == "after-edit"
        if behavior == "plugin-tools":
            assert len(requests) == 4
            responses = [
                json.loads(message["content"])
                for message in requests[-1]["messages"]
                if message.get("role") == "tool"
            ]
            assert [tool["name"] for tool in responses[0]["data"]["tools"]] == [
                "playwright_search_web",
                "playwright_get_text",
            ]
            assert responses[1]["data"]["result"]["query"] == "character wiki"
            assert (
                responses[2]["data"]["result"]["text"] == "Verified character biography"
            )
            assert (
                sum(event["type"] == "tool.completed" for event in page["events"]) == 3
            )
            assert [name for name, _ in plugin_calls] == ["character wiki", "text"]
        if behavior == "restart":
            assert len(requests) == 2
            model_messages = json.dumps(requests[0]["messages"], ensure_ascii=False)
            assert "<available_skills>" in model_messages
            for name in BUNDLED_SKILL_NAMES:
                assert name in model_messages
            assert "下方已提供完整技能正文" not in model_messages
            assert "python -m sdk.cli create my_plugin" not in model_messages
            assert any(
                message.get("role") == "assistant"
                and "真实 Pi HTTP" in str(message.get("content"))
                for message in requests[1]["messages"]
            )
        for path in tmp_path.rglob("*"):
            if path.is_file() and path.suffix in {".json", ".jsonl", ".sqlite"}:
                assert b"fixture-http-key" not in path.read_bytes()
                assert b"http-bridge-token" not in path.read_bytes()
    finally:
        release.set()
        bridge.shutdown()
        bridge.server_close()
        bridge.state.services.close()
        model.shutdown()
        model.server_close()
        bridge_thread.join(3)
        model_thread.join(3)
