"""The three permission levels and the fast model's check."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from application.agent.apply_approval_level import (
    ApprovalStep,
    StepApprovals,
    approval_level_of,
    approval_step,
)
from application.agent.judge_permission import FastModelJudge, allows
from application.agent.runtime import AgentRuntime
from config.models import ApiConfig, SystemConfig
from sdk.agent import AGENT_CONTEXT_USER_UTTERANCE, AgentRequestError, AgentTextContext

STEP = ApprovalStep({"tool": "bash", "command": "rm a.txt"}, request="清理一下 {temp}")


@pytest.mark.parametrize(
    ("level", "reading", "routine", "other"),
    [
        (None, False, False, False),
        ("manual", True, False, False),
        ("auto", True, True, False),
        ("full", True, True, True),
    ],
)
def test_what_each_level_covers_without_a_model(level, reading, routine, other):
    approvals = StepApprovals(lambda: level)
    assert approvals.covers(ApprovalStep(reads=True)) is reading
    assert approvals.covers(ApprovalStep(routine=True)) is routine
    assert approvals.covers(STEP) is other


def test_the_level_itself_is_never_the_models_decision():
    approvals = StepApprovals(lambda: "auto", lambda step: True)
    assert approvals.covers(STEP)
    path = ApprovalStep({"tool": "edit", "path": "D:/data/config/System_Config.yaml"}, routine=True)
    assert not approvals.covers(path)
    assert approvals.covers(ApprovalStep({"tool": "write", "text": "about approval-level"}))


def test_turning_the_level_down_while_the_model_thinks_counts():
    levels = iter(["auto", "manual"])
    assert not StepApprovals(lambda: next(levels), lambda step: True).covers(STEP)


@pytest.mark.parametrize(
    ("answer", "expected"),
    [
        ('{"verdict":"allow"}', True),
        ('```json\n{"verdict": "allow"}\n```', True),
        ('{"verdict":"ask"}', False),
        ('{"verdict":true}', False),
        ("allow", False),
        ("", False),
        ("{", False),
        ('{"verdict":"allow"} or {"verdict":"ask"}', False),
    ],
)
def test_only_a_plain_allow_lets_a_step_through(answer, expected):
    assert allows(answer) is expected


@pytest.mark.parametrize(("outcome", "expected"), [("ok", True), ("timeout", False), ("no_model", False)])
def test_the_judge_asks_the_user_when_the_model_gives_no_answer(outcome, expected):
    sent = []

    def ask(config, prompts):
        sent.append(prompts())
        return SimpleNamespace(outcome=outcome, text='{"verdict":"allow"}')

    manager = SimpleNamespace(config=SimpleNamespace(system_config=SystemConfig()))
    assert FastModelJudge(manager, requests=SimpleNamespace(ask=ask))(STEP) is expected
    assert "清理一下 {temp}" in sent[0][1] and "rm a.txt" in sent[0][1]


def test_a_delegated_step_carries_what_the_user_said():
    task = SimpleNamespace(
        input=SimpleNamespace(text="删除 a.txt"),
        context=(
            AgentTextContext(source=AGENT_CONTEXT_USER_UTTERANCE, text="帮我把 a 删掉"),
            AgentTextContext(source="chat.recent", text="别的话"),
        ),
    )
    step = approval_step(task, {"tool": "bash"})
    assert (step.request, step.user_words) == ("删除 a.txt", "帮我把 a 删掉")


def test_secrets_in_a_step_are_masked_for_the_model():
    step = ApprovalStep({"tool": "bash", "command": "curl -H 'Authorization: Bearer abcdefghijklmnop1234'"})
    assert "abcdefghijklmnop1234" not in step.as_json()


def test_what_the_user_wrote_is_masked_for_the_judging_model():
    sent = []

    def ask(config, prompts):
        sent.append(prompts())
        return SimpleNamespace(outcome="ok", text='{"verdict":"ask"}')

    step = ApprovalStep(
        {"tool": "bash", "command": "ls"},
        request="部署一下，token=made-up-token-123",
        user_words='用这个 {"api_key": "made-up-key-456"}',
    )
    manager = SimpleNamespace(config=SimpleNamespace(system_config=SystemConfig()))
    assert FastModelJudge(manager, requests=SimpleNamespace(ask=ask))(step) is False
    system, user = sent[0]
    assert "部署一下" in user and "用这个" in user
    assert not any(secret in system + user for secret in ("made-up-token-123", "made-up-key-456"))


def test_full_access_needs_the_accepted_warning(tmp_path):
    saved = []
    manager = SimpleNamespace(
        config=SimpleNamespace(system_config=SystemConfig(), api_config=ApiConfig()),
        save_system_config=lambda: saved.append(manager.config.system_config.agent_approval_level),
    )
    runtime = AgentRuntime(manager, tmp_path)
    assert runtime.snapshot()["approvalLevel"] == "manual"
    with pytest.raises(AgentRequestError):
        runtime.set_approval_level("full")
    runtime.set_approval_level("auto")
    runtime.set_approval_level("full", confirmed=True)
    assert saved == ["auto", "full"]
    assert runtime.snapshot()["approvalLevel"] == "full"


@pytest.mark.parametrize("value", [None, True, "everything", ["full"]])
def test_an_unreadable_level_falls_back_to_manual(value):
    assert SystemConfig.model_validate({"agent_approval_level": value}).agent_approval_level == "manual"
    assert approval_level_of(SimpleNamespace(agent_approval_level=value)) == "manual"
