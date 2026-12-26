"""Offline quota routing with real admission, queue, IPC and completion handling."""

import sys

import pytest

from core.agent.executor_preferences import Choice, ExecutorSettings, Inventory
from core.agent.executor_quota import RETRY_SECONDS, QuotaBackoff, quota_fault
from core.agent.ipc import fault
from core.agent.route_executor import remaining
from core.agent.subscriptions import read as subscriptions
from sdk.agent import AgentDelegationRequest, AgentRequestError, AgentResult, AgentSession, AgentTaskCompletion
from test.unit.application.agent.test_executor_preferences import record, select
from test.unit.application.agent.test_executor_registry import (
    _FAKE_WORKER, _task, programs, start,  # noqa: F401
)
from test.unit.application.agent.test_runtime import ModelConfig

# Preserve the real IPC path, replacing only Pi's executable and paid inference.
_WORKER = """
from ai.agent.backends.pi import PiAgentBackend
from ai.agent.backends.pi_events import PiEventMapper
from core.agent.external_agents import executor_descriptor

async def init(self, config):
    self.config = config
    return executor_descriptor("builtin", config.backend_version)

async def run(self, session, task, host):
    events = PiEventMapper(task.attempt_id, {})
    if task.request.input.text == "blocked":
        events.stop_reason = "error"
        events.provider_error = "HTTP 402"
    else:
        events.summary = "builtin"
        events.stop_reason = "stop"
    yield events.event("task.completed", events.completion({}))

PiAgentBackend.initialize = init
PiAgentBackend.run = run
""" + _FAKE_WORKER


def send(owner, text, **options):
    return _task(owner, owner.delegate_task(
        "conversation", "branch", AgentDelegationRequest(task=text, effort="light", **options)
    ))


@pytest.fixture
def runtime(start, tmp_path):
    owner, _ = start(ModelConfig())
    owner._service._supervisor.command = (sys.executable, "-B", "-c", _WORKER)
    owner._setup.registry.prepare_runtime = lambda interrupted: sys.executable
    store = ExecutorSettings(tmp_path)
    record(store, used=5)
    return owner, store


def test_pi_quota_skips_next_auto_dispatch_and_manual_success_recovers(runtime):
    owner, _ = runtime
    failed = send(owner, "blocked")
    assert failed.error.code == "LIMIT_EXCEEDED"
    assert send(owner, "summarize").result.summary == "codex"
    assert send(owner, "manual", executor="builtin").result.summary == "builtin"
    assert send(owner, "summarize").result.summary == "builtin"


def test_exhausted_auto_never_downgrades_capabilities_or_ignores_exhaustion(runtime):
    owner, store = runtime
    assert send(owner, "blocked").error.code == "LIMIT_EXCEEDED"
    for capability in ("app_tools", "native_checks", None):
        if capability is None:
            record(store, used=100)
        with pytest.raises(AgentRequestError) as caught:
            send(owner, "summarize", requires=capability)
        assert caught.value.error.code == "LIMIT_EXCEEDED"
        assert caught.value.error.details["reason"] == "provider_quota"
    select(store, "builtin")
    assert send(owner, "retry").result.summary == "builtin"


def test_block_expires_without_charging_a_probe(runtime, monkeypatch):
    now = 100.0
    monkeypatch.setattr("core.agent.executor_quota.monotonic", lambda: now)
    owner, _ = runtime
    choose = owner._setup.registry.choose
    failed = send(owner, "blocked")
    assert failed.error.details["reason"] == "provider_quota"
    now += RETRY_SECONDS - 1
    assert choose("summarize", "light") == "codex"
    now += 1
    assert choose("summarize", "light") == "builtin"


def test_same_pi_model_on_another_slot_and_other_models_stay_available():
    limits = QuotaBackoff({
        "profileModels": {"quick": "small", "deep": "large", "basic": "small"},
        "profileKeys": {"quick": "slot-A", "deep": "slot-B", "basic": "slot-C"},
        "modelKeys": {"small": "slot-C", "large": "slot-B"},
    })
    small = limits.builtin("quick")
    failed = AgentTaskCompletion(status="failed", error=quota_fault("fixture").error)
    limits.observe(small, failed)
    assert limits.blocked(small)
    assert not limits.blocked(limits.builtin("deep"))
    assert not limits.blocked(limits.builtin("basic"))
    assert not limits.blocked(limits.builtin("quick", "large"))
    limits.observe(limits.builtin("quick", "large"), failed)
    assert limits.blocked(limits.builtin("deep"))
    limits.observe(limits.builtin("deep"), AgentTaskCompletion(status="succeeded", result=AgentResult(summary="ok")))
    assert limits.blocked(small)


