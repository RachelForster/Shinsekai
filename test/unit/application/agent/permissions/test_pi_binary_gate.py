"""Opt-in: the official Pi binary runs built-in tools only after the host gate.

Uses the local fake model server pattern of ``test_pi_binary``: the "model"
asks for a native ``read``/``edit``; the host decides; the next model request
shows what Pi actually returned to the model.
"""

from __future__ import annotations

import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from application.agent.management import AgentProfile, AgentService
from application.agent.pi_configuration import prepare_pi_agent
from application.agent.execution.task_profiles import DEEP_PROFILE, QUICK_PROFILE
from core.agent.pi_runtime import PiRuntime
from sdk.agent import AgentOrigin
from test.unit.application.agent.gate_support import Approver, terminal
from test.unit.application.agent.test_pi_configuration import ModelConfig

pytestmark = pytest.mark.skipif(
    not os.environ.get("SHINSEKAI_TEST_PI_BINARY"),
    reason="Set SHINSEKAI_TEST_PI_BINARY to a verified official Pi binary",
)


def _sse(handler, delta, finish):
    handler.send_response(200)
    handler.send_header("Content-Type", "text/event-stream")
    handler.end_headers()
    for payload in (
        {"choices": [{"index": 0, "delta": {"role": "assistant"}, "finish_reason": None}]},
        {"choices": [{"index": 0, "delta": delta, "finish_reason": None}]},
        {"choices": [{"index": 0, "delta": {}, "finish_reason": finish}]},
    ):
        event = {"id": "c", "object": "chat.completion.chunk", "created": 1, "model": "test-model", **payload}
        handler.wfile.write(("data: " + json.dumps(event) + "\n\n").encode())
        handler.wfile.flush()
    handler.wfile.write(b"data: [DONE]\n\n")


@pytest.mark.parametrize(
    "behavior",
    ["read-outside-declined", "ls-outside-declined", "grep-outside-declined", "read-inside", "edit-approved"],
)
def test_official_pi_built_in_tools_pass_the_host_gate(tmp_path, behavior):
    authorized, private = tmp_path / "authorized", tmp_path / "private"
    authorized.mkdir()
    private.mkdir()
    (authorized / "notes.txt").write_bytes(b"INSIDE-NOTES\n")
    (private / "secret.txt").write_bytes(b"TOP-SECRET-CONTENT\n")
    requests = []
    if behavior == "read-outside-declined":
        call = ("read", {"path": str(private / "secret.txt")})
    elif behavior == "ls-outside-declined":
        call = ("ls", {"path": str(private)})
    elif behavior == "grep-outside-declined":
        call = ("grep", {"pattern": "SECRET", "path": str(private)})
    elif behavior == "read-inside":
        call = ("read", {"path": str(authorized / "x" / ".." / "notes.txt")})
    else:
        call = ("edit", {"path": str(authorized / "notes.txt"),
                         "edits": [{"oldText": "INSIDE-NOTES", "newText": "EDITED-NOTES"}]})

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            requests.append(body)
            if not any(message.get("role") == "tool" for message in body["messages"]):
                delta = {"tool_calls": [{"index": 0, "id": "gate-call", "type": "function",
                                         "function": {"name": call[0], "arguments": json.dumps(call[1])}}]}
                _sse(self, delta, "tool_calls")
            else:
                _sse(self, {"content": "done"}, "stop")

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        config = ModelConfig(key="fixture-api-key", url=f"http://127.0.0.1:{server.server_port}/v1")
        setup = prepare_pi_agent(
            config, root=tmp_path, runtime=PiRuntime(Path(os.environ["SHINSEKAI_TEST_PI_BINARY"]))
        )
        service = AgentService(
            tmp_path / "agent.sqlite",
            backend=setup.backend,
            worker_environment=setup.worker_environment,
            profiles=(AgentProfile(), QUICK_PROFILE, DEEP_PROFILE),
            authorized_roots=lambda: [str(authorized)],
            model_refs=setup.model_refs,
        )
        with service:
            client, task_id = _start_pi(service, setup)
            with Approver(client, value=behavior == "edit-approved") as approver:
                approver.task_ids.add(task_id)
                task = terminal(client, task_id)
            assert task.status == "succeeded", (task.error, list(service._supervisor.stderr))
            tool_messages = [
                message for message in requests[-1]["messages"] if message.get("role") == "tool"
            ]
            returned = json.dumps(tool_messages)
            assert "TOP-SECRET-CONTENT" not in json.dumps(requests)
            assert "secret.txt" not in returned  # Not even the file name.
            if behavior.endswith("-outside-declined"):
                assert [r["messageKey"] for r in approver.seen] == ["agent.confirm.readOutside"]
                assert "did not allow" in returned
            elif behavior == "read-inside":
                assert approver.seen == [] and "INSIDE-NOTES" in returned
            else:
                assert [r["messageKey"] for r in approver.seen] == ["agent.confirm.overwrite"]
                assert (authorized / "notes.txt").read_bytes() == b"EDITED-NOTES\n"
                effects = {effect.call_id: effect.state for effect in task.result.effects}
                assert effects == {"native:gate-call": "applied"}
    finally:
        server.shutdown()


def _start_pi(service, setup):
    from sdk.agent import AgentSessionRequest, AgentTaskRequest

    origin = AgentOrigin(kind="user", caller_id="gate-user")
    client = service.bind(origin, profile_ids=("quick",))
    session = client.create_session(
        AgentSessionRequest(backend_id="pi", profile_id="quick", model_ref=setup.model_refs["quick"])
    )
    receipt = client.submit_task(
        AgentTaskRequest(
            request_id="gate", session_id=session.session_id, origin=origin,
            input={"text": "Use the tool."}, lifetime="detached",
        )
    )
    return client, receipt.task_id
