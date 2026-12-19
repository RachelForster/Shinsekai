"""Pi adapter: profile tool set, per-model key and the built-in tool gate."""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

import pytest

import ai.agent.backends.pi as adapter
from ai.agent.backends.pi_command import build_pi_command
from ai.agent.backends.pi_rpc import PiRpcProcess
from sdk.agent import (
    AgentBackendConfig,
    AgentHostToolResult,
    AgentInputAnswer,
    AgentNativeToolVerdict,
    AgentRequestError,
    AgentSessionConfig,
    AgentTaskExecution,
    AgentTaskRequest,
)

# Stands in for Pi plus the host extension: ``tool_call`` -> check, then settle.
FAKE_PI = r"""
import json, os, socket, sys, threading
def emit(record):
    sys.stdout.buffer.write(json.dumps(record).encode() + b"\n"); sys.stdout.buffer.flush()
def callback(request):
    request['token'] = os.environ['SHINSEKAI_PI_HOST_TOKEN']
    with socket.create_connection(('127.0.0.1', int(os.environ['SHINSEKAI_PI_HOST_PORT']))) as stream:
        stream.sendall(json.dumps(request).encode() + b'\n')
        return json.loads(stream.makefile('rb').readline())
active = sys.argv[sys.argv.index('--tools') + 1].split(',')
gate = os.environ.get('SHINSEKAI_PI_TOOL_GATE') == '1'
callback({'kind': 'ready', 'names': [], 'activeTools': active, 'gate': gate})
def run():
    verdict = callback({'kind': 'check', 'check': {'callId': 'c1', 'toolName': 'read',
                        'arguments': {'path': 'notes.txt'}, 'processId': os.getpid()}})
    blocked = callback({'kind': 'check', 'check': {'callId': 'c2', 'toolName': 'bash',
                        'arguments': {'command': 'dir'}}})
    callback({'kind': 'settle', 'settlement': {'callId': 'c1', 'toolName': 'read'}})
    keys = sorted(name for name in os.environ if name.startswith('SHINSEKAI_PI_API_KEY'))
    text = json.dumps({'verdict': verdict, 'blocked': blocked, 'tools': active,
                       'key': os.environ.get('SHINSEKAI_PI_API_KEY'), 'keys': keys})
    emit({'type': 'message_update', 'assistantMessageEvent': {'type': 'text_delta', 'delta': text}})
    emit({'type': 'message_end', 'message': {'role': 'assistant', 'stopReason': 'stop',
          'content': [{'type': 'text', 'text': text}]}})
    emit({'type': 'agent_settled'})
for line in sys.stdin.buffer:
    request = json.loads(line)
    kind = request['type']
    data = {'model': {'id': 'quick-model', 'provider': 'shinsekai'}} if kind == 'get_state' else None
    if kind == 'prompt': data = {'disposition': 'started'}
    emit({'type': 'response', 'id': request['id'], 'command': kind, 'success': True, 'data': data})
    if kind == 'prompt': threading.Thread(target=run, daemon=True).start()
"""


class GateHost:
    def __init__(self):
        self.checks, self.settled = [], []

    async def invoke_tool(self, call):
        return AgentHostToolResult(call_id=call.call_id, ok=True)

    async def request_input(self, request):
        return AgentInputAnswer(input_request_id=request.input_request_id, value=False)

    async def check_native_tool(self, check):
        self.checks.append(check)
        return AgentNativeToolVerdict(
            call_id=check.call_id,
            allow=True,
            arguments={**check.arguments, "path": "C:/checked/notes.txt"},
        )

    async def settle_native_tool(self, settlement):
        self.settled.append(settlement)


