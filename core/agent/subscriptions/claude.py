"""Claude Code: ``claude auth status`` and its own ``/usage`` command.

``claude -p /usage`` is answered by Claude Code itself: no model call and no saved
session. Plans differ in their limits (some have no 5-hour window, some a weekly one
per model), so only the windows in the reply count. The numeric usage report is used
when the reply has one, otherwise the known lines of its text.
"""

from __future__ import annotations

import re
import time
from datetime import datetime, timedelta, tzinfo
from zoneinfo import ZoneInfo

from core.agent.subscriptions.model import SESSION_MINUTES, WEEK_MINUTES, Subscription, UsageLimit, usage_limit
from core.agent.subscriptions.plan_names import claude_plan, plan_name
from core.agent.subscriptions.programs import json_object, run

_LINE = re.compile(r"^Current (?:session|week \(([^()\n]+)\)): (\d{1,3}(?:\.\d+)?)% used\b(.*)$", re.M)
_RESET = re.compile(r"\bresets (?:([A-Z][a-z]{2}) (\d{1,2}), )?(\d{1,2})(?::(\d{2}))?(am|pm) \(([\w/+\-]+)\)")
_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
_USAGE = (
    "-p", "--safe-mode", "--strict-mcp-config", "--tools", "", "--no-session-persistence",
    "--verbose", "--output-format", "stream-json", "--", "/usage",
)  # fmt: skip
_TRIES = 2
"""Now and then one reply comes without the limits."""


def _zone(name: str, now: float) -> tzinfo | None:
    try:
        return ZoneInfo(name)
    except (KeyError, ValueError, OSError):  # No time zone data: Claude prints this computer's zone.
        return datetime.fromtimestamp(now).astimezone().tzinfo


def reset_time(text: str, now: float) -> int | None:
    """Unix time of ``resets Dec 22, 3am (Asia/Tokyo)``; the year is not printed."""
    match = _RESET.search(text)
    if not match:
        return None
    month, day, hour, minute, half, zone = match.groups()
    try:
        here = datetime.fromtimestamp(now, _zone(zone, now))
        clock = {
            "hour": int(hour) % 12 + (12 if half == "pm" else 0),
            "minute": int(minute or 0),
            "second": 0,
            "microsecond": 0,
        }
        if month:
            number = _MONTHS.index(month) + 1
            # 31 December and 1 January can be on either side of the check.
            year = here.year + (here.month == 12 and number == 1) - (here.month == 1 and number == 12)
            moment = here.replace(year=year, month=number, day=int(day), **clock)
        else:
            moment = here.replace(**clock)
            if moment <= here:
                moment += timedelta(days=1)
    except (ValueError, OSError):
        return None
    stamp = int(moment.timestamp())
    # A limit never resets further away than its week.
    return stamp if abs(stamp - now) <= (WEEK_MINUTES + 1440) * 60 else None


def _scope(name: object) -> str:
    return "all" if name == "all models" else plan_name(name).removesuffix(" only")


def _from_text(text: str, now: float) -> list[UsageLimit | None]:
    return [
        usage_limit("", WEEK_MINUTES if week else SESSION_MINUTES, float(used), reset_time(rest, now), _scope(week))
        for week, used, rest in _LINE.findall(text)
    ]


def _from_report(entries: list) -> list[UsageLimit | None]:
    rows = []
    for entry in entries:
        model = (entry.get("scope") or {}).get("model") or {}
        names = {"session": "", "weekly_all": "all", "weekly_scoped": _scope(model.get("display_name"))}
        scope = names.get(entry.get("kind"))
        if scope is None or (entry["kind"] == "weekly_scoped" and not scope):
            continue
        try:
            reset = datetime.fromisoformat(entry["resets_at"].replace("Z", "+00:00")).timestamp()
        except (KeyError, AttributeError, ValueError, OSError):
            reset = None
        minutes = SESSION_MINUTES if entry["kind"] == "session" else WEEK_MINUTES
        rows.append(usage_limit("", minutes, entry.get("percent"), reset, scope))
    return rows


def usage_limits(stream: str, now: float) -> list[UsageLimit]:
    """The limits in the output of ``/usage``; none when a model answered instead."""
    entries: list = []
    reply: dict = {}
    for line in stream.splitlines():
        item = json_object(line)
        if item.get("usage_report"):
            entries = (item["usage_report"].get("rate_limits") or {}).get("limits") or []
        elif item.get("type") == "result":
            reply = item
    if reply.get("local_command") != "usage" or reply.get("is_error"):
        return []
    rows = _from_report(entries) or _from_text(str(reply.get("result") or ""), now)
    return [row for row in rows if row]


def read(program: str, found: Subscription) -> None:
    _, raw, _ = run([program, "auth", "status"])
    status = json_object(raw)
    signed_in = status.get("loggedIn")
    if signed_in is not True:
        found.login = "no" if signed_in is False else "unknown"
        return
    if status.get("authMethod") != "claude.ai":
        found.login = "api"
        return
    found.login = "yes"
    found.plan = claude_plan(status.get("subscriptionType"), status.get("planTier"))
    if not found.version.startswith("2."):
        return  # An older one would send "/usage" to the model.
    for _ in range(_TRIES):
        _, raw, _ = run([program, *_USAGE], 25)
        found.limits = usage_limits(raw, time.time())
        if found.limits:
            return
    found.problem = "failed"


__all__ = ["read", "reset_time", "usage_limits"]
