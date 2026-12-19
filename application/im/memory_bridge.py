"""Shared long-term character memory recall bridge for standalone Instant Messaging."""

from __future__ import annotations

from collections.abc import Sequence
import importlib.util
import logging
from typing import Any

from sdk.adapters.memory import TurnRecallInput
from sdk.adapters.session import MEMORY_MODE_SHARED
from sdk.lang import normalize_lang

logger = logging.getLogger(__name__)


def is_shared_memory_available(*, start_loading: bool = False) -> tuple[bool, str]:
    """Return whether ONNX memory runtime can be used without blocking IM replies."""
    if importlib.util.find_spec("onnxruntime") is None:
        return False, "missing_dependency"
    try:
        from ai.memory.runtime import check_mem0_status

        info = check_mem0_status(start_loading=start_loading)
        status = str(info.get("status") or "idle").strip().lower()
        if status == "ready":
            return True, "ready"
        return False, status or "idle"
    except Exception:
        return False, "unavailable"


def recall_shared_im_memory(
    state: Any,
    *,
    characters: Sequence[str],
    user_text: str,
    previous_assistant_text: str = "",
) -> tuple[str, list[str]]:
    """Read cross-save shared character memories without requiring a normal chat save."""
    if not characters:
        return "", []
    available, _status = is_shared_memory_available(start_loading=True)
    if not available:
        return "", []

    cfg = getattr(getattr(state, "config_manager", None), "config", None)
    sys_cfg = getattr(cfg, "system_config", None)
    locale = normalize_lang(getattr(sys_cfg, "ui_language", "zh_CN"))

    turn_input = TurnRecallInput(
        user_text=str(user_text or "").strip(),
        previous_assistant_text=str(previous_assistant_text or "").strip(),
        active_character_names=tuple(characters),
        session_id="",
        memory_mode=MEMORY_MODE_SHARED,
        source="im",
    )
    try:
        from ai.memory.operations import memory_recall_turn

        result = memory_recall_turn(turn_input, locale=locale)
    except Exception as exc:
        logger.debug("IM shared memory recall skipped: %s", exc)
        return "", []

    if not isinstance(result, dict) or result.get("error"):
        return "", []
    rendered = str(result.get("rendered") or "").strip()
    recalled_ids = [
        str(item) for item in (result.get("recalled_ids") or ()) if str(item or "").strip()
    ]
    return rendered, recalled_ids


__all__ = [
    "is_shared_memory_available",
    "recall_shared_im_memory",
]
