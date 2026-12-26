"""Permission schema of stored Agent session snapshots, and the upgrade of old ones.

Every session stores the profile it was created with. Since schema 1 the
snapshot carries ``permissionSchema``; the profile itself then says whether
built-in tools pass the host gate.

A snapshot without the marker was saved by an older version. Executor sessions
(``quick``/``deep``) were already gated and only gain the marker. An ungated
one (the assistant drawer before the gate) keeps opening and reading, but every
read now passes the gate, and capabilities with side effects (writing files,
running commands, host tools that are not read-only) are refused with a hint to
start a new conversation. Nothing it may do is decided by the older snapshot.
"""

from __future__ import annotations

PERMISSION_SCHEMA = 1
SCHEMA_FIELD = "permissionSchema"
SIDE_EFFECTS_FIELD = "sideEffects"
SIDE_EFFECTS_BLOCKED = "blocked"
LEGACY_SIDE_EFFECT_REASON = (
    "This conversation was saved before folder permissions existed, so the "
    "assistant cannot change files or run commands in it; start a new "
    "conversation for that"
)


def upgrade_session_profile(profile: dict) -> dict:
    """The profile snapshot under the current permission schema."""
    if profile.get(SCHEMA_FIELD) is not None:
        return profile
    upgraded = {**profile, SCHEMA_FIELD: PERMISSION_SCHEMA}
    if not profile.get("toolGate"):
        # The built-in tool list stays as it was, so the backend session resumes.
        upgraded.update(toolGate=True, **{SIDE_EFFECTS_FIELD: SIDE_EFFECTS_BLOCKED})
    return upgraded


def side_effects_blocked(profile: dict) -> bool:
    """Whether a session may only use capabilities without side effects."""
    return profile.get(SIDE_EFFECTS_FIELD) == SIDE_EFFECTS_BLOCKED


__all__ = [
    "LEGACY_SIDE_EFFECT_REASON",
    "PERMISSION_SCHEMA",
    "SCHEMA_FIELD",
    "side_effects_blocked",
    "upgrade_session_profile",
]
