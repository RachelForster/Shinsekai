"""What one tool call does, and whether the user must say yes before it runs.

Effects are declared on the tool itself (``@tool(..., effects=...)``, types in
``sdk.tool_effects``), per tool or per operation for a tool that takes an
operation argument. One rule turns them into a verdict, for the role chat's
tools and for the assistant's app operations alike:

- a call that only reads, or only changes the companion's own conversation
  state (memory, reminders, nameplate, do-not-disturb, stage), runs directly;
- a call that writes, sends data out, may cost money, or whose effects are
  unknown asks the user first. A refusal or an unanswered card means the call
  does not run.

This authorizes one call. It is separate from, and does not replace, the
credential that lets the host reach a service (configuration) and the switch
that offers a tool to the model at all (registration, tool groups, profiles).
"""

from __future__ import annotations

from collections.abc import Mapping

from core.agent.permissions.permission_policy import PermissionDecision
from sdk.tool_effects import DeclaredEffects, EffectKind, OperationEffects, ToolEffects

# Kinds that need the user's yes, most specific first (it names the card).
CONFIRMING_KINDS: tuple[EffectKind, ...] = ("cost", "send", "write")


def resolve_effects(declared: DeclaredEffects | None, arguments: object) -> ToolEffects:
    if declared is None:
        return ToolEffects.unknown()
    if isinstance(declared, OperationEffects):
        return declared.resolve(arguments)
    return declared


def decide_tool_call(effects: ToolEffects) -> PermissionDecision:
    """``allow`` or ``confirm``; reason ``unknown``, ``cost``, ``send``, ``write``,
    ``companion_state``, ``read_only`` or ``declared_harmless``."""
    if not effects.known:
        return PermissionDecision("confirm", "unknown")
    for kind in CONFIRMING_KINDS:
        if kind in effects.kinds:
            return PermissionDecision("confirm", kind)
    if "state" in effects.kinds:
        return PermissionDecision("allow", "companion_state")
    if "read" in effects.kinds:
        return PermissionDecision("allow", "read_only")
    return PermissionDecision("allow", "declared_harmless")


# What runs at the 'auto' permission level without a further check, by what the
# call is about: ordinary changes to the user's characters, stopping a job,
# and handing a job to the assistant, whose own steps are still checked one by one.
_ROUTINE: Mapping[str, frozenset[EffectKind]] = {
    "app.characters": frozenset({"write"}),
    "app.tasks": frozenset({"write"}),
    "agent.tasks": frozenset({"write", "send", "cost"}),
}


def has_routine_effects(effects: ToolEffects) -> bool:
    """Whether a call with these effects is safe to run by the host's own rules.

    Plugins, MCP servers, installing, paid generation and unknown effects are not.
    """
    asking = effects.kinds & frozenset(CONFIRMING_KINDS)
    return effects.known and asking <= _ROUTINE.get(effects.subject, frozenset())


def may_need_confirmation(declared: DeclaredEffects | None) -> bool:
    """Whether any call of the tool can ask the user (its static risk)."""
    if declared is None:
        return True
    outcomes = declared.outcomes() if isinstance(declared, OperationEffects) else (declared,)
    return any(decide_tool_call(effects).verdict != "allow" for effects in outcomes)


def _hint(annotations: Mapping[str, object], camel: str, snake: str) -> bool | None:
    value = annotations.get(camel, annotations.get(snake))
    return value if isinstance(value, bool) else None


def mcp_tool_effects(annotations: object, *, subject: str) -> ToolEffects:
    """Effects from an MCP tool's ``annotations`` (the server's own declaration).

    Without any behaviour hint the effects are unknown. ``readOnlyHint`` decides
    read versus write; MCP's defaults apply to hints a server leaves out.
    ``destructiveHint`` and ``idempotentHint`` only refine a write: a write
    that adds or can be repeated still changes something, so it still asks.
    ``openWorldHint`` (default true) makes a write also an outbound send; for a
    read-only tool it only says where the reading comes from.
    """
    if not isinstance(annotations, Mapping):
        return ToolEffects.unknown(subject)
    read_only = _hint(annotations, "readOnlyHint", "read_only_hint")
    destructive = _hint(annotations, "destructiveHint", "destructive_hint")
    idempotent = _hint(annotations, "idempotentHint", "idempotent_hint")
    open_world = _hint(annotations, "openWorldHint", "open_world_hint")
    if read_only is None and destructive is None and idempotent is None and open_world is None:
        return ToolEffects.unknown(subject)
    if read_only:
        return ToolEffects.of("read", subject=subject)
    if open_world is False:
        return ToolEffects.of("write", subject=subject)
    return ToolEffects.of("write", "send", subject=subject)


def plugin_tool_effects(
    risk: str | None,
    *,
    subject: str,
    declared: DeclaredEffects | None = None,
) -> DeclaredEffects:
    """A plugin tool's effects: what it declares, with its SDK ``risk`` as a floor.

    Without a declaration ``low`` means harmless and any other risk a write. A
    ``medium`` or ``high`` risk is never lowered by a declaration: an outcome
    that would run directly asks as a write instead.
    """
    from_risk = (
        ToolEffects(subject=subject)
        if str(risk or "low").strip().casefold() == "low"
        else ToolEffects.of("write", subject=subject)
    )
    if declared is None:
        return from_risk
    if not may_need_confirmation(from_risk):
        return declared
    if isinstance(declared, OperationEffects):
        return OperationEffects(
            declared.argument,
            {name: _at_least(effects, from_risk) for name, effects in declared.operations.items()},
            otherwise=_at_least(declared.otherwise, from_risk),
        )
    return _at_least(declared, from_risk)


def _at_least(effects: ToolEffects, floor: ToolEffects) -> ToolEffects:
    return floor if decide_tool_call(effects).verdict == "allow" else effects


__all__ = [
    "CONFIRMING_KINDS",
    "DeclaredEffects",
    "EffectKind",
    "OperationEffects",
    "ToolEffects",
    "decide_tool_call",
    "has_routine_effects",
    "may_need_confirmation",
    "mcp_tool_effects",
    "plugin_tool_effects",
    "resolve_effects",
]
