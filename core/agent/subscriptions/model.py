"""What a subscription query returns."""

from __future__ import annotations

import math
import time
from dataclasses import dataclass, field
from typing import Literal

SESSION_MINUTES = 300
WEEK_MINUTES = 10080
MONTH_MINUTES = 43200
"""A billing month, whatever its length; such a window resets on a day, not at a time."""


@dataclass(frozen=True)
class UsageLimit:
    """One quota window."""

    group: str
    """Models that share the quota, as the agent names them; empty when there is only one group."""
    minutes: int
    used: float
    """Percent used, 0 to 100."""
    resets_at: int | None = None
    scope: str = ""
    """``"all"`` or a model's name when a plan has several windows of one length."""

    def to_wire(self) -> dict:
        return {
            "group": self.group,
            "minutes": self.minutes,
            "used": self.used,
            "resetsAt": self.resets_at,
            "scope": self.scope,
        }


@dataclass(frozen=True)
class Balance:
    """Prepaid money left on the account."""

    currency: str
    """``CNY`` or ``USD``."""
    amount: str
    """A decimal number, as ``spent``."""
    spent: str = ""
    """All money spent so far; empty when the program does not tell."""

    def to_wire(self) -> dict:
        return {"currency": self.currency, "amount": self.amount, "spent": self.spent}


@dataclass
class Subscription:
    kind: str
    installed: bool = False
    login: Literal["yes", "no", "api", "unknown"] = "unknown"
    """``api``: signed in with an API key, so there is no plan."""
    plan: str = ""
    limits: list[UsageLimit] = field(default_factory=list)
    balances: list[Balance] = field(default_factory=list)
    credits: str = ""
    """Extra credits left: a number, or ``unlimited``."""
    version: str = ""
    problem: Literal["", "timeout", "failed"] = ""
    """Why something could not be read this time."""
    checked_at: int = field(default_factory=lambda: int(time.time()))

    def to_wire(self) -> dict:
        return {
            "kind": self.kind,
            "installed": self.installed,
            "login": self.login,
            "plan": self.plan,
            "limits": [limit.to_wire() for limit in self.limits],
            "balances": [item.to_wire() for item in self.balances],
            "credits": self.credits,
            "version": self.version,
            "problem": self.problem,
            "checkedAt": self.checked_at,
        }


def is_number(value: object) -> bool:
    return type(value) in (int, float) and math.isfinite(value)


def usage_limit(group: str, minutes: object, used: object, resets_at: object, scope: str = "") -> UsageLimit | None:
    """A window with sane numbers, or ``None``."""
    if not is_number(used) or not 0 <= used <= 100 or not is_number(minutes) or minutes <= 0:
        return None
    reset = int(resets_at) if is_number(resets_at) and resets_at > 0 else None
    return UsageLimit(group=group, minutes=int(minutes), used=round(used, 4), resets_at=reset, scope=scope)


__all__ = [
    "MONTH_MINUTES",
    "SESSION_MINUTES",
    "WEEK_MINUTES",
    "Balance",
    "Subscription",
    "UsageLimit",
    "is_number",
    "usage_limit",
]
