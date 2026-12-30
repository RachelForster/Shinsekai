"""Turn prompts that let the role tell the user about a delegated task.

Each prompt is one trusted catalog instruction followed by the task data as one JSON
object. Task results, questions and the original request are untrusted text from the
Agent and the user: they only ever pass through ``json.dumps`` in a ``TextSection``,
never through catalog formatting.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any

from ai.llm.template.core import I18nSection, PromptSpec, Section, TemplateContext, TextSection


@dataclass(frozen=True)
class AgentReportPromptContext(TemplateContext):
    """The task data of one report turn (``taskId``, ``request``, ``status``, ``summary``, ...)."""

    payload: Mapping[str, Any] = field(default_factory=dict)


def _payload(context: AgentReportPromptContext) -> str:
    return json.dumps(dict(context.payload), ensure_ascii=False)


def _report_builder(key: str) -> Callable[[], Section[AgentReportPromptContext]]:
    def build() -> Section[AgentReportPromptContext]:
        return Section(
            id=f"{key}.user",
            separator="\n",
            children=(
                I18nSection("instruction", key=key),
                TextSection("payload", text=_payload),
            ),
        )

    return build


def _spec(name: str) -> PromptSpec[AgentReportPromptContext, AgentReportPromptContext]:
    key = f"session.{name}"
    return PromptSpec(id=key, user_builder=_report_builder(key))


AGENT_REPORT_SHORT_SPEC = _spec("agent_report_short")
"""A short result: tell it in a sentence or two."""
AGENT_REPORT_LONG_SPEC = _spec("agent_report_long")
"""A long result or one with files: sum it up and point to the task card."""
AGENT_QUESTION_SPEC = _spec("agent_question")
"""A question the assistant asked: put it to the user, answer later with the tool."""
AGENT_CONFIRM_PENDING_SPEC = _spec("agent_confirm_pending")
"""An approval only the user can give: remind them of the task card."""


def _refusal(reason: str) -> PromptSpec[TemplateContext, TemplateContext]:
    key = f"session.agent_refused_{reason}"
    return PromptSpec(id=key, system_builder=lambda: I18nSection("instruction", key=key))


AGENT_REFUSED_SPECS: Mapping[str, PromptSpec[TemplateContext, TemplateContext]] = {
    "configuration_changed": _refusal("configuration_changed"),
    "queue_paused": _refusal("queue_paused"),
    "project_unavailable": _refusal("project_unavailable"),
    "continuation_unavailable": _refusal("continuation_unavailable"),
    "executor_capability": _refusal("executor_capability"),
    "executor_disabled": _refusal("executor_unavailable"),
    "executor_unavailable": _refusal("executor_unavailable"),
    "executor_unknown": _refusal("executor_unknown"),
    "report_turn": _refusal("report_turn"),
}
"""What to tell the user when the assistant refused a job, by the refusal's reason."""
AGENT_REFUSED_OTHER_SPEC = _refusal("other")

__all__ = [
    "AGENT_CONFIRM_PENDING_SPEC",
    "AGENT_QUESTION_SPEC",
    "AGENT_REFUSED_OTHER_SPEC",
    "AGENT_REFUSED_SPECS",
    "AGENT_REPORT_LONG_SPEC",
    "AGENT_REPORT_SHORT_SPEC",
    "AgentReportPromptContext",
]
