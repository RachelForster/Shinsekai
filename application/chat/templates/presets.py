"""User prompt preset library storage and normalization."""

from __future__ import annotations

import threading
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from application.runtime.state import BridgeState
from config.models import (
    UserPromptPresetLibrary,
    normalize_applied_presets_list,
    normalize_user_prompt_presets_dict,
)
from core.storage import FileDocumentStore, PydanticJsonCodec
from sdk.adapters.storage import DocumentStore

_fallback_presets_lock = threading.Lock()
_fallback_preset_stores: dict[Path, FileDocumentStore[UserPromptPresetLibrary]] = {}
_MAX_FALLBACK_PRESET_STORES = 16


def _user_prompt_presets_file(state: BridgeState) -> Path:
    root = Path(state.template_dir_path).resolve(strict=False).parent
    return root / "config" / "user_prompt_presets.json"


def _prompt_preset_store(
    state: BridgeState,
) -> DocumentStore[UserPromptPresetLibrary]:
    stores = getattr(state, "stores", None)
    managed = getattr(stores, "prompt_presets", None) if stores is not None else None
    if managed is not None:
        return managed
    path = _user_prompt_presets_file(state).resolve(strict=False)
    with _fallback_presets_lock:
        cached = _fallback_preset_stores.get(path)
        if cached is not None:
            return cached
        if len(_fallback_preset_stores) >= _MAX_FALLBACK_PRESET_STORES:
            oldest_key = next(iter(_fallback_preset_stores))
            _fallback_preset_stores.pop(oldest_key, None)
        created = FileDocumentStore(
            "settings.prompt_presets",
            path,
            PydanticJsonCodec(
                UserPromptPresetLibrary,
                pre_decode=normalize_user_prompt_presets_dict,
                exclude_none=True,
            ),
        )
        _fallback_preset_stores[path] = created
        return created


def _normalize_applied_presets(raw: Any) -> list[dict[str, Any]]:
    return normalize_applied_presets_list(raw)


def _normalize_user_prompt_presets(raw: Any) -> dict[str, Any]:
    return normalize_user_prompt_presets_dict(raw)


def _load_user_prompt_presets(state: BridgeState) -> dict[str, Any]:
    store = _prompt_preset_store(state)
    try:
        library = store.get()
    except (OSError, ValueError):
        return {"groups": [], "presets": []}
    return library.to_payload()


def _save_user_prompt_presets(
    state: BridgeState, payload: dict[str, Any]
) -> dict[str, Any]:
    source = payload.get("library", payload) if isinstance(payload, Mapping) else {}
    if not isinstance(source, Mapping):
        raise ValueError("preset library payload must be an object")
    library = UserPromptPresetLibrary.model_validate(source)
    store = _prompt_preset_store(state)
    store.save(library)
    return library.to_payload()
