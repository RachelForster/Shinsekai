"""Codex: ``account/read`` and ``account/rateLimits/read`` of its app server."""

from __future__ import annotations

import re

from core.agent.subscriptions.model import Subscription, usage_limit
from core.agent.subscriptions.plan_names import codex_plan, plan_name
from core.agent.subscriptions.programs import JsonLines, run

_CLIENT = {"name": "shinsekai_status", "title": "Shinsekai Status", "version": "1.0.0"}


def read_limits(reply: dict, found: Subscription) -> None:
    main = reply.get("rateLimits") or {}
    groups = reply.get("rateLimitsByLimitId") or {main.get("limitId", "codex"): main}
    found.plan = codex_plan(main.get("planType")) or found.plan
    credit = main.get("credits") or {}
    balance = str(credit.get("balance", ""))
    if credit.get("unlimited") is True:
        found.credits = "unlimited"
    elif re.fullmatch(r"\d+(\.\d+)?", balance) and float(balance) > 0:
        found.credits = balance
    for key, entry in groups.items():
        name = plan_name(entry.get("limitName") or key) if len(groups) > 1 else ""
        for window in (entry.get("primary") or {}, entry.get("secondary") or {}):
            row = usage_limit(
                name, window.get("windowDurationMins"), window.get("usedPercent"), window.get("resetsAt")
            )
            if row:
                found.limits.append(row)


def read(program: str, found: Subscription) -> None:
    code, out, err = run([program, "login", "status"])
    if code and "not logged in" in (out + err).lower():
        found.login = "no"
        return
    with JsonLines([program, "app-server"], timeout=22) as server:
        server.request("initialize", {"clientInfo": _CLIENT})
        server.send({"method": "initialized"})
        account = server.request("account/read", {"refreshToken": False}).get("account")
        if not isinstance(account, dict):
            found.login = "yes" if code == 0 else "unknown"
            found.problem = "failed"
            return
        if account.get("type") == "apiKey":
            found.login = "api"
            return
        found.login = "yes"
        found.plan = codex_plan(account.get("planType"))
        read_limits(server.request("account/rateLimits/read"), found)
    if not found.limits:
        found.problem = "failed"


__all__ = ["read", "read_limits"]
