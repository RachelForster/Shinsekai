"""Remember the new-chat setup page's latest options, launched or not."""

from __future__ import annotations

from typing import Any

from application.runtime.state import BridgeState

from .session_payload import (
    _load_template_session_payload,
    _repair_template_session_if_needed,
    _template_session_record,
    _template_session_to_frontend,
)
from .session_reconcile import (
    _persist_template_setup_draft_repair,
    _reconcile_template_session_characters,
)


def _load_template_setup_payload(state: BridgeState) -> dict[str, Any] | None:
    """Return what the setup page shows: its own latest options, else the last launch."""
    from application.chat.history.session_store import (
        load_template_session,
        load_template_setup_draft,
    )
    from application.chat.host.launch_history import read_launched_memory_mode

    persist = _persist_template_setup_draft_repair
    draft = load_template_setup_draft(state.template_dir_path)
    if draft is None:
        payload = _load_template_session_payload(state)
    else:
        draft = _reconcile_template_session_characters(state, draft, persist)
        draft = _repair_template_session_if_needed(state, draft, persist)
        payload = _template_session_to_frontend(draft)
    if payload is None:
        return None
    # A draft never decides which chat "continue" opens; only a launch does.
    last_launch = load_template_session(state.template_dir_path) or {}
    payload["historyPath"] = str(last_launch.get("history_file") or "")
    if "memoryMode" not in payload and (
        launched_mode := read_launched_memory_mode(state, payload["historyPath"])
    ):
        payload["memoryMode"] = launched_mode
    return payload


def _save_template_setup_draft_payload(
    state: BridgeState, payload: dict[str, Any]
) -> dict[str, Any]:
    """Remember the setup page's options without touching the last launch."""
    from application.chat.history.session_store import save_template_setup_draft

    save_template_setup_draft(
        state.template_dir_path, _template_session_record(state, payload)
    )
    loaded = _load_template_setup_payload(state)
    if loaded is None:
        raise RuntimeError("template setup draft was saved but not found")
    return loaded
