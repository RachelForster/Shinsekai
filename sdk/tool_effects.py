"""What a call of an LLM tool does, declared next to the tool (``@tool(..., effects=...)``).

The host decides from these declarations whether a call runs directly or asks the user first
(``core.agent.permissions.tool_effects``): a call that only reads, or only changes the companion's
own conversation state, runs directly; a call that writes, sends data out, may cost money, or
whose effects are unknown asks first. A plugin that declares nothing is judged by its ``risk``.

Pure data with no host imports, so plugins and built-in tools can use it alike.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Literal

EffectKind = Literal["read", "state", "write", "send", "cost"]
"""``read``: only reads. ``state``: changes only the companion's own
conversation state, which the user sees and manages in the app. ``write``:
changes the user's files, characters, plugins, settings or another system.
``send``: sends data off this machine or to a third party. ``cost``: may be
billed (paid generation or metered services)."""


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

__all__ = ["DeclaredEffects", "EffectKind", "OperationEffects", "ToolEffects"]