def _backend(monkeypatch, tmp_path):
    script = tmp_path / "fake_pi.py"
    script.write_text(FAKE_PI, encoding="utf-8")
    monkeypatch.setenv("SHINSEKAI_PI_API_KEY", "main-key")
    monkeypatch.setenv("SHINSEKAI_PI_API_KEY_1", "quick-key")
    monkeypatch.setattr(
        adapter,
        "PiRpcProcess",
        lambda command, **kwargs: PiRpcProcess(
            [sys.executable, str(script), *command[1:]], **kwargs
        ),
    )
    policy = tmp_path / "policy.md"
    policy.write_text("base policy", encoding="utf-8")
    addendum = tmp_path / "quick.md"
    addendum.write_text("quick rules", encoding="utf-8")
    model = {"id": "quick-model", "api": "openai-completions", "baseUrl": "http://localhost/v1"}
    backend = adapter.PiAgentBackend()
    backend.executable = Path(sys.executable)
    backend.config = AgentBackendConfig(
        backend_id="pi",
        backend_version="1",
        state_ref=str(tmp_path / "sessions"),
        options={
            "models": {"main-ref": {**model, "id": "main-model"}, "quick-ref": model},
            "modelKeys": {"main-ref": "SHINSEKAI_PI_API_KEY", "quick-ref": "SHINSEKAI_PI_API_KEY_1"},
            "policies": {"agent:quick": [str(policy), str(addendum)]},
        },
    )
    return backend


def _task(tool_gate=True, native_tools=("read", "grep", "find", "ls", "edit")):
    request = AgentTaskRequest(
        request_id="request-1",
        session_id="as-quick",
        origin={"kind": "user", "callerId": "test"},
        input={"text": "look"},
        lifetime="detached",
    )
    return AgentTaskExecution(
        task_id="task-1",
        attempt_id="attempt-1",
        request=request,
        native_tools=native_tools,
        tool_gate=tool_gate,
    )


SESSION = AgentSessionConfig(
    session_id="as-quick",
    backend_id="pi",
    backend_version="1",
    profile_id="quick",
    model_ref="quick-ref",
    system_policy_ref="agent:quick",
)


def test_quick_runs_with_its_tools_model_key_and_gate(monkeypatch, tmp_path):
    backend = _backend(monkeypatch, tmp_path)
    host = GateHost()

    async def run():
        session = await backend.open_session(SESSION)
        assert (session.root / "policy.md").read_text(encoding="utf-8") == "base policy\n\nquick rules"
        return [event async for event in backend.run(session, _task(), host)]

    events = asyncio.run(run())
    completed = events[-1].payload
    report = json.loads(completed.result.summary)
    assert report["tools"] == ["read", "grep", "find", "ls", "edit"]
    assert report["key"] == "quick-key"
    assert report["keys"] == ["SHINSEKAI_PI_API_KEY"]  # Other models' keys are withheld.
    assert report["verdict"]["allow"] is True
    assert report["verdict"]["arguments"]["path"] == "C:/checked/notes.txt"
    # A tool outside the profile is refused before the host is even asked.
    assert report["blocked"]["ok"] is False and report["blocked"]["error"]["code"] == "TOOL_DENIED"
    assert [check.call_id for check in host.checks] == ["c1"]
    assert host.checks[0].process_id and host.checks[0].arguments == {"path": "notes.txt"}
    assert [item.call_id for item in host.settled] == ["c1"]


def test_gate_requires_a_host_that_can_check(monkeypatch, tmp_path):
    backend = _backend(monkeypatch, tmp_path)

    class PlainHost:
        async def invoke_tool(self, call):
            raise AssertionError

        async def request_input(self, request):
            raise AssertionError

    async def run():
        session = await backend.open_session(SESSION)
        return [event async for event in backend.run(session, _task(), PlainHost())]

    with pytest.raises(AgentRequestError) as error:
        asyncio.run(run())
    assert error.value.error.code == "CAPABILITY_UNSUPPORTED"


def test_unknown_builtin_is_refused(monkeypatch, tmp_path):
    backend = _backend(monkeypatch, tmp_path)

    async def run():
        session = await backend.open_session(SESSION)
        return [
            event
            async for event in backend.run(session, _task(native_tools=("read", "rm")), GateHost())
        ]

    with pytest.raises(AgentRequestError) as error:
        asyncio.run(run())
    assert error.value.error.code == "CAPABILITY_UNSUPPORTED"


def test_command_keeps_project_trust_off_and_lists_profile_tools(tmp_path):
    class Session:
        config = SESSION
        root = tmp_path
        model = {}
        marker = {"skills": []}

    command = build_pi_command(Path("pi.exe"), Session(), "m", [], ("read", "edit"))
    assert "--no-approve" in command
    assert command[command.index("--tools") + 1] == "read,edit"
