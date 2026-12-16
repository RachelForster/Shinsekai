"""Declared tool effects decide whether one call needs the user's yes."""

from __future__ import annotations

import pytest

from core.agent.permissions.tool_effect_declarations import host_tool_effects, invoked_plugin_tool
from core.agent.permissions.tool_effects import (
    OperationEffects,
    ToolEffects,
    decide_tool_call,
    may_need_confirmation,
    mcp_tool_effects,
    plugin_tool_effects,
    resolve_effects,
)


def verdict(effects: ToolEffects) -> tuple[str, str]:
    decision = decide_tool_call(effects)
    return decision.verdict, decision.reason


@pytest.mark.parametrize(
    "effects,expected",
    [
        (ToolEffects.unknown(), ("confirm", "unknown")),
        (ToolEffects.of("write"), ("confirm", "write")),
        (ToolEffects.of("read", "send"), ("confirm", "send")),
        (ToolEffects.of("write", "send", "cost"), ("confirm", "cost")),
        (ToolEffects.of("state"), ("allow", "companion_state")),
        (ToolEffects.of("read", "state"), ("allow", "companion_state")),
        (ToolEffects.of("read"), ("allow", "read_only")),
        (ToolEffects(), ("allow", "declared_harmless")),
    ],
)
def test_only_reads_and_companion_state_run_without_asking(effects, expected):
    assert verdict(effects) == expected


@pytest.mark.parametrize(
    "annotations",
    [
        None,
        "readOnly",
        {},
        {"title": "Weather"},
        {"readOnlyHint": "yes"},  # Not a boolean: treated as absent.
        # What ``mcp.types.Tool.model_dump(by_alias=True)`` gives for unset hints.
        {"title": None, "readOnlyHint": None, "destructiveHint": None, "idempotentHint": None, "openWorldHint": None},
    ],
)
def test_mcp_tools_without_behaviour_hints_have_unknown_effects(annotations):
    effects = mcp_tool_effects(annotations, subject="mcp:x")
    assert not effects.known and effects.subject == "mcp:x"
    assert verdict(effects) == ("confirm", "unknown")


@pytest.mark.parametrize(
    "annotations,kinds",
    [
        ({"readOnlyHint": True}, {"read"}),
        ({"readOnlyHint": True, "openWorldHint": True}, {"read"}),
        ({"read_only_hint": True}, {"read"}),
        ({"readOnlyHint": False}, {"write", "send"}),  # MCP defaults: destructive, open world.
        ({"destructiveHint": True}, {"write", "send"}),
        ({"idempotentHint": True}, {"write", "send"}),
        ({"readOnlyHint": False, "destructiveHint": False, "openWorldHint": False}, {"write"}),
        ({"readOnlyHint": False, "idempotentHint": True, "openWorldHint": False}, {"write"}),
        ({"openWorldHint": True}, {"write", "send"}),
    ],
)
def test_mcp_hints_map_to_effects(annotations, kinds):
    effects = mcp_tool_effects(annotations, subject="mcp:x")
    assert effects.known and effects.kinds == kinds
    assert decide_tool_call(effects).verdict == ("allow" if kinds == {"read"} else "confirm")


@pytest.mark.parametrize("risk,expected", [("low", "allow"), (None, "allow"), ("medium", "confirm"), ("high", "confirm")])
def test_plugin_tools_keep_their_sdk_risk_declaration(risk, expected):
    assert decide_tool_call(plugin_tool_effects(risk, subject="plugin:x")).verdict == expected


def test_operation_effects_follow_the_named_argument():
    declared = OperationEffects(
        "action",
        {"list": ToolEffects.of("read")},
        otherwise=ToolEffects.of("state"),
    )
    assert resolve_effects(declared, {"action": "list"}).kinds == {"read"}
    assert resolve_effects(declared, {"action": " list "}).kinds == {"read"}
    assert resolve_effects(declared, {"action": "delete"}).kinds == {"state"}
    assert resolve_effects(declared, None).kinds == {"state"}
    assert not may_need_confirmation(declared)
    assert may_need_confirmation(OperationEffects("operation", {"x": ToolEffects.of("read")}))
    assert not resolve_effects(None, {}).known


def test_a_plugin_s_declared_effects_count_when_its_risk_is_low():
    send = ToolEffects.of("send", subject="plugin:x")
    assert plugin_tool_effects("low", subject="plugin:x", declared=send) is send
    read = ToolEffects.of("read", subject="plugin:x")
    assert verdict(plugin_tool_effects("low", subject="plugin:x", declared=read)) == ("allow", "read_only")


@pytest.mark.parametrize("risk", ["medium", "high"])
def test_a_plugin_s_declaration_never_lowers_a_medium_or_high_risk(risk):
    read = ToolEffects.of("read", subject="plugin:x")
    assert verdict(plugin_tool_effects(risk, subject="plugin:x", declared=read)) == ("confirm", "write")
    send = ToolEffects.of("send", subject="plugin:x")
    assert verdict(plugin_tool_effects(risk, subject="plugin:x", declared=send)) == ("confirm", "send")

    per_action = OperationEffects(
        "action",
        {"list": ToolEffects.of("read"), "post": ToolEffects.of("send")},
        otherwise=ToolEffects.of("state"),
    )
    floored = plugin_tool_effects(risk, subject="plugin:x", declared=per_action)
    assert verdict(resolve_effects(floored, {"action": "list"})) == ("confirm", "write")
    assert verdict(resolve_effects(floored, {"action": "post"})) == ("confirm", "send")
    assert verdict(resolve_effects(floored, {"action": "other"})) == ("confirm", "write")


def test_undeclared_host_tools_fall_back_to_their_registered_kind():
    assert decide_tool_call(host_tool_effects("test.inspect", "read", {})).verdict == "allow"
    assert verdict(host_tool_effects("test.record", "write", {})) == ("confirm", "write")
    assert verdict(host_tool_effects("test.run", "execute", {})) == ("confirm", "unknown")
    # A declared tool with an operation it does not list is unknown, never allowed.
    assert verdict(host_tool_effects("shinsekai.bridge.read", "read", {"operation": "new.op"})) == (
        "confirm",
        "unknown",
    )


def test_a_plugin_tool_invocation_names_the_tool_it_runs():
    call = {
        "operation": "plugins.tools.invoke",
        "params": {"plugin_id": "browser", "tool_name": "search"},
        "body": {"arguments": {"query": "x"}},
    }
    write = "shinsekai.bridge.write"
    assert invoked_plugin_tool(write, call) == ("search", {"query": "x"})
    assert invoked_plugin_tool(write, {**call, "params": {}}) == ("", {"query": "x"})
    assert invoked_plugin_tool(write, {**call, "body": {}}) == ("search", {})
    assert invoked_plugin_tool(write, {**call, "operation": "plugins.action"}) is None
    assert invoked_plugin_tool("shinsekai.bridge.read", call) is None
    assert invoked_plugin_tool(write, None) is None
