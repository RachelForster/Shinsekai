"""The supported options come from the CLI. No fixture here is a real model name."""

import asyncio
from types import SimpleNamespace

import pytest

from ai.agent.backends.external.model_options import apply_acp, cli_args, codex_defaults, verify_claude
from core.agent.executor_catalog import acp_catalog, claude_catalog, codex_catalog, pi_catalog, variant_catalog
from core.agent.executor_preferences import Choice, Inventory
from sdk.agent import AgentRequestError


def selected(model, effort=None):
    return SimpleNamespace(executor_model=model, reasoning_effort=effort)


def test_dynamic_efforts_do_not_cross_models_and_unknown_values_fail():
    init = {"models": [
        {"value": "local-A", "supportedEffortLevels": ["custom", "more"]},
        {"value": "local-B", "supportsEffort": False, "supportedEffortLevels": ["more"]},
        {"value": "missing", "available": False},
    ]}
    options = claude_catalog(init)
    assert len(options) == 2 and options[1]["efforts"] == {}
    verify_claude(selected("local-A", "more"), init)
    assert cli_args(selected("local-A", "custom")) == ["--model", "local-A", "--effort", "custom"]
    with pytest.raises(AgentRequestError):
        verify_claude(selected("local-B", "more"), init)
    with pytest.raises(AgentRequestError):
        cli_args(selected("--config"))
    assert not cli_args(selected(None))


def test_codex_pagination_and_plan_changes():
    visible = {"model": "other-id", "supportedReasoningEfforts": [{"reasoningEffort": "novel"}]}
    assert not codex_catalog({"data": [{**visible, "hidden":True}]})
    async def call(method, params, timeout):
        assert method == "model/list" and params["includeHidden"] is False
        return {"data": [visible]} if params["cursor"] else {"data": [], "nextCursor":"second"}
    assert asyncio.run(codex_defaults(call, selected("other-id","novel"))) == {"model":"other-id"}
    with pytest.raises(AgentRequestError):
        asyncio.run(codex_defaults(call, selected("removed-id")))


def test_qualified_models_keep_the_exact_selection():
    groups = variant_catalog("v23-a\tV23 (A)\nv23-boost\tV23 (Boost)\nplain\tPlain", "antigravity")
    catalog = Inventory(models=groups)
    assert catalog.resolve(Choice(model="v23",effort="boost")) == Choice(model="v23-boost")
    assert catalog.resolve(Choice(model="v23")) is None
    assert catalog.resolve(Choice(model="v23",effort="unsupported")) is None
    assert catalog.resolve(Choice(model="plain")) == Choice(model="plain")
    separate = variant_catalog("duo-neon\tDuo (Neon)\nduo\tDuo (Carbon)", "antigravity")
    assert {row["id"]: (row["name"], row["efforts"]) for row in separate} == {
        "duo-neon": ("Duo (Neon)", {}), "duo": ("Duo (Carbon)", {}),
    }
    levels = Inventory(models=variant_catalog("duo-neon\tDuo (Neon)\nduo\tDuo", "antigravity"))
    assert levels.resolve(Choice(model="duo")) == Choice(model="duo")
    assert levels.resolve(Choice(model="duo", effort="neon")) == Choice(model="duo-neon")
    options = variant_catalog("m[effort=next] - M Next\nm[effort=big] - M Big", "cursor")
    native = Inventory(models=options).resolve(Choice(model="m",effort="next"))
    assert cli_args(selected(native.model),cursor=True) == ["--model","m[effort=next]"]


def test_pi_only_lists_bound_models_without_configuration_data():
    rows=pi_catalog({"config:one":{"id":"local","baseUrl":"private","reasoning":True,
                                  "thinkingLevelMap":{"extra":"plus"}},
                     "external:one":{"id":"not-hosted"}})
    assert len(rows)==1 and rows[0]["efforts"] == {"extra":"plus"}
    assert "private" not in str(rows)


def test_acp_respects_the_selected_models_new_effort_options():
    model = {"id":"model","category":"model","currentValue":"a","options":[
        {"group":"provider","options":[{"value":"a","name":"A"},{"value":"b","name":"B"}]}
    ]}
    level = {"id":"reasoning_effort","category":"thought_level","currentValue":"a-only",
             "options":[{"value":"a-only","name":"A only"}]}
    reply = {"configOptions":[model,level]}
    assert len(acp_catalog(reply))==2
    calls=[]
    class Channel:
        async def request(self, method, params, timeout):
            calls.append(params["value"])
            updated = {**level,"options":[{"value":"b-only"},{"value":"b-other"}],
                       "currentValue":"b-only" if params["configId"]=="model" else params["value"]}
            return {"configOptions":[{**model,"currentValue":"b"},updated]}
    asyncio.run(apply_acp(Channel(),"session",reply,selected("b","b-other")))
    assert calls == ["b","b-other"]
    with pytest.raises(AgentRequestError):
        asyncio.run(apply_acp(Channel(),"session",reply,selected("b","a-only")))
