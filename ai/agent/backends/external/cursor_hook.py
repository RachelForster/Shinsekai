"""Run by Cursor before each tool call: asks Shinsekai whether the step may run.

Started as ``python -I cursor_hook.py`` with the call as JSON on stdin; it imports
nothing of Shinsekai. The answer comes from ``CursorGate`` over a local socket
named by the environment. No answer means no.
"""

from __future__ import annotations

import json
import os
import socket
import sys

VARIABLE = "SHINSEKAI_CURSOR_GATE"
"""``<port>:<one-time token>`` of the gate on this computer."""
UNREACHABLE = "Shinsekai could not check this step, so it was not run."


def refusal(reason: str) -> dict:
    return {"permission": "deny", "user_message": reason, "agent_message": reason}


def ask(payload: object, address: str) -> dict:
    port, _, token = address.partition(":")
    with socket.create_connection(("127.0.0.1", int(port)), timeout=10) as connection:
        connection.settimeout(None)  # The user may take their time.
        connection.sendall(json.dumps({"token": token, "call": payload}).encode("ascii") + b"\n")
        with connection.makefile("rb") as stream:
            answer = json.loads(stream.readline())
    return answer if isinstance(answer, dict) and answer.get("permission") == "allow" else refusal(
        str(answer.get("reason") or UNREACHABLE) if isinstance(answer, dict) else UNREACHABLE
    )


def main() -> None:
    try:
        answer = ask(json.loads(sys.stdin.buffer.read().decode("utf-8-sig")), os.environ[VARIABLE])
    except (OSError, ValueError, KeyError):
        answer = refusal(UNREACHABLE)
    print(json.dumps(answer))


if __name__ == "__main__":
    main()
