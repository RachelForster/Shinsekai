"""Real queue with local, non-billable worker doubles and disposable settings."""

import json
import time
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from core.agent.executor_preferences import Choice, ExecutorSettings, Inventory
from core.agent.route_executor import remaining
from sdk.agent import AgentRequestError
from test.unit.application.agent.test_executor_registry import (
    _delegate, _task, programs, start,  # noqa: F401
)
from test.unit.application.agent.test_runtime import ModelConfig

MODELS = [{"id": "from-installed-cli", "name": "Installed", "efforts": {"special": "More"}}]
CHOICE = {"model": "from-installed-cli", "effort": "special"}


def record(store, kind="codex", used=20, plan="Subscription", **extra):
    status = dict(login="yes", plan=plan, limits=[{"used": used}], version="fixture")
    store.record(kind, {**status, **extra}, MODELS)


def select(store, primary="auto", defaults=None):
    view = store.save({"primary": primary, "defaults": defaults or {}}, store.preferences.revision)
    assert "error" not in view
    return view


def test_setting_checks_real_model_effort_and_concurrent_revision(tmp_path):
    first, other = ExecutorSettings(tmp_path), ExecutorSettings(tmp_path)
    record(first)
    revision = first.preferences.revision
    for choice in ({**CHOICE, "model": "made-up"}, {**CHOICE, "effort": "made-up"}):
        assert "error" in first.save({"defaults": {"codex": choice}}, revision)
    select(first, "codex", {"codex": CHOICE})
    assert other.save({"primary":"auto"}, revision) == {"error":"conflict"}
    assert other.preferences.get().defaults["codex"].effort == "special"
    for unknown in ({"primary": "unregistered"}, {"defaults": {"unregistered": {}}}):
        with pytest.raises(ValidationError):
            first.save(unknown, first.preferences.revision)
    with pytest.raises(ValidationError):
        Choice(model="--settings")


def test_saved_file_loads_and_an_unknown_executor_only_drops_its_own_entry(start, tmp_path):
    saved = {"primary": "codex", "defaults": {"codex": CHOICE, "claude": {"model": "", "effort": ""}}}
    file = tmp_path / "executors" / "preferences.json"
    file.parent.mkdir(parents=True)
    file.write_text(json.dumps(saved, indent=2) + "\n", encoding="utf-8")
    store = ExecutorSettings(tmp_path)
    assert store.read()["settings"] == saved
    foreign = {"primary": "gone", "defaults": {"gone": {"model": "m", "speed": 1}, **saved["defaults"]}}
    file.write_text(json.dumps(foreign), encoding="utf-8")
    view = store.read()
    assert view["settings"] == {**saved, "primary": "auto"}
    assert json.loads(file.read_text(encoding="utf-8")) == foreign
    owner, _ = start(ModelConfig())
    assert owner._service.executor_registry.choose("look up a word", "light") == "builtin"
    record(store)
    assert store.save({**view["settings"], "primary": "claude"}, view["revision"])["settings"] == {
        **saved, "primary": "claude",
    }


def test_precedence_and_continuation_snapshot(start, tmp_path):
    store = ExecutorSettings(tmp_path)
    record(store)
    select(store, "codex", {"codex": CHOICE})
    owner, _ = start(ModelConfig())
    first = _task(owner, _delegate(owner, None))
    assert first.status == "succeeded" and first.result.summary == "codex"
    prior = owner._service._session_record(first.session_id)
    assert (prior["executorModel"], prior["reasoningEffort"]) == ("from-installed-cli", "special")
    override = _task(owner, _delegate(owner, "claude"))
    assert override.result.summary == "claude"
    assert "executorModel" not in owner._service._session_record(override.session_id)
    select(store, "claude")
    followup = _task(owner, _delegate(owner, None, continue_from=first.task_id))
    assert followup.session_id == first.session_id and followup.result.summary == "codex"
    assert _task(owner, _delegate(owner, None)).result.summary == "claude"


def test_never_switch_on_missing_primary_or_unavailable_model(start, tmp_path):
    owner, _ = start(ModelConfig())
    store = ExecutorSettings(tmp_path)
    select(store, "antigravity")
    with pytest.raises(AgentRequestError) as caught:
        _delegate(owner, None)
    assert caught.value.error.code == "BACKEND_UNAVAILABLE"
    record(store)
    select(store, "codex", {"codex": CHOICE})
    store.record("codex", {"login": "yes", "version": "new"}, [])
    with pytest.raises(AgentRequestError) as caught:
        _delegate(owner, None)
    assert caught.value.error.details["reason"] == "executor_model"


def test_automatic_uses_task_plan_and_real_headroom(start, tmp_path):
    owner, _ = start(ModelConfig())
    store = ExecutorSettings(tmp_path)
    choose = owner._service.executor_registry.choose
    args = ("review this code", "heavy")
    assert choose(*args) == "builtin"
    record(store, "claude", used=25, plan="Free")
    record(store, "codex", used=25, plan="Team")
    assert choose(*args) == "codex"
    assert choose(*args, requires="app_tools") == "builtin"
    assert choose("look up a word", "light") == "builtin"
    record(store, "codex", used=99)
    assert choose(*args) == "claude"
    record(store, "claude", used=100)
    assert choose(*args) == "builtin"
    record(store, "cursor", checked=int(time.time()) - 5000)
    record(store, "dsh", login="unknown", plan="", limits=[])
    assert choose(*args) == "dsh"
    record(store, "dsh", login="unknown", plan="", limits=[], credits="0")
    record(store, "claude", login="no")
    assert choose(*args) == "builtin"
    record(store, "cursor", used=15)
    assert choose(*args) == "cursor"


def test_limit_reset_and_model_scopes():
    entry = Inventory(limits=[{"used": 100, "reset": 3}, {"used": 100, "scope": "other"},
                              {"used": 27, "scope": "all"}, {"used": 80, "scope": "opus"}])
    assert remaining(entry, Choice(model="opus"), 5) == 20
    assert remaining(entry, Choice(model="new"), 5) == 73
    assert remaining(Inventory(credits=0), Choice(), 5) == 0
    assert remaining(Inventory(), Choice(), 5) is None


def test_runtime_endpoint_and_worker_share_one_copy(start, tmp_path):
    owner, _ = start(ModelConfig())
    view = owner.executor_options()
    assert view["settings"]["primary"] == "auto"
    assert view["catalogs"]["builtin"]["models"]
    record(ExecutorSettings(tmp_path))
    payload = SimpleNamespace(settings={"primary": "codex", "defaults": {"codex": CHOICE}},
                              revision=view["revision"])
    result = owner.executor_options(payload=payload)
    assert result["settings"]["defaults"]["codex"] == CHOICE
    assert ExecutorSettings(tmp_path).preferences.get().primary == "codex"
