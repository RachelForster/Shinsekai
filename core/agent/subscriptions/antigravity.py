"""Antigravity: ``agy usage``, and the plan's name from its ACP server.

``agy usage`` does not name the plan. ``agy acp`` does when a session is opened. That
calls no model but saves an empty conversation, so exactly that one is deleted again.
"""

from __future__ import annotations

import re
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

from core.agent.subscriptions.model import SESSION_MINUTES, WEEK_MINUTES, Subscription, is_number, usage_limit
from core.agent.subscriptions.plan_names import google_plan, plan_name
from core.agent.subscriptions.programs import JsonLines, json_object, run

_SESSION_ID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
_WINDOWS = {
    "weekly": WEEK_MINUTES,
    "daily": 1440,
    "five_hour": SESSION_MINUTES,
    "five_hours": SESSION_MINUTES,
    "five_hour_limit": SESSION_MINUTES,
    "5h": SESSION_MINUTES,
}


def read_limits(reply: dict, found: Subscription) -> None:
    data = (reply.get("command") or {}).get("data") or {}
    tier = data.get("tier")
    found.plan = plan_name(data.get("plan_name")) or google_plan(tier) or plan_name(tier)
    for group in data.get("groups") or []:
        for bucket in group.get("buckets") or []:
            remaining = bucket.get("remaining_fraction")
            name = str(bucket.get("window") or bucket.get("id") or "").lower()
            minutes = _WINDOWS.get(name)
            if minutes is None and ("5h" in name or "five hour" in str(bucket.get("name") or "").lower()):
                minutes = SESSION_MINUTES
            if not is_number(remaining) or not 0 <= remaining <= 1:
                continue
            try:
                reset = datetime.fromisoformat(bucket["reset_time"].replace("Z", "+00:00")).timestamp()
            except (KeyError, AttributeError, ValueError, OSError):
                reset = None
            row = usage_limit(str(group.get("name") or ""), minutes, 100 * (1 - remaining), reset)
            if row:
                found.limits.append(row)
    found.limits.sort(key=lambda limit: limit.minutes)


def _forget(program: str, session: object) -> None:
    # Without an id the command would match every conversation, so never run it without one.
    if not isinstance(session, str) or not _SESSION_ID.fullmatch(session):
        return
    run([program, "conversations", "clean", "--yes", session], 15)
    folder = Path.home() / ".gemini/antigravity-cli/brain" / session
    for empty in (folder / ".user_uploaded", folder / "scratch", folder):
        try:
            empty.rmdir()  # Only ever removes an empty folder.
        except OSError:
            pass


def _read_plan(program: str) -> str:
    """The plan is an extra: failing to read it must not cost the quota."""
    opened: dict = {}
    try:
        with tempfile.TemporaryDirectory(prefix="agy-plan-", ignore_cleanup_errors=True) as empty:
            try:
                with JsonLines([program, "acp"], timeout=15, cwd=Path(empty)) as server:
                    server.request("initialize", {"protocolVersion": 1, "clientCapabilities": {}}, jsonrpc="2.0")
                    opened = server.request("session/new", {"cwd": empty, "mcpServers": []}, jsonrpc="2.0")
                    if opened.get("sessionId"):
                        try:
                            server.request("session/close", {"sessionId": opened["sessionId"]}, jsonrpc="2.0")
                        except (OSError, subprocess.SubprocessError):
                            pass  # The tier was already received.
            finally:
                _forget(program, opened.get("sessionId"))
        return google_plan(((opened.get("_meta") or {}).get("antigravity") or {}).get("tier"))
    except (OSError, ValueError, AttributeError, subprocess.SubprocessError):
        return ""


def read(program: str, found: Subscription) -> None:
    code, out, err = run([program, "login", "--status"])
    reply = (out + err).lower()
    if any(text in reply for text in ("not signed in", "signed out", "not logged in")):
        found.login = "no"
        return
    if code or "signed in" not in reply:
        return
    found.login = "yes"
    with ThreadPoolExecutor(1) as pool:
        name = pool.submit(_read_plan, program)
        _, raw, _ = run([program, "usage", "--json"], 24)
        read_limits(json_object(raw), found)
        found.plan = found.plan or name.result()
    if not found.limits:
        found.problem = "failed"


__all__ = ["read", "read_limits"]
