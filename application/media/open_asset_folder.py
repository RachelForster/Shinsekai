"""Open a managed character, background, or effect asset folder in the host file manager."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from application.characters.persistence import resolve_character_target
from config.character_ops.voice_references import VOICE_REF_SUBDIR
from core.effects.ops import CatalogEffectTarget, ConfigManagerEffectTarget
from core.effects.paths import effect_category_dir, effect_dir_for
from core.media.file_operations import open_local_path
from core.storage.layout import StorageLayout
from sdk.exception import AppError
from sdk.host.path_utils import safe_child_path

_ALLOWED_CATEGORIES: dict[str, frozenset[str]] = {
    "character": frozenset({"sprites", "voice_refs"}),
    "background": frozenset({"images", "bgm"}),
    "effect": frozenset({"audio", "images", "ambient"}),
}


def _resolve_layout(state: Any, project_root: Path) -> StorageLayout:
    stores = getattr(state, "stores", None)
    layout = getattr(stores, "layout", None) if stores is not None else None
    if isinstance(layout, StorageLayout):
        return layout
    if layout is not None and callable(getattr(layout, "media_dir", None)):
        return layout
    return StorageLayout(project_root)


def _find_character(state: Any, *, name: str, entity_id: str) -> Any | None:
    target = resolve_character_target(state)
    if entity_id:
        found = target.get_by_id(entity_id)
        if found is not None:
            return found
    if name:
        return target.get_by_name(name)
    return None


def _find_background(state: Any, *, name: str, entity_id: str) -> Any | None:
    stores = getattr(state, "stores", None)
    catalog = getattr(stores, "backgrounds", None) if stores is not None else None
    if catalog is not None:
        if entity_id:
            found = catalog.get(entity_id)
            if found is not None:
                return found
        if name:
            return catalog.get_by_name(name)
        return None
    config_manager = getattr(state, "config_manager", None)
    if config_manager is None:
        return None
    if entity_id:
        config = getattr(config_manager, "config", None)
        for item in getattr(config, "background_list", ()) or ():
            if str(getattr(item, "id", "") or "") == entity_id:
                return item
    if name and callable(getattr(config_manager, "get_background_by_name", None)):
        return config_manager.get_background_by_name(name)
    return None


def _find_effect(state: Any, *, name: str, entity_id: str) -> Any | None:
    stores = getattr(state, "stores", None)
    catalog = getattr(stores, "effects", None) if stores is not None else None
    config_manager = getattr(state, "config_manager", None)
    if catalog is not None:
        target: Any = CatalogEffectTarget(catalog, config_manager)
    elif config_manager is not None:
        target = ConfigManagerEffectTarget(config_manager)
    else:
        return None
    if entity_id:
        found = target.get_by_id(entity_id)
        if found is not None:
            return found
    if name:
        return target.get_by_name(name)
    return None


def _resolve_prefixed_folder(
    *,
    entity: Any,
    fallback_name: str,
    resolver: Any,
) -> Path:
    display_name = str(getattr(entity, "name", "") or fallback_name).strip() or fallback_name
    prefix = str(getattr(entity, "sprite_prefix", "") or "").strip()
    if not prefix:
        raise AppError(
            "asset_folder_prefix_missing",
            params={"name": display_name},
            fallback_message=f"Storage prefix is not configured for {display_name}.",
            http_status=400,
        )
    try:
        return Path(resolver(prefix))
    except (ValueError, PermissionError) as exc:
        raise AppError(
            "asset_folder_prefix_missing",
            params={"name": display_name},
            fallback_message=f"Invalid storage prefix for {display_name}: {exc}",
            http_status=400,
        ) from exc


def resolve_asset_folder(
    state: Any,
    project_root: Path,
    *,
    entity_type: str,
    name: str,
    category: str,
    entity_id: str = "",
) -> Path:
    """Resolve and validate the managed storage directory for an asset category."""
    normalized_type = entity_type.strip()
    normalized_category = category.strip()
    normalized_name = name.strip()
    normalized_id = entity_id.strip()

    allowed = _ALLOWED_CATEGORIES.get(normalized_type)
    if (
        allowed is None
        or normalized_category not in allowed
        or (not normalized_name and not normalized_id)
    ):
        raise AppError(
            "asset_folder_invalid_request",
            fallback_message="Invalid asset folder request.",
            http_status=400,
        )

    if normalized_type == "character":
        entity = _find_character(state, name=normalized_name, entity_id=normalized_id)
    elif normalized_type == "background":
        entity = _find_background(state, name=normalized_name, entity_id=normalized_id)
    else:
        entity = _find_effect(state, name=normalized_name, entity_id=normalized_id)

    label = normalized_name or normalized_id
    if entity is None:
        raise AppError(
            "asset_folder_entity_not_found",
            params={"name": label},
            fallback_message=f"Asset not found: {label}",
            http_status=404,
        )

    layout = _resolve_layout(state, project_root)

    if normalized_type == "character":
        if normalized_category == "sprites":
            return _resolve_prefixed_folder(
                entity=entity,
                fallback_name=label,
                resolver=lambda prefix: layout.media_dir("sprite", prefix),
            )
        return _resolve_prefixed_folder(
            entity=entity,
            fallback_name=label,
            resolver=lambda prefix: safe_child_path(
                layout.media_dir("speech", prefix),
                VOICE_REF_SUBDIR,
            ),
        )

    if normalized_type == "background":
        media_category = "backgrounds" if normalized_category == "images" else "bgm"
        return _resolve_prefixed_folder(
            entity=entity,
            fallback_name=label,
            resolver=lambda prefix: layout.media_dir(media_category, prefix),
        )

    effect_name = str(getattr(entity, "name", "") or "").strip()
    try:
        return effect_category_dir(effect_dir_for(layout, effect_name), normalized_category)
    except (ValueError, PermissionError) as exc:
        raise AppError(
            "asset_folder_invalid_request",
            fallback_message=f"Invalid effect folder name: {exc}",
            http_status=400,
        ) from exc


def open_asset_folder(
    state: Any,
    project_root: Path,
    *,
    entity_type: str,
    name: str,
    category: str,
    entity_id: str = "",
) -> dict[str, str]:
    """Ensure the managed asset directory exists and open it in the host file manager."""
    folder = resolve_asset_folder(
        state,
        project_root,
        entity_type=entity_type,
        name=name,
        category=category,
        entity_id=entity_id,
    )
    try:
        folder.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise AppError(
            "asset_folder_open_failed",
            params={"error": str(exc)},
            fallback_message=f"Failed to prepare asset folder {folder}: {exc}",
            http_status=500,
        ) from exc

    result = open_local_path(str(folder))
    if "error" in result:
        raise AppError(
            "asset_folder_open_failed",
            params={"error": str(result["error"])},
            fallback_message=f"Failed to open asset folder {folder}: {result['error']}",
            http_status=500,
        )
    return {"path": folder.as_posix()}
