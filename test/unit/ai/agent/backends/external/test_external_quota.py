"""Only provider quota failures should take a model out of automatic dispatch."""

import pytest

from ai.agent.backends.external.claude_code import _result_fault
from ai.agent.backends.external.codex import CodexAdapter
from ai.agent.backends.external.dsh import DshAdapter
from ai.agent.backends.external.rpc import RpcError
from ai.agent.backends.pi_events import PiEventMapper

from acp_doubles import scripted
from external_agent_doubles import RecordingHost, collect, make_session, make_task


@pytest.mark.parametrize("code", [
    "usageLimitExceeded", "apiKeySpendLimitExceeded", "projectSpendLimitExceeded",
    "organizationSpendLimitExceeded", {"httpConnectionFailed": {"httpStatusCode": 402}},
])
def test_codex_reports_provider_exhaustion(code):
    _, error, _ = CodexAdapter()._outcome({
        "status": "failed", "error": {"codexErrorInfo": code, "message": "private details"}
    })
    assert error.code == "LIMIT_EXCEEDED"
    assert error.details == {"reason": "provider_quota"}
    assert "private" not in error.message


@pytest.mark.parametrize("code", ["contextWindowExceeded", "sessionBudgetExceeded", "rateLimitExceeded"])
def test_codex_context_local_budget_and_rate_are_not_billing(code):
    _, error, _ = CodexAdapter()._outcome({"status": "failed", "error": {"codexErrorInfo": code}})
    assert error.code == "LIMIT_EXCEEDED" and not error.details


def test_claude_credit_error_is_neither_login_nor_task_budget():
    failed = _result_fault({"is_error": True, "result": "Credit balance is too low"}, str)
    assert failed.error.details == {"reason": "provider_quota"}
    assert not _result_fault({"subtype": "error_max_budget_usd"}, str).error.details
    assert _result_fault({"is_error": True, "result": "Invalid API key"}, str).error.code == "AUTH_REQUIRED"


@pytest.mark.parametrize("kind", ["antigravity", "dsh"])
def test_acp_provider_status_is_sanitized(tmp_path, run_async, kind):
    scenario = {"prompt_error": {"code": -32603, "data": {"httpStatusCode": 402}, "message": "private error"}}
    adapter, _ = scripted(tmp_path, DshAdapter, **scenario) if kind == "dsh" else scripted(tmp_path, **scenario)
    result = run_async(collect(adapter, make_session(tmp_path, kind), make_task(), RecordingHost()))[-1].payload
    assert result.error.code == "LIMIT_EXCEEDED"
    assert result.error.details == {"reason": "provider_quota"}
    assert "private" not in result.error.message


@pytest.mark.parametrize("message", [
    "HTTP 402 Payment Required", "Error code: 402", '{"error":{"code":402}}',
    "RESOURCE_EXHAUSTED", "insufficient_quota", "insufficient_balance",
])
def test_billing_errors_in_provider_messages(message):
    assert RpcError(-32603, message).quota_refused()


def test_unrelated_numbers_and_timeouts_are_not_billing():
    assert not RpcError(-32603, "worker timed out after 402 seconds").quota_refused()
    assert not RpcError(429, "Too many requests").quota_refused()
    events = PiEventMapper("attempt", {})
    events.stop_reason = "error"
    events.provider_error = "at line 402"
    assert not events.completion({}).error.details
