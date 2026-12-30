"""A stand-in for ``codex app-server``: JSON-RPC lines without the ``jsonrpc`` field.

``FAKE_CODEX_SCENARIO`` names a JSON file: ``thread`` (id ``thread/start`` opens),
``known_threads`` (ids ``thread/resume`` finds), optional ``account`` and
``policy`` (the approval policy it reports), and ``steps``
played after ``turn/start``: ``{"send": message}``, ``{"await": request id}``
(until the client answers it) or ``{"exit": code}``. Every message received is
appended to ``FAKE_CODEX_LOG``.
"""

from __future__ import annotations

import json
import os
import sys

TURN = "turn-1"


class Server:
    def __init__(self, scenario: dict, log_path: str) -> None:
        self.scenario = scenario
        self.log = open(log_path, "a", encoding="utf-8")
        self.answers: dict = {}

    def send(self, message: dict) -> None:
        sys.stdout.write(json.dumps(message, ensure_ascii=False) + "\n")
        sys.stdout.flush()

    def read(self) -> dict | None:
        line = sys.stdin.readline()
        if not line:
            return None
        self.log.write(line if line.endswith("\n") else line + "\n")
        self.log.flush()
        return json.loads(line)

    def thread_reply(self, thread_id: str, params: dict) -> dict:
        return {
            "thread": {"id": thread_id, "turns": []},
            "approvalPolicy": self.scenario.get("policy", params.get("approvalPolicy")),
            "approvalsReviewer": params.get("approvalsReviewer"),
            "sandbox": {"type": "dangerFullAccess"},
            "cwd": params.get("cwd"),
            "model": "fake",
            "modelProvider": "fake",
        }

    def handle(self, message: dict) -> None:
        method, params = message.get("method"), message.get("params") or {}
        if method is None:
            self.answers[message.get("id")] = message
            return
        if "id" not in message:
            return  # A notification such as "initialized".
        reply = lambda result: self.send({"id": message["id"], "result": result})  # noqa: E731
        if method == "initialize":
            reply({"userAgent": "fake", "codexHome": "fake", "platformFamily": "x", "platformOs": "x"})
        elif method == "account/read":
            reply(self.scenario.get("account", {"account": {"type": "chatgpt"}, "requiresOpenaiAuth": True}))
        elif method == "thread/start":
            reply(self.thread_reply(self.scenario.get("thread", "thread-1"), params))
        elif method == "thread/resume":
            if params.get("threadId") in self.scenario.get("known_threads", []):
                reply(self.thread_reply(params["threadId"], params))
            else:
                self.send({"id": message["id"], "error": {"code": -32600, "message": "no rollout found"}})
        elif method == "turn/start":
            reply({"turn": {"id": TURN, "status": "inProgress", "items": []}})
            self.play(self.scenario.get("steps", []))
        elif method == "turn/interrupt":
            reply({})
            self.send({"method": "turn/completed", "params": {"threadId": params.get("threadId"),
                                                               "turn": {"id": TURN, "status": "interrupted"}}})
        else:
            self.send({"id": message["id"], "error": {"code": -32601, "message": "unknown method"}})

    def play(self, steps: list) -> None:
        for step in steps:
            if "send" in step:
                self.send(step["send"])
            elif "await" in step:
                while step["await"] not in self.answers:
                    message = self.read()
                    if message is None:
                        sys.exit(0)
                    self.handle(message)
            elif "exit" in step:
                sys.exit(step["exit"])

    def serve(self) -> None:
        while True:
            message = self.read()
            if message is None:
                return
            self.handle(message)


if __name__ == "__main__":
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    with open(os.environ["FAKE_CODEX_SCENARIO"], encoding="utf-8") as source:
        Server(json.load(source), os.environ["FAKE_CODEX_LOG"]).serve()
