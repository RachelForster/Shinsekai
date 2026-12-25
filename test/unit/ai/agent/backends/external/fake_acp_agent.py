"""A scripted stand-in for an ACP program such as ``agy acp``: JSON-RPC 2.0 over stdio.

Run as ``python fake_acp_agent.py <scenario.json> acp``. The scenario says which
sessions can be resumed, what ``session/new`` answers and what one prompt turn
does. Every message the client sends, and each answer to the agent's own
requests, is appended to the scenario's ``log`` file as one JSON line.

Turn steps: ``{"update": {...}}`` sends a ``session/update``; ``{"request": method,
"params": {...}}`` asks the client and waits for its answer; ``{"exit": code}``
ends the process at once; ``{"wait_cancel": true}`` waits for ``session/cancel``.
``{"hook": {...}}`` runs ``hook_script`` with that call, as Cursor does before a step.
``"set_mode_error": true`` makes ``session/set_mode`` fail. ``turns`` lists one turn
per prompt, ``session`` adds to every session reply, ``replay`` is told again by
``session/load`` and ``auth_error`` refuses ``authenticate``.
"""

from __future__ import annotations

import itertools
import json
import os
import subprocess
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
        modes = {"currentModeId": mode, "availableModes": MODES}
        return {"sessionId": session_id, "modes": modes, **self.scenario.get("session", {})}

    def run_hook(self, call: dict) -> None:
        command = [sys.executable, "-I", "-S", self.scenario["hook_script"]]
        done = subprocess.run(command, input=json.dumps(call).encode("utf-8"), stdout=subprocess.PIPE, check=True)
        self.log({"hook": call, "verdict": json.loads(done.stdout)})

    def turn(self, session_id: str, prompt_id: object) -> None:
        turns = self.scenario.get("turns")
        for step in turns.pop(0) if turns else self.scenario.get("turn", []):
            if "update" in step:
                self.send({"method": "session/update", "params": {"sessionId": session_id, "update": step["update"]}})
            elif "request" in step:
                self.ask(step["request"], {"sessionId": session_id, **step.get("params", {})})
            elif "hook" in step:
                self.run_hook(step["hook"])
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
                reply = {"protocolVersion": 1, "agentCapabilities": capabilities, **self.scenario.get("initialize", {})}
                self.send({"id": request_id, "result": reply})
            elif method == "authenticate":
                failed = self.scenario.get("auth_error")
                self.send({"id": request_id, **({"error": failed} if failed else {"result": {}})})
            elif method == "session/set_config_option":
                self.send({"id": request_id, "result": {}})
            elif method == "session/new":
                if self.scenario.get("new_error"):
                    self.send({"id": request_id, "error": self.scenario["new_error"]})
                else:
                    reply = self.session_reply(self.scenario.get("new_session", "sess-new"))
                    self.send({"id": request_id, "result": reply})
            elif method in ("session/resume", "session/load"):
                for item in self.scenario.get("replay", []):
                    update = {"sessionId": params.get("sessionId"), "update": item}
                    self.send({"method": "session/update", "params": update})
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
