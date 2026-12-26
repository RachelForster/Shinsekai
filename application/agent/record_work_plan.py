"""The step list the assistant keeps for the user while it works on a task.

A host tool without any effect: the call itself is the record. It lands in the
task's events like every host tool call, and the interface shows the latest list
(``entities/agent/events.ts``). Updating it never uses up a task's tool budget.
"""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from core.agent.external_agents import PLAN_TOOL as WORK_PLAN_TOOL
from sdk.agent import AgentHostToolCall, AgentHostToolResult, AgentTask
from application.agent.execute_host_tool import AgentHostTool

MAX_STEPS = 12


class WorkPlanStep(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    status: Literal["pending", "in_progress", "completed"]


class WorkPlanInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    steps: list[WorkPlanStep] = Field(min_length=1, max_length=MAX_STEPS)


class WorkPlanOutput(BaseModel):
    recorded: int


def _record(_task: AgentTask, call: AgentHostToolCall) -> AgentHostToolResult:
    steps = WorkPlanInput.model_validate(call.arguments).steps
    return AgentHostToolResult(call_id=call.call_id, ok=True, data={"recorded": len(steps)})


def work_plan_tool() -> AgentHostTool:
    return AgentHostTool.from_models(
        name=WORK_PLAN_TOOL,
        description=(
            "给用户看的工作步骤清单。每次都提交完整清单：title 是一句短话，status 是 pending、"
            "in_progress 或 completed，同一时间只有一步是 in_progress。只更新界面上的清单，不执行任何操作。"
        ),
        effect_kind="read",
        input_model=WorkPlanInput,
        output_model=WorkPlanOutput,
        execute=_record,
    )


__all__ = ["MAX_STEPS", "WORK_PLAN_TOOL", "work_plan_tool"]
