"""The assistant's step list: every profile may keep it, and it costs no tool budget."""

import pytest
from pydantic import ValidationError

from application.agent.record_work_plan import WORK_PLAN_TOOL, WorkPlanInput, work_plan_tool
from application.agent.runtime import AgentRuntime
from sdk.agent import AgentHostToolCall


def test_the_list_is_recorded_without_effects():
    steps = [{"title": "看日志", "status": "completed"}, {"title": "写结论", "status": "in_progress"}]
    result = work_plan_tool().execute(
        None, AgentHostToolCall(call_id="one", name=WORK_PLAN_TOOL, arguments={"steps": steps})
    )
    assert result.ok and result.data == {"recorded": 2} and not result.effects
    for wrong in ([], [{"title": " ", "status": "pending"}], [{"title": "x", "status": "done"}]):
        with pytest.raises(ValidationError):
            WorkPlanInput.model_validate({"steps": wrong})


def test_every_profile_offers_the_list(tmp_path):
    runtime = AgentRuntime(object(), tmp_path)
    assert all(WORK_PLAN_TOOL in profile.tool_names for profile in runtime._profiles)
