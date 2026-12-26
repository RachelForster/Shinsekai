"""Claude Code reports per-prompt tokens alongside the conversation's cumulative USD total."""

from __future__ import annotations

import math
from decimal import Decimal

from ai.agent.backends.external.session import ExternalSession


def _amount(value: object) -> bool:
    return type(value) in (float, int) and 0 <= value < math.inf


def task_cost(session: ExternalSession, previous: object, total: object) -> float | None:
    """A missing baseline, interrupted prompt or reset leaves this task's cost unknown.

    The adapter consumes the old baseline before it submits a prompt. Only a
    new result can restore it, so an interrupted prompt cannot bill the next task.
    """
    if not _amount(total):
        return None
    session.state["cumulativeCostUSD"] = total
    session.save()
    if not _amount(previous) or total < previous:
        return None
    return float(Decimal(str(total)) - Decimal(str(previous)))
