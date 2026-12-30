"""Shared pieces of the ACP adapter tests: the scripted fake program and hosts.

A uniquely named module (not ``conftest``), imported like ``external_agent_doubles``.
"""

from __future__ import annotations

import itertools
import json
import os
import sys
from pathlib import Path

from ai.agent.backends.external.acp import AcpAdapter
from ai.agent.backends.external.antigravity import AntigravityAdapter
from core.agent.ipc import fault
from sdk.agent import AgentInputAnswer, AgentNativeToolVerdict

from external_agent_doubles import RecordingHost

FAKE = Path(__file__).with_name("fake_acp_agent.py")
SHELL = "powershell" if os.name == "nt" else "bash"
OPTIONS = [
    {"optionId": "yes", "name": "Allow", "kind": "allow_once"},
    {"optionId": "always", "name": "Always allow", "kind": "allow_always"},
    {"optionId": "no", "name": "Reject", "kind": "reject_once"},
    {"optionId": "never", "name": "Always reject", "kind": "reject_always"},
]
_files = itertools.count(1)


def scripted_adapter(flavour: type[AcpAdapter], scenario_file: Path) -> AcpAdapter:
    """``flavour`` running the fake program on ``scenario_file``."""

    class Scripted(flavour):
        def command_for(self, session):
            return [sys.executable, str(FAKE), str(scenario_file), "acp"]

    return Scripted()


class PickyHost(RecordingHost):
    """Allows every call except those whose arguments mention ``blocked``."""

    async def check_native_tool(self, request):
        verdict = await super().check_native_tool(request)
        if "blocked" in json.dumps(request.arguments):
            return AgentNativeToolVerdict(call_id=request.call_id, allow=False, reason="The user did not allow this")
        return verdict


class AnsweringHost(RecordingHost):
    """Answers input requests in order; with none left the request expires."""

    def __init__(self, answers, verdicts=None) -> None:
        super().__init__(verdicts)
        self.answers = list(answers)

    async def request_input(self, request):
        self.inputs.append(request)
        if not self.answers:
            raise fault("INPUT_EXPIRED", "No answer")
        return AgentInputAnswer(input_request_id=request.input_request_id, value=self.answers.pop(0))


def scripted(
    tmp_path: Path, flavour: type[AcpAdapter] = AntigravityAdapter, **scenario
) -> tuple[AcpAdapter, Path]:
    number = next(_files)
    log = tmp_path / f"acp-{number}.jsonl"
    file = tmp_path / f"scenario-{number}.json"
    file.write_text(json.dumps({"log": str(log), **scenario}), encoding="utf-8")
    return scripted_adapter(flavour, file), log


def entries(log: Path) -> list[dict]:
    return [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()] if log.exists() else []


def sent(log: Path, method: str) -> list[dict]:
    return [entry["in"].get("params") for entry in entries(log) if entry.get("in", {}).get("method") == method]


def replies(log: Path) -> list[dict]:
    return [entry["reply"] for entry in entries(log) if "answer" in entry]


def update(session_update: str, **fields) -> dict:
    return {"update": {"sessionUpdate": session_update, **fields}}


def ask(tool_call: dict) -> dict:
    return {"request": "session/request_permission", "params": {"toolCall": tool_call, "options": OPTIONS}}


__all__ = [
    "OPTIONS", "SHELL", "AnsweringHost", "PickyHost",
    "ask", "entries", "replies", "scripted", "sent", "update",
]
