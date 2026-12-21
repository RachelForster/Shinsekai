"""Identify a chat by its non-player cast, independent of selection order."""

from __future__ import annotations

from collections.abc import Sequence
import json
from typing import Any

from sdk.adapters.usage import usage_cast


def cast_identity(config: Any, names: Sequence[str], player: str = "") -> tuple[str, str]:
    members: dict[str, str] = {}
    by_name = {
        item.name.strip().casefold(): item
        for item in getattr(getattr(config, "config", None), "characters", ()) or ()
        if getattr(item, "name", "")
    }
    for raw in names:
        name = str(raw or "").strip()
        if not name or name.casefold() == str(player or "").strip().casefold():
            continue
        char = by_name.get(name.casefold())
        stable_id = getattr(char, "id", None)
        key = f"id:{stable_id}" if stable_id else f"name:{name.casefold()}"
        members[key] = getattr(char, "name", name)
    if not members:
        return "", ""
    return json.dumps(sorted(members), ensure_ascii=False), "、".join(sorted(members.values()))


def session_cast_fields(
    config: Any, names: Sequence[str], player: str = ""
) -> dict[str, Any]:
    """Capture launch-time cast names alongside their stable key and label."""
    key, label = cast_identity(config, names, player)
    return {
        "usageCast": list(names),
        "usageCastKey": key,
        "usageCastLabel": label,
    }


def resolve_cast_label(
    config: Any,
    cast_key: str,
    *,
    fallback_label: str = "",
    fallback_names: Sequence[str] = (),
) -> str:
    """Refresh display names for stable ``id:`` cast members after in-session renames."""
    try:
        tokens = json.loads(cast_key)
    except (TypeError, ValueError):
        return fallback_label
    if not isinstance(tokens, list) or not tokens or not all(isinstance(t, str) for t in tokens):
        return fallback_label
    by_id = {
        str(item.id): str(item.name)
        for item in getattr(getattr(config, "config", None), "characters", ()) or ()
        if getattr(item, "id", None) and getattr(item, "name", "")
    }
    orig_by_cf = {
        str(name).strip().casefold(): str(name).strip()
        for name in fallback_names
        if str(name or "").strip()
    }
    resolved: list[str] = []
    for token in tokens:
        if token.startswith("id:"):
            current_name = by_id.get(token[3:])
            if not current_name:
                return fallback_label
            resolved.append(current_name)
        elif token.startswith("name:"):
            casefolded = token[5:]
            resolved.append(orig_by_cf.get(casefolded, casefolded))
        else:
            return fallback_label
    return "、".join(sorted(resolved))


def _active_chat_session(state: Any) -> dict[str, Any] | None:
    session = getattr(state, "chat_session", None)
    if not isinstance(session, dict):
        return None
    session_id = str(session.get("sessionId") or "").strip()
    if not session_id:
        return None
    chat_stream = getattr(state, "chat_stream", None)
    get_snapshot = getattr(chat_stream, "get_snapshot", None)
    if callable(get_snapshot):
        snapshot = get_snapshot(session_id)
        if not isinstance(snapshot, dict) or str(snapshot.get("sessionClosedReason") or "").strip():
            return None
    return session


def active_session_cast(state: Any) -> tuple[str, str]:
    """Return ``(cast_key, cast_label)`` for the currently open chat, or empty if closed."""
    session = _active_chat_session(state)
    if session is None:
        return "", ""
    config = getattr(state, "config_manager", None)
    if "usageCast" in session and session["usageCast"] is not None:
        names: Sequence[str] = session["usageCast"]
    else:
        char_name = session.get("characterName")
        names = [char_name] if char_name else []
    stored_key = str(session.get("usageCastKey") or "").strip()
    if stored_key:
        stored_label = str(session.get("usageCastLabel") or "").strip()
        return stored_key, resolve_cast_label(
            config,
            stored_key,
            fallback_label=stored_label,
            fallback_names=names,
        )
    return cast_identity(config, names, str(session.get("playerCharacter") or ""))


def meter_chat(startup: Any, args: Any):
    return usage_cast(*cast_identity(
        getattr(startup, "config", None), getattr(startup, "character_names", ()) or (),
        getattr(args, "player_character", ""),
    ))


__all__ = [
    "active_session_cast",
    "cast_identity",
    "meter_chat",
    "resolve_cast_label",
    "session_cast_fields",
]
