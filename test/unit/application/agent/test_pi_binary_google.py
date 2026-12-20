"""Opt-in contract test: the official binary on Google's native API, against a local fake server."""

from __future__ import annotations

import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from pydantic import BaseModel, ConfigDict

import application.agent.pi_configuration as pi_configuration
from application.agent.execute_host_tool import AgentHostTool
from application.agent.management import AgentProfile, AgentService
from core.agent.pi_runtime import PiRuntime
from sdk.agent import AgentHostToolResult, AgentOrigin, AgentSessionRequest, AgentTaskRequest
from test.unit.application.agent.test_pi_binary import terminal
from test.unit.application.agent.test_pi_configuration import ModelConfig

SIGNATURE = "Zml4dHVyZS1zaWduYXR1cmU="


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    value: int


class Output(BaseModel):
    result: int


@pytest.mark.skipif(
    not os.environ.get("SHINSEKAI_TEST_PI_BINARY"),
    reason="Set SHINSEKAI_TEST_PI_BINARY to a verified official Pi binary",
)
@pytest.mark.parametrize("model", ["test-model", "gemini-4-neon"])
def test_gemini_gets_its_thought_signature_back(tmp_path, monkeypatch, model):
    requests: list[tuple[str, dict]] = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            requests.append((self.path, body))
            answered = any("functionResponse" in part for item in body["contents"] for part in item["parts"])
            if answered:
                part = {"text": "做好了"}
            else:
                name = next(
                    tool["name"]
                    for group in body["tools"]
                    for tool in group["functionDeclarations"]
                    if "Host tool test.inspect:" in tool["description"]
                )
                part = {"functionCall": {"name": name, "args": {"value": 7}}, "thoughtSignature": SIGNATURE}
            thought = {"text": "先看看数字。\n", "thought": True}
            chunk = {
                "candidates": [{"content": {"role": "model", "parts": [thought, part]}, "finishReason": "STOP"}],
                "usageMetadata": {"promptTokenCount": 12, "candidatesTokenCount": 4, "totalTokenCount": 16},
            }
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            self.wfile.write(f"data: {json.dumps(chunk, ensure_ascii=False)}\r\n\r\n".encode())

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setattr(pi_configuration, "_GOOGLE_API_HOST", "127.0.0.1")
    try:
        setup = pi_configuration.prepare_pi_agent(
            ModelConfig(
                "Gemini", key="fixture-api-key", model=model, url=f"http://127.0.0.1:{server.server_port}/v1beta/openai"
            ),
            root=tmp_path,
            runtime=PiRuntime(Path(os.environ["SHINSEKAI_TEST_PI_BINARY"])),
        )
        tool = AgentHostTool.from_models(
            name="test.inspect",
            description="Inspect an integer",
            input_model=Input,
            output_model=Output,
            effect_kind="read",
            execute=lambda task, call: AgentHostToolResult(
                call_id=call.call_id, ok=True, data={"result": call.arguments["value"]}
            ),
        )
        with AgentService(
            tmp_path / "agent.sqlite",
            backend=setup.backend,
            worker_environment=setup.worker_environment,
            profiles=(AgentProfile(tool_names=("test.inspect",)),),
            tools=(tool,),
        ) as service:
            origin = AgentOrigin(kind="user", caller_id="pi-test")
            client = service.bind(origin)
            session = client.create_session(
                AgentSessionRequest(backend_id="pi", profile_id="basic", model_ref=setup.model_ref)
            )
            receipt = client.submit_task(
                AgentTaskRequest(
                    request_id="request-0",
                    session_id=session.session_id,
                    origin=origin,
                    input={"text": "用一次工具"},
                    lifetime="detached",
                )
            )
            task = terminal(client, receipt)
            assert task.status == "succeeded", (task.error, list(service._supervisor.stderr))
            assert task.result.summary == "做好了"
            events = client.read_events(receipt.task_id).events
            thinking = [event.payload.delta for event in events if event.type == "thinking.delta"]
            assert thinking == ["先看看数字。\n"] * 2
    finally:
        server.shutdown()
        server.server_close()

    assert len(requests) == 2
    assert all(path.startswith(f"/v1beta/models/{model}:streamGenerateContent") for path, _ in requests)
    calls = [part for item in requests[1][1]["contents"] for part in item["parts"] if "functionCall" in part]
    assert [part.get("thoughtSignature") for part in calls] == [SIGNATURE]
    # Only a Gemini that can think is asked for its thinking, at its own level.
    asked = [body["generationConfig"].get("thinkingConfig") for _, body in requests]
    assert asked == [{"includeThoughts": True} if model != "test-model" else None] * 2
