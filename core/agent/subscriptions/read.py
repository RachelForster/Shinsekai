"""Read local CLI status without importing any account configuration into Shinsekai."""

from __future__ import annotations

import re
import time

from core.agent.executor_probe import discover, tool_environment
from core.agent.subscriptions import antigravity, claude, codex
from core.agent.subscriptions.model import Subscription
from core.agent.subscriptions.plan_names import plan_name
from core.agent.subscriptions.programs import json_object, run


def inspect_program(kind, path):
    program = str(path)
    found = Subscription(kind)
    code, out, err = run([program, "--version"])
    match = re.search(r"\b\d+\.\d+\.\d+(?:[-.][\w.-]+)?", out + err)
    if code or not match:
        return {}, []
    found.version = match.group()
    if kind == "codex":
        codex.read(program, found)
    elif kind == "claude":
        claude.read(program, found)
    elif kind == "cursor":
        _, raw, _ = run([program, "status", "--format", "json"])
        auth = json_object(raw).get("isAuthenticated")
        if type(auth) is bool:
            found.login = "yes" if auth else "no"
        if found.login == "yes":
            _, raw, _ = run([program, "about", "--format", "json"])
            found.plan = plan_name(json_object(raw).get("subscriptionTier"))
    elif kind == "antigravity":
        code, out, err = run([program, "login", "--status"])
        result = (out + err).casefold()
        if any(s in result for s in ("not signed in", "signed out", "not logged in")):
            found.login = "no"
        elif not code and "signed in" in result:
            found.login = "yes"
            _, raw, _ = run([program, "usage", "--json"], 24)
            antigravity.read_limits(json_object(raw), found)
    # An ACP model list (notably DSH's provider groups) is not proof of a paid account.
    rows = []
    if found.login != "no":
        rows = discover(kind, [program], tool_environment())
    status = dict(checked=int(time.time()), login=found.login, version=found.version,
                  plan=found.plan, credits=found.credits,
                  limits=[dict(used=w.used, reset=w.resets_at, scope=w.scope, group=w.group) for w in found.limits])
    return status, rows
