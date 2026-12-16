"""What one tool call does, and whether the user must say yes before it runs.

Effects are declared per tool, or per operation for a tool that takes an
operation argument (``core.agent.permissions.tool_effect_declarations``). One rule turns
them into a verdict, for the role chat's tools and for the assistant's app
operations alike:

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
from dataclasses import dataclass, field
from typing import Literal

from core.agent.permissions.permission_policy import PermissionDecision

EffectKind = Literal["read", "state", "write", "send", "cost"]
"""``read``: only reads. ``state``: changes only the companion's own
conversation state, which the user sees and manages in the app. ``write``:
changes the user's files, characters, plugins, settings or another system.
``send``: sends data off this machine or to a third party. ``cost``: may be
billed (paid generation or metered services)."""

# Kinds that need the user's yes, most specific first (it names the card).
CONFIRMING_KINDS: tuple[EffectKind, ...] = ("cost", "send", "write")


@dataclass(frozen=True)
class ToolEffects:
    kinds: frozenset[EffectKind] = frozenset()
    subject: str = ""
    """What the authorization is about, e.g. ``app.characters`` or ``mcp:weather``."""
    known: bool = True
    """``False`` when nothing trustworthy says what the call does."""

    @classmethod
    def of(cls, *kinds: EffectKind, subject: str = "") -> ToolEffects:
        return cls(frozenset(kinds), subject)

    @classmethod
    def unknown(cls, subject: str = "") -> ToolEffects:
        return cls(subject=subject, known=False)


@dataclass(frozen=True)
class OperationEffects:
    """Effects chosen by one argument of the call, e.g. ``operation`` or ``action``."""

    argument: str
    operations: Mapping[str, ToolEffects] = field(default_factory=dict)
    otherwise: ToolEffects = field(default_factory=ToolEffects.unknown)

    def resolve(self, arguments: object) -> ToolEffects:
        value = arguments.get(self.argument) if isinstance(arguments, Mapping) else None
        if isinstance(value, str) and value.strip() in self.operations:
            return self.operations[value.strip()]
        return self.otherwise

    def outcomes(self) -> tuple[ToolEffects, ...]:
        return (*self.operations.values(), self.otherwise)


DeclaredEffects = ToolEffects | OperationEffects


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


def plugin_tool_effects(risk: str | None, *, subject: str) -> ToolEffects:
    """A plugin's only declaration is the SDK ``risk``: ``low`` means harmless."""
    if str(risk or "low").strip().casefold() == "low":
        return ToolEffects(subject=subject)
    return ToolEffects.of("write", subject=subject)


__all__ = [
    "CONFIRMING_KINDS",
    "DeclaredEffects",
    "EffectKind",
    "OperationEffects",
    "ToolEffects",
    "decide_tool_call",
    "may_need_confirmation",
    "mcp_tool_effects",
    "plugin_tool_effects",
    "resolve_effects",
]
