"""Blocked confirmations yield only to independent tasks on a separate worker."""

from __future__ import annotations

import pytest

from sdk.agent import AgentDelegationRequest, AgentInputAnswer, AgentRequestError
from test.unit.application.agent.gate_support import pending_request
from test.unit.application.agent.test_executor_registry import (
    _delegate, _task, programs, start,  # noqa: F401
)
from test.unit.application.agent.test_runtime import wait_for
from test.unit.application.agent.test_task_continuation import _config


def _pending(owner, executor, text="confirm", **kwargs):
    receipt = owner.delegate_task("conversation", "branch", AgentDelegationRequest(
        task=text, executor=executor, **kwargs
    ))
    with owner.access() as client:
        wait_for(lambda: client.get_task(receipt.task_id).status == "waiting_input", timeout=15)
    return receipt


def _answer(client, receipt, value):
    client.respond_input(receipt.task_id, AgentInputAnswer(
        input_request_id="local-question", value=value,
    ))


def test_confirmation_allows_other_program_but_serializes_same_program(start):
    owner, _ = start(_config())
    first = _pending(owner, "codex")
    blocked = _delegate(owner, "codex")
    other = _delegate(owner, "claude")
    assert _task(owner, other).status == "succeeded"
    with owner.access() as client:
        assert client.get_task(blocked.task_id).status == "queued"
        _answer(client, first, True)
    assert _task(owner, first).status == "succeeded"
    assert _task(owner, blocked).status == "succeeded"


def test_overlapping_project_waits_but_unrelated_project_can_run(start, tmp_path):
    parent = tmp_path / "parent"
    nested = parent / "nested"
    nested.mkdir(parents=True)
    other = tmp_path / "other"
    other.mkdir()
    owner, _ = start(_config(parent, nested, other))
    first = _pending(owner, "codex", project_dir=str(nested))
    blocked = _delegate(owner, "claude", project_dir=str(parent))
    separate = _delegate(owner, "claude", project_dir=str(other))
    assert _task(owner, separate).status == "succeeded"
    with owner.access() as client:
        assert client.get_task(blocked.task_id).status == "queued"
        client.cancel_task(first.task_id)
    assert _task(owner, first).status == "cancelled"
    assert _task(owner, blocked).status == "succeeded"


def test_two_workers_cannot_cross_answer_or_cancel_each_other(start):
    owner, _ = start(_config())
    first = _pending(owner, "codex", "wait")
    second = _pending(owner, "claude")
    with owner.access() as client:
        attempt = client.get_task(first.task_id).attempt_id
        secondary = owner._service._slots[1].supervisor
        with pytest.raises(AgentRequestError) as error:
            secondary.handler("host.input.request", {"taskId": first.task_id, "attemptId": attempt})
        assert error.value.error.code == "TOOL_DENIED"
        _answer(client, first, "yes")
        assert _task(owner, first).status == "succeeded"
        assert client.get_task(second.task_id).status == "waiting_input"
        client.cancel_task(second.task_id)
    assert _task(owner, second).status == "cancelled"
    wait_for(lambda: secondary.process is None)


def test_native_confirmation_cards_do_not_wait_behind_another_task(start):
    owner, _ = start(_config())
    first = _pending(owner, "codex", "native")
    second = _pending(owner, "claude", "native")
    with owner.access() as client:
        for receipt, allowed in ((second, True), (first, False)):
            card = pending_request(client, receipt.task_id)
            assert card["messageKey"] == "agent.confirm.externalStep"
            client.respond_input(receipt.task_id, AgentInputAnswer(
                input_request_id=card["inputRequestId"], value=allowed,
            ))
            assert _task(owner, receipt).status == "succeeded"
    assert not owner._service._confirm_queue


def test_shutdown_releases_both_waiting_workers(start):
    owner, _ = start(_config())
    _pending(owner, "codex")
    _pending(owner, "claude")
    slots = list(owner._service._slots)
    owner.close()
    assert len(slots) == 2
    assert all(slot.supervisor.process is None and not slot.thread.is_alive() for slot in slots)
