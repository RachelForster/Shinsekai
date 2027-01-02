"""The runtime's role delegation entry: credentials fix the chat's scope."""

from __future__ import annotations

import pytest

from application.agent.delegation.delegate_task import DelegationCredentials, DelegationGrant
from application.agent.runtime import AgentRuntime
from sdk.agent import AgentDelegationRequest, AgentRequestError
from test.unit.application.agent.test_runtime import ModelConfig, mock_setup, wait_for


@pytest.fixture
def runtime(tmp_path):
    owner = AgentRuntime(ModelConfig(), tmp_path, prepare=mock_setup)
    owner.start()
    wait_for(lambda: owner.snapshot()["status"] == "ready")
    yield owner
    owner.close()


def test_credentials_are_random_replaced_per_branch_and_kept_only_as_digests():
    credentials = DelegationCredentials()
    first = credentials.issue("chat-1", "main")
    assert credentials.verify(first) == DelegationGrant("chat-1", "main")
    second = credentials.issue("chat-1", "main")
    assert second != first and credentials.verify(first) is None
    other = credentials.issue("chat-2", "main")
    assert credentials.verify(other) == DelegationGrant("chat-2", "main")
    assert first not in repr(vars(credentials)) and second not in repr(vars(credentials))
    credentials.revoke(second)
    for token in (second, "", None, 7, "x" * 600):
        assert credentials.verify(token) is None


def test_role_chat_works_only_inside_its_granted_branch(runtime, tmp_path):
    delegations = runtime.delegations
    token = delegations.issue_credential("chat-1", "main")
    grant = delegations.verify(token)
    receipt = delegations.submit(grant, AgentDelegationRequest(task="Summarize.", request_id="r1"))
    task = wait_for(lambda: (item := delegations.get(grant, receipt.task_id)).status.is_terminal and item)
    assert task.status == "succeeded" and task.origin.conversation_id == "chat-1"
    assert [item.task.task_id for item in delegations.list(grant).tasks] == [receipt.task_id]
    report = wait_for(lambda: delegations.read_deliveries(grant))[0]
    delegations.ack(grant, report.delivery_id)
    assert delegations.read_deliveries(grant) == ()

    other = delegations.verify(delegations.issue_credential("chat-1", "side"))
    with pytest.raises(AgentRequestError) as failure:
        delegations.get(other, receipt.task_id)
    assert failure.value.error.code == "AUTH_REQUIRED"
    assert delegations.list(other).tasks == ()
    with runtime.access() as admin:  # The user's panel still sees the role's job.
        assert admin.get_task(receipt.task_id).origin.kind == "roleplay"

    assert delegations.invalidate("chat-1", "main", reason="cleared") == 0
    assert delegations.list(grant).tasks == ()  # The closed context's jobs are gone.
    database = (tmp_path / "agent.sqlite").read_bytes()
    assert token.encode() not in database


def test_delegation_waits_for_a_ready_runtime(tmp_path):
    idle = AgentRuntime(ModelConfig(), tmp_path, prepare=mock_setup)
    grant = DelegationGrant("chat-1", "main")
    with pytest.raises(AgentRequestError) as failure:
        idle.delegations.submit(grant, AgentDelegationRequest(task="x"))
    assert failure.value.error.code == "BACKEND_UNAVAILABLE"
    idle.close()
