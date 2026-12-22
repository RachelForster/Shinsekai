"""The user's permission level, applied to a step that would otherwise need a yes.

- ``manual``: the assistant only reads. Whatever writes, runs or sends asks.
- ``auto``: routine steps run; every other step goes to the fast model
  (``judge_permission``), and what it does not let through is asked of the user.
- ``full``: everything runs. The user accepted a warning before turning it on.

Reading needs no yes at any level. What is refused outright (files with keys,
paths that cannot be resolved, a task's own limits) stays refused at every
level: those checks run before this one. A service without a level asks for
everything the permission policy wants confirmed.

A step that would change the level itself is always the user's own decision.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import dataclass, field

from config.models.system_settings import AGENT_APPROVAL_LEVELS, AgentApprovalLevel
from sdk.agent import AGENT_CONTEXT_USER_UTTERANCE, AgentTask, AgentTextContext
from sdk.logging.redaction import redact_text

StepJudge = Callable[["ApprovalStep"], bool]
"""``judge(step) -> True`` when the fast model lets the step through."""

# Where the level is kept and changed.
_OWN_LEVEL = ("system_config.yaml", "agent_approval_level", "approval-level")
_TEXT_LIMIT = 2000


@dataclass(frozen=True)
class ApprovalStep:
    """One step about to happen, as the level (and the fast model) judges it."""

    details: dict = field(default_factory=dict)
    """What the step does, in plain values: tool, command, path, effects. ``text`` is
    what it writes; the other entries say where and how."""
    reads: bool = False
    """It changes nothing."""
    routine: bool = False
    """The host's own rules know it as safe."""
    request: str = ""
    """The job the step belongs to."""
    user_words: str = ""

    def as_json(self) -> str:
        """The details for the model: secrets masked, long texts cut."""
        shown = {
            key: redact_text(value)[:_TEXT_LIMIT] if isinstance(value, str) else value
            for key, value in self.details.items()
        }
        return json.dumps(shown, ensure_ascii=False)

    def changes_own_level(self) -> bool:
        names = {key: value for key, value in self.details.items() if key != "text"}
        text = json.dumps(names, ensure_ascii=False).casefold()
        return any(name in text for name in _OWN_LEVEL)


def approval_level_of(system_config: object) -> AgentApprovalLevel:
    level = getattr(system_config, "agent_approval_level", None)
    return level if level in AGENT_APPROVAL_LEVELS else "manual"


def approval_step(
    task: AgentTask, details: dict, *, reads: bool = False, routine: bool = False
) -> ApprovalStep:
    """A step of ``task`` for the permission level, with the job it belongs to."""
    words = [
        item.text
        for item in task.context
        if item.source == AGENT_CONTEXT_USER_UTTERANCE and isinstance(item, AgentTextContext)
    ]
    return ApprovalStep(
        details, reads=reads, routine=routine, request=task.input.text, user_words="\n".join(words)
    )


class StepApprovals:
    """Reads the level for every decision, so a change counts from the next step."""

    def __init__(
        self,
        level: Callable[[], AgentApprovalLevel | None] = lambda: None,
        judge: StepJudge | None = None,
    ) -> None:
        self._level, self._judge = level, judge

    def every_write_asks(self) -> bool:
        """Also the writes the permission policy allows, such as new files."""
        return self._level() == "manual"

    def covers(self, step: ApprovalStep) -> bool:
        """Whether the step may run without asking. May wait for the model."""
        level = self._level()
        if level is None:
            return False
        if step.reads or level == "full":
            return True
        if level != "auto" or step.changes_own_level():
            return False
        if step.routine:
            return True
        return (
            self._judge is not None
            and self._judge(step)
            and self._level() in ("auto", "full")  # Turned down while the model thought.
        )


__all__ = [
    "ApprovalStep",
    "StepApprovals",
    "StepJudge",
    "approval_level_of",
    "approval_step",
]
