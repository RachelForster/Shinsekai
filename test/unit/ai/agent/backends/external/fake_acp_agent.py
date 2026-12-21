"""A scripted stand-in for ``agy acp``: JSON-RPC 2.0 over stdio, for the adapter tests.

Run as ``python fake_acp_agent.py <scenario.json> acp``. The scenario says which
sessions can be resumed, what ``session/new`` answers and what one prompt turn
does. Every message the client sends, and each answer to the agent's own
requests, is appended to the scenario's ``log`` file as one JSON line.

Turn steps: ``{"update": {...}}`` sends a ``session/update``; ``{"request": method,
"params": {...}}`` asks the client and waits for its answer; ``{"exit": code}``
ends the process at once; ``{"wait_cancel": true}`` waits for ``session/cancel``.
``"set_mode_error": true`` makes ``session/set_mode`` fail.
"""

from __future__ import annotations

import itertools
import json
import os
import sys

MODES = [{"id": mode, "name": mode} for mode in ("default", "accept-edits", "auto", "plan")]


class FakeAgent:
    def __init__(self, scenario: dict) -> None:
        self.scenario = scenario
        self.ids = itertools.count(1)

    def log(self, entry: dict) -> None:
        with open(self.scenario["log"], "a", encoding="utf-8") as stream:
            stream.write(json.dumps(entry) + "\n")

    def send(self, message: dict) -> None:
        sys.stdout.buffer.write((json.dumps({"jsonrpc": "2.0", **message}) + "\n").encode("utf-8"))
        sys.stdout.buffer.flush()

    def receive(self) -> dict | None:
        line = sys.stdin.buffer.readline()
        if not line:
            return None
        message = json.loads(line)
        self.log({"in": message})
        return message

    def ask(self, method: str, params: dict) -> None:
        request_id = f"agent-{next(self.ids)}"
        self.send({"id": request_id, "method": method, "params": params})
        while True:
            message = self.receive()
            if message is None:
                sys.exit(0)
            if message.get("id") == request_id and "method" not in message:
                self.log({"answer": method, "reply": message})
                return
            if "method" in message and "id" in message:
                self.answer_set_mode(message["id"])

    def answer_set_mode(self, request_id: object) -> None:
        if self.scenario.get("set_mode_error"):
            self.send({"id": request_id, "error": {"code": -32603, "message": "Mode change failed"}})
        else:
            self.send({"id": request_id, "result": {}})

    def session_reply(self, session_id: str) -> dict:
        mode = self.scenario.get("mode", "default")
        return {"sessionId": session_id, "modes": {"currentModeId": mode, "availableModes": MODES}}

    def turn(self, session_id: str, prompt_id: object) -> None:
        for step in self.scenario.get("turn", []):
            if "update" in step:
                self.send({"method": "session/update", "params": {"sessionId": session_id, "update": step["update"]}})
            elif "request" in step:
                self.ask(step["request"], {"sessionId": session_id, **step.get("params", {})})
            elif "exit" in step:
                os._exit(step["exit"])
            elif step.get("wait_cancel"):
                while True:
                    message = self.receive()
                    if message is None:
                        sys.exit(0)
                    if message.get("method") == "session/cancel":
                        self.send({"id": prompt_id, "result": {"stopReason": "cancelled"}})
                        return
        if self.scenario.get("prompt_error"):
            self.send({"id": prompt_id, "error": self.scenario["prompt_error"]})
            return
        result = {"stopReason": self.scenario.get("stop", "end_turn")}
        if self.scenario.get("usage"):
            result["usage"] = self.scenario["usage"]
        self.send({"id": prompt_id, "result": result})

    def serve(self) -> None:
        while True:
            message = self.receive()
            if message is None:
                return
            method, request_id = message.get("method"), message.get("id")
            params = message.get("params") or {}
            if request_id is None:
                continue  # Notifications such as session/cancel outside a turn.
            if method == "initialize":
                capabilities = {"loadSession": True, "sessionCapabilities": {"resume": {}, "close": {}}}
                self.send({"id": request_id, "result": {"protocolVersion": 1, "agentCapabilities": capabilities}})
            elif method == "session/new":
                if self.scenario.get("new_error"):
                    self.send({"id": request_id, "error": self.scenario["new_error"]})
                else:
                    reply = self.session_reply(self.scenario.get("new_session", "sess-new"))
                    self.send({"id": request_id, "result": reply})
            elif method == "session/resume":
                if params.get("sessionId") in self.scenario.get("resumable", []):
                    self.send({"id": request_id, "result": self.session_reply(params["sessionId"])})
                else:
                    self.send({"id": request_id, "error": {"code": -32603, "message": "Failed to read session"}})
            elif method == "session/set_mode":
                self.answer_set_mode(request_id)
            elif method == "session/close":
                self.send({"id": request_id, "result": {}})
            elif method == "session/prompt":
                self.turn(params.get("sessionId", ""), request_id)
            else:
                self.send({"id": request_id, "error": {"code": -32601, "message": f"Method not found: {method}"}})


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8") as source:
        FakeAgent(json.load(source)).serve()
