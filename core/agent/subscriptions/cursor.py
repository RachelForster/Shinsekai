"""Cursor: ``cursor-agent about`` for the plan and its ``/usage`` screen for the quota.

``/usage`` has no version for scripts, so it is opened in a hidden terminal. It calls no
model, and the folder Cursor writes to meanwhile is a temporary one.
"""

from __future__ import annotations

import re
import tempfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

from core.agent.external_agents import agent_environment
from core.agent.subscriptions.model import MONTH_MINUTES, Subscription, UsageLimit, usage_limit
from core.agent.subscriptions.plan_names import plan_name
from core.agent.subscriptions.programs import json_object, run
from core.agent.subscriptions.terminal import Terminal

_READY = r"Plan, search"
_ANSWER = r"On-Demand.*?cursor\.com/dashboard|not available|View usage settings|Not logged in|Failed"
_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
_ROWS = (("Included", "all"), ("Auto", "Auto"), ("API", "API"))


def _reset(screen: str, now: datetime) -> int | None:
    """``Resets Jan 19`` or ``Resets 1月19日``: a day in UTC, without its year."""
    match = re.search(r"Resets\s+(?:([A-Z][a-z]{2}) (\d{1,2})|(\d{1,2})月(\d{1,2})日)", screen)
    if not match:
        return None
    name, day, month, other_day = match.groups()
    try:
        number = _MONTHS.index(name) + 1 if name else int(month)
        year = now.year + (number < now.month)
        return int(datetime(year, number, int(day or other_day), tzinfo=timezone.utc).timestamp())
    except ValueError:
        return None


def usage_limits(screen: str, now: datetime) -> list[UsageLimit]:
    """The shares of the monthly plan on the ``/usage`` screen; none for plans billed by spending."""
    title = screen.rfind("Usage •")  # Earlier output holds the command list and older frames.
    if title < 0:
        return []
    screen = screen[title:]
    reset = _reset(screen, now)
    rows = []
    for label, scope in _ROWS:
        match = re.search(rf"\b{label}\s*<?(\d+(?:\.\d+)?)% used", screen)
        if match:
            rows.append(usage_limit("", MONTH_MINUTES, float(match[1]), reset, scope))
    return [row for row in rows if row]


def _usage_screen(program: str) -> str:
    with tempfile.TemporaryDirectory(prefix="cursor-usage-", ignore_cleanup_errors=True) as folder:
        project, data = Path(folder) / "project", Path(folder) / "data"
        project.mkdir()
        environment = agent_environment({"CURSOR_DATA_DIR": str(data), "NO_OPEN_BROWSER": "1"})
        command = [program, "--disable-auto-update", "--trust"]
        with Terminal(command, folder=project, environment=environment) as terminal:
            if terminal.wait_for(_READY, 20):
                terminal.type("/usage")
                terminal.wait_for(r"/usage\s*Show plan", 5)
                terminal.type("\r")
                terminal.wait_for(_ANSWER, 15)
            return terminal.text()


def read(program: str, found: Subscription) -> None:
    _, raw, _ = run([program, "status", "--format", "json"])
    signed_in = json_object(raw).get("isAuthenticated")
    found.login = "yes" if signed_in is True else "no" if signed_in is False else "unknown"
    if found.login != "yes":
        return
    with ThreadPoolExecutor(1) as pool:
        reading = pool.submit(_usage_screen, program)
        _, raw, _ = run([program, "about", "--format", "json"])
        found.plan = plan_name(json_object(raw).get("subscriptionTier"))
        screen = reading.result()
    found.limits = usage_limits(screen, datetime.now(timezone.utc))
    # Plans billed by spending have no shares to show.
    if not found.limits and "Usage •" not in screen and "not available" not in screen:
        found.problem = "failed"


__all__ = ["read", "usage_limits"]