def test_external_refusal_uses_session_variant_and_does_not_change_login(runtime):
    owner, store = runtime
    registry = owner._setup.registry
    store.record("codex", {"login": "yes", "plan": "Team", "limits": [{"used": 5}]}, [
        {"id": "one", "name": "One", "efforts": {"high": "High"}, "variants": {"high": "one-high"}},
        {"id": "two", "name": "Two"},
    ])
    first = {"codex": {"model": "one", "effort": "high"}}
    select(store, defaults=first)
    assert registry.choose("review code", "heavy") == "codex"
    task = send(owner, "start", executor="codex")
    session = AgentSession.model_validate(owner._service._session_record(task.session_id))
    assert session.executor_model == "one-high"
    select(store, defaults={"codex": {"model": "two"}})
    registry.record_attempt(session, AgentTaskCompletion(status="failed", error=quota_fault("fixture").error))
    assert registry.choose("review code", "heavy") == "codex"
    select(store, defaults=first)
    assert registry.choose("review code", "heavy") == "builtin"
    assert send(owner, "continue", continue_from=task.task_id).session_id == task.session_id
    assert registry.choose("review code", "heavy") == "codex"


@pytest.mark.parametrize("limit", ["maxTokens", "maxToolCalls", "wallTimeMs"])
def test_task_limits_do_not_block_a_provider(limit):
    limits = QuotaBackoff({})
    key = limits.builtin("quick", "small")
    error = fault("LIMIT_EXCEEDED", "local budget", details={"limit": limit}).error
    limits.observe(key, AgentTaskCompletion(status="failed", error=error))
    assert not limits.blocked(key)


def test_effective_default_and_window_scope():
    info = Inventory(
        limits=[{"used": 10}, {"scope": "Opus 4.7", "used": 100, "reset": 40}],
        models=[{"id": "claude-opus-4-7", "name": "Opus 4.7", "default": True}],
        credits=0,
    )
    assert remaining(info, Choice(), 39) == 0
    assert remaining(info, Choice(), 40) == 90
    assert remaining(info, Choice(model="octopus-4-7"), 39) == 90
    assert remaining(Inventory(unlimited=True, credits=0), Choice(), 39) is None


def test_group_limits_survive_discovery_and_only_restrict_the_matching_model(tmp_path, monkeypatch):
    def fake_status(kind, found):
        found.login = "yes"
        subscriptions.codex.read_limits({"rateLimitsByLimitId": {
            "alpha": {"primary": {"windowDurationMins": 300, "usedPercent": 100}},
            "beta": {"primary": {"windowDurationMins": 300, "usedPercent": 25}},
        }}, found)

    monkeypatch.setattr(subscriptions, "run", lambda *args: (0, "1.0.0", ""))
    monkeypatch.setattr(subscriptions.codex, "read", fake_status)
    monkeypatch.setattr(subscriptions, "discover", lambda *args: [
        {"id": "alpha-1", "name": "Alpha"}, {"id": "beta-1", "name": "Beta", "default": True}
    ])
    status, models = subscriptions.inspect_program("codex", "test-only")
    info = ExecutorSettings(tmp_path).record("codex", status, models)
    assert remaining(info, Choice(model="alpha-1"), 1) == 0
    assert remaining(info, Choice(), 1) == 75
    assert remaining(info, Choice(model="unknown"), 1) is None


def test_single_named_pool_and_explicit_shared_limits_still_apply(tmp_path):
    store = ExecutorSettings(tmp_path)
    info = store.record("codex", {"limits": [
        {"group": "Subscription", "used": 80}, {"group": "Subscription", "used": 30}
    ]}, [])
    assert remaining(info, Choice(model="beta"), 1) == 20
    info = store.record("codex", {"limits": [
        {"group": "Alpha", "used": 100, "scope": "all"}, {"group": "Beta", "used": 30}
    ]}, [])
    assert remaining(info, Choice(model="beta"), 1) == 0
