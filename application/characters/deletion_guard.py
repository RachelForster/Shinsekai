"""Set or remove deletion protection without changing the character document."""

from __future__ import annotations

from typing import Any

from config.models import SELF_PERSONA_ID, SELF_PERSONA_NAME
from core.storage.stores.character_deletion import PersonaRemoved
from i18n import tr


def deletion_guard(use_case: Any, payload: dict[str, Any]) -> dict[str, Any]:
    catalog = use_case._characters
    rules = getattr(catalog, "deletion", None)
    action = payload.get("action")
    if action == "list":
        if not rules:
            raise ValueError("Invalid character lock request")
        return {"ids": rules.locked_ids(), "ok": True}
    key = payload.get("id")
    if not rules or not isinstance(key, str) or not key or action not in ("status", "lock", "unlock"):
        raise ValueError("Invalid character lock request")
    if action == "status":
        return {"locked": rules.locked(key), "ok": True}
    if action == "lock" and key == SELF_PERSONA_ID and not rules.persona_removed:
        catalog.ensure_self_persona()
    rules.change(key, lock=action == "lock")
    locked = rules.locked(key)
    return {"locked": locked, "ok": locked == (action == "lock")}


def run_unless_persona_removed(handler: Any, payload: dict[str, Any]) -> Any:
    """A save that arrives after the persona was deleted fails like any save for a missing character."""
    try:
        return handler(payload)
    except PersonaRemoved as error:
        raise ValueError(tr("crud.char.not_found", name=SELF_PERSONA_NAME)) from error


def ensure_unlocked(use_case: Any, key: str) -> None:
    rules = getattr(getattr(use_case, "_characters", None), "deletion", None)
    if rules and rules.locked(key):
        raise ValueError(tr("crud.char.deletion_locked"))
