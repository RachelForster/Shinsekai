"""A step an installed agent's own settings want confirmed follows the permission level."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from application.agent.apply_approval_level import StepApprovals
from application.agent.confirm_external_step import AgentExternalStepChecks
from sdk.agent import EXTERNAL_STEP_TOOL, AgentNativeToolCheck, AgentNativeToolVerdict

TASK = SimpleNamespace(task_id="task-1", context=(), input=SimpleNamespace(text="look it up"))
CHECK = AgentNativeToolCheck(
    call_id="c1",
    tool_name=EXTERNAL_STEP_TOOL,
    arguments={"agent": "Claude Code", "tool": "mcp__web__fetch", "target": "https://example.com"},
)


class Checks(AgentExternalStepChecks):
    def __init__(self, level, answer=True, judge=None):
        self.approvals = StepApprovals(lambda: level, judge)
        self.answer, self.asked = answer, []

    def _confirm_with_user(self, task_id, message_key, params, question):
        self.asked.append((task_id, message_key, params))
        return self.answer


def _deny(reason):
    return AgentNativeToolVerdict(call_id="c1", allow=False, reason=reason)


@pytest.mark.parametrize(
    ("level", "answer", "judge", "allowed", "asked"),
    [
        ("full", False, None, True, False),
        ("auto", False, lambda step: True, True, False),
        ("auto", False, lambda step: False, False, True),
        ("manual", True, None, True, True),
        ("manual", False, None, False, True),
    ],
)
def test_the_level_decides_and_manual_asks_on_a_card(level, answer, judge, allowed, asked):
    checks = Checks(level, answer, judge)
    verdict = checks._check_external_step(TASK, CHECK, _deny)
    assert verdict.allow is allowed
    assert bool(checks.asked) is asked
    if asked:
        assert checks.asked[0] == (
            "task-1",
            "agent.confirm.externalStep",
            {"agent": "Claude Code", "tool": "mcp__web__fetch", "target": "https://example.com"},
        )
