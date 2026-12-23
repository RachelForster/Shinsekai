"""A stand-in for ``claude -p --input-format stream-json`` that plays a script.

``FAKE_CLAUDE_SCRIPT`` holds a JSON object; ``FAKE_CLAUDE_LOG`` names a file that
receives one JSON line per thing a test checks (the arguments, the policy and
every message that came in on stdin).

Script keys:
  ``start``: ``"ok"`` (default), ``"refuse"`` (initialize fails) or ``"missing"``
  (the conversation to resume is gone, as the real program reports it).
  ``steps``: run after the user message, in order:
    ``{"emit": {...}}``                 print a message as is
    ``{"tool": {id, name, input}, "via": "hook" | "permission", "asks": bool,
       "error": bool, "output": str, "parent": id}``
                                        show a tool call, ask for it, report its result;
                                        when the hook gives no decision the call runs,
                                        or with ``asks`` a permission prompt decides
    ``{"control": {...}}``              send a control request and wait for the answer
    ``{"exit": code}``                  stop at once, without a result
    ``{"wait": "interrupt"}``           wait for an interrupt, then report a stopped turn
    ``{"result": {...}}``               report the turn's result (merged over a success)
"""

from __future__ import annotations

import itertools
import json
import os
import sys

SCRIPT = json.loads(os.environ.get("FAKE_CLAUDE_SCRIPT") or "{}")
LOG = os.environ.get("FAKE_CLAUDE_LOG")
_ids = itertools.count(1)


def log(entry: dict) -> None:
    if LOG:
        with open(LOG, "a", encoding="utf-8") as stream:
            stream.write(json.dumps(entry, ensure_ascii=False) + "\n")


def emit(message: dict) -> None:
    sys.stdout.buffer.write(json.dumps(message, ensure_ascii=False).encode("utf-8") + b"\n")
    sys.stdout.buffer.flush()


def read() -> dict | None:
    while True:
        line = sys.stdin.buffer.readline()
        if not line:
            return None
        if line.strip():
            message = json.loads(line.decode("utf-8"))
            log({"in": message})
            return message


def option(name: str) -> str | None:
    args = sys.argv[1:]
    return args[args.index(name) + 1] if name in args else None


SESSION = option("--resume") or option("--session-id") or "none"


def result(**fields) -> dict:
    body = {
        "type": "result",
        "subtype": "success",
        "is_error": False,
        "result": "",
        "session_id": SESSION,
        "usage": {"input_tokens": 1, "output_tokens": 1},
        "total_cost_usd": 0.0,
    }
    body.update(fields)
    return body


def ask(request: dict) -> dict | None:
    """Send a control request and return the response body that answers it."""
    request_id = f"cli-{next(_ids)}"
    emit({"type": "control_request", "request_id": request_id, "request": request})
    while True:
        message = read()
        if message is None:
            return None
        response = message.get("response") or {}
        if message.get("type") == "control_response" and response.get("request_id") == request_id:
            return response


def run_tool(step: dict, hook_id: str) -> bool:
    call = step["tool"]
    parent = step.get("parent")
    block = {"type": "tool_use", "id": call["id"], "name": call["name"], "input": call["input"]}
    emit(
        {
            "type": "assistant",
            "message": {"id": "msg_" + call["id"], "role": "assistant", "content": [block]},
            "parent_tool_use_id": parent,
            "session_id": SESSION,
        }
    )
    permission = {"subtype": "can_use_tool", "tool_name": call["name"], "input": call["input"]}
    permission["tool_use_id"] = call["id"]
    if step.get("via") == "permission":
        request = permission
    else:
        hook_input = {
            "session_id": SESSION,
            "cwd": os.getcwd(),
            "hook_event_name": "PreToolUse",
            "tool_name": call["name"],
            "tool_input": call["input"],
            "tool_use_id": call["id"],
        }
        request = {"subtype": "hook_callback", "callback_id": hook_id, "input": hook_input, "tool_use_id": call["id"]}
    response = ask(request)
    if response is None:
        return False
    body = response.get("response") or {}
    decided = body.get("hookSpecificOutput", {})
    if request is not permission and "permissionDecision" not in decided and step.get("asks"):
        response = ask(permission)  # The hook left it open and the own rules ask.
        if response is None:
            return False
        body, decided = response.get("response") or {}, {}
    undecided = request is not permission and "permissionDecision" not in decided and "behavior" not in body
    allowed = undecided or body.get("behavior") == "allow" or decided.get("permissionDecision") == "allow"
    reason = body.get("message") or decided.get("permissionDecisionReason") or ""
    failed = not allowed or bool(step.get("error"))
    emit(
        {
            "type": "user",
            "message": {
                "role": "user",
                "content": [
                    {
                        "type": "tool_result",
                        "tool_use_id": call["id"],
                        "content": step.get("output", "done") if allowed else reason,
                        "is_error": failed,
                    }
                ],
            },
            "parent_tool_use_id": parent,
            "session_id": SESSION,
        }
    )
    return True


def main() -> int:
    log({"argv": sys.argv[1:], "cwd": os.getcwd()})
    policy = option("--append-system-prompt-file")
    if policy:
        with open(policy, encoding="utf-8") as stream:
            log({"policy": stream.read()})
    start = SCRIPT.get("start", "ok")
    if start == "missing":
        emit(
            result(
                subtype="error_during_execution",
                is_error=True,
                errors=[f"No conversation found with session ID: {SESSION}"],
                startup_failure_reason="resume_target_not_found",
            )
        )
        return 1
    init = read()
    if init is None:
        return 0
    request_id = init["request_id"]
    if start == "refuse":
        emit({"type": "control_response", "response": {"subtype": "error", "request_id": request_id, "error": "no"}})
        return 0
    hook_id = init["request"]["hooks"]["PreToolUse"][0]["hookCallbackIds"][0]
    reply = {"hooks_applied": True, "claude_code_version": "fake", "commands": []}
    emit({"type": "control_response", "response": {"subtype": "success", "request_id": request_id, "response": reply}})
    if read() is None:  # The user's message.
        return 0
    emit({"type": "system", "subtype": "init", "session_id": SESSION, "tools": [], "model": "fake"})
    for step in SCRIPT.get("steps", []):
        if "emit" in step:
            emit(step["emit"])
        elif "tool" in step:
            if not run_tool(step, hook_id):
                return 0
        elif "control" in step:
            response = ask(step["control"])
            if response is None:
                return 0
        elif "exit" in step:
            return int(step["exit"])
        elif "wait" in step:
            while True:
                message = read()
                if message is None:
                    return 0
                if message.get("type") == "control_request" and message["request"].get("subtype") == "interrupt":
                    answer = {"subtype": "success", "request_id": message["request_id"], "response": {}}
                    emit({"type": "control_response", "response": answer})
                    emit(result(subtype="error_during_execution", is_error=True))
                    break
        elif "result" in step:
            emit(result(**step["result"]))
    while read() is not None:  # Like the real program: wait until the input ends.
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
