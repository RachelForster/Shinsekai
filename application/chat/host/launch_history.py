"""Select and persist the chat-history target for a launch."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4

from application.chat.history.paths import (
    is_unc_history_path,
    resolve_history_path_for_project,
)
from application.chat.templates import (
    _history_id_from_scenario,
    _scenario_from_template_like,
)
from core.chat_history.behavior_state_store import read_latest_behavior_id_readonly
from core.chat_history.sqlite_session_store import read_session_preferences_readonly
from core.chat_history.storage import (
    ACTIVE_HISTORY_FILENAME,
    BRANCH_TREE_FILENAME,
    chat_history_db_path,
    chat_history_session_dir,
    legacy_active_history_branch,
)


@dataclass(frozen=True)
class ChatHistoryLaunchTarget:
    """Resolved history paths for one chat launch."""

    history_path: Path
    previous_history_path: Path
    starts_fresh: bool


def resolve_chat_history_path(
    state: Any,
    payload: dict[str, Any],
    template: dict[str, Any],
) -> Path:
    """Resolve an explicit history path or the stable default for a template."""

    raw = str(payload.get("historyPath") or "").strip()
    if raw:
        path = resolve_history_path_for_project(state, raw)
        if path.name in {ACTIVE_HISTORY_FILENAME, BRANCH_TREE_FILENAME}:
            return resolve_history_path_for_project(state, path.parent)
        if (
            path.suffix.lower() == ".json"
            and not is_unc_history_path(path)
            and not path.is_file()
        ):
            return resolve_history_path_for_project(state, path.with_suffix(""))
        return path

    characters = payload.get("characters")
    if not isinstance(characters, list):
        characters = template.get("selectedCharacters")
    scenario = _scenario_from_template_like(template)
    template_hash = _history_id_from_scenario(scenario, characters)
    return resolve_history_path_for_project(state, Path(state.history_dir) / template_hash)


def _new_history_instance_id() -> str:
    readable_time = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    return f"{readable_time}-{uuid4().hex[:8]}"


def plan_chat_history_launch(
    state: Any,
    payload: dict[str, Any],
    template: dict[str, Any],
    *,
    start_fresh: bool,
) -> ChatHistoryLaunchTarget:
    """Choose the existing history or a new managed sibling for quick restart."""

    previous_path = resolve_chat_history_path(state, payload, template)
    if not start_fresh:
        return ChatHistoryLaunchTarget(
            history_path=previous_path,
            previous_history_path=previous_path,
            starts_fresh=False,
        )

    history_path = Path(state.history_dir) / f"chat-{_new_history_instance_id()}"
    return ChatHistoryLaunchTarget(
        history_path=resolve_history_path_for_project(state, history_path),
        previous_history_path=previous_path,
        starts_fresh=True,
    )


def persist_confirmed_history_path(state: Any, history_path: str | Path) -> bool:
    """Persist the backend-selected path so resume-last uses the launched history."""

    from application.chat.history.session_store import (
        load_template_session,
        save_template_session,
    )

    stored = load_template_session(state.template_dir_path)
    if stored is None:
        return True
    updated = dict(stored)
    updated["history_file"] = Path(history_path).as_posix()
    try:
        save_template_session(state.template_dir_path, updated)
    except OSError:
        return False
    return True


def read_history_behavior_id(history_path: str | Path) -> str:
    """Return the bound session behavior_id on ``history_path``'s active branch, if any."""
    session_dir = chat_history_session_dir(history_path)
    active_branch = legacy_active_history_branch(history_path)
    return read_latest_behavior_id_readonly(session_dir, branch_id=active_branch)


def read_launched_memory_mode(state: Any, history_path: str) -> str:
    """Return the memory mode the launched chat really uses, if it has stored one."""
    if not history_path.strip():
        return ""
    path = resolve_history_path_for_project(state, history_path)
    if not chat_history_db_path(path).is_file():
        return ""
    return str(read_session_preferences_readonly(chat_history_session_dir(path)).get("memoryMode") or "")


def resume_template_memory_mode(session: dict[str, Any], history_path: Path) -> str:
    """Let a save with its own stored mode keep it; the mode may have changed since the launch."""
    if chat_history_db_path(history_path).is_file():
        return ""
    return str(session.get("memoryMode") or "").strip()


def resume_template_outfit_preferences(
    session: dict[str, Any], history_path: Path,
) -> dict[str, Any]:
    """Use template outfit choices only for the save linked to that template."""
    has_link = bool(str(session.get("historyPath") or "").strip())
    auto_switch = session.get("autoOutfitSwitch")
    initial_outfits = session.get("initialOutfits")
    return {
        "autoOutfitSwitch": (
            auto_switch
            if has_link and isinstance(auto_switch, bool) and not chat_history_db_path(history_path).is_file()
            else None
        ),
        "initialOutfits": initial_outfits if has_link and isinstance(initial_outfits, dict) else {},
    }
