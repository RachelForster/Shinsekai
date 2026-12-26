"""Deterministic host-side routing of new jobs. No prompt or account data goes to another model."""

from __future__ import annotations

import re
import time

from core.agent.executor_preferences import Choice, Inventory

_CODE = re.compile(
    r"代码|编程|重构|仓库|补丁|调试|测试|编译|修复|コード|リファクタ|テスト|実装|修正|"
    r"\b(?:code|coding|repo|debug|implement|refactor|tests?|pull request|build|bug|patch|git)\b",
    re.IGNORECASE,
)
_FREE = re.compile(r"(?:\bfree\b|免费|無料|trial)", re.IGNORECASE)


def _model_names(inventory: Inventory, choice: Choice) -> list[str]:
    if choice.model:
        rows = [row for row in inventory.models if choice.model == row.id or choice.model in row.variants.values()]
    else:
        rows = [row for row in inventory.models if row.default]
    names = [choice.model] if choice.model else []
    if len(rows) == 1:
        names.extend((rows[0].id, rows[0].name))
    return [_words(name) for name in names]


def _words(value: str) -> str:
    # A scope such as "Opus 4.7" can match "claude-opus-4-7", but not "octopus".
    return " " + " ".join(re.findall(r"[^\W_]+", value.casefold())) + " "


def remaining(inventory: Inventory, choice: Choice, now: float) -> float | None:
    """Use the binding constraint. A reset or unrelated model window cannot prove exhaustion."""
    names = _model_names(inventory, choice)
    usable = [
        window for window in inventory.limits
        if not window.reset or window.reset > now
    ]
    applicable = [
        w for w in usable
        if w.scope.strip().casefold() in ("", "all") or any(_words(w.scope) in name for name in names)
    ]
    if not applicable and not names and usable:
        # The tool chooses its own model. Do not promise availability on an exhausted one.
        applicable = usable
    if applicable:
        return min(100 - w.used for w in applicable)
    if inventory.credits is not None and inventory.credits <= 0 and not inventory.unlimited:
        return 0
    return None


def score(kind: str, task: str, *, project: bool, light: bool, inventory: Inventory, choice: Choice):
    coding = project or bool(_CODE.search(task))
    if kind == "builtin":
        return 75 if light or not coding else 36
    if not inventory.fresh():
        return None
    if kind == "dsh":
        # DSH advertises provider models through ACP, with no separate plan gate.
        if not inventory.models:
            return None
    elif inventory.login not in ("yes", "api"):
        return None
    # The registry resolved the user's advertised choice to the exact CLI variant.
    left = remaining(inventory, choice, time.time())
    if left == 0:
        return None
    # A subscription is useful only with evidence of access. Avoid guessing tier prices.
    coverage = 0
    if inventory.unlimited:
        coverage = 22
    elif inventory.plan and not _FREE.search(inventory.plan) and inventory.login != "api":
        coverage = 16
    elif inventory.credits:
        coverage = 6
    capacity = 0 if left is None else (left * 0.40 if left >= 15 else -25)
    return (40 if coding else 5) + coverage + capacity
