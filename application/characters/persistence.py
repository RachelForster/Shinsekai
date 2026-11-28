"""Persistence target adapters and media directory lookup for character use cases."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from config.character_ops import (
    CharacterPersistenceTarget,
    ConfigManagerCharacterTarget,
)


class CatalogCharacterTarget:
    """Adapt ``CharacterCatalogPort`` to ``CharacterPersistenceTarget``."""

    def __init__(self, catalog: Any) -> None:
        self._catalog = catalog

    def get_by_id(self, char_id: str) -> Any | None:
        return self._catalog.get(char_id)

    def get_by_name(self, name: str) -> Any | None:
        return self._catalog.get_by_name(name)

    def list_all(self) -> Any:
        return self._catalog.list_all()

    def ensure_self_persona(self) -> Any:
        return self._catalog.ensure_self_persona()

    def save_character(self, character: Any) -> None:
        self._catalog.put(character.id, character)

    def delete_character_record(self, character: Any) -> bool:
        return bool(self._catalog.delete(character.id))


def resolve_character_target(
    state: Any,
    *,
    characters: Any | None = None,
) -> CharacterPersistenceTarget:
    """Return the active ``CharacterPersistenceTarget`` for catalog or config storage."""
    catalog = characters or getattr(getattr(state, "stores", None), "characters", None)
    if catalog is not None:
        return CatalogCharacterTarget(catalog)
    return ConfigManagerCharacterTarget(state.config_manager)


def resolve_character_media_dir(state: Any, project_root: Path, category: str) -> Path:
    """Resolve managed character media directory through ``StorageLayout`` when available."""
    stores = getattr(state, "stores", None)
    layout = getattr(stores, "layout", None) if stores is not None else None
    if layout is not None:
        return Path(layout.media_dir(category))
    return project_root / "data" / category


def refresh_characters_catalog(state: Any) -> None:
    """Reload config-manager views after a character mutation."""
    config_manager = getattr(state, "config_manager", None)
    if config_manager is None:
        return
    refresh = getattr(config_manager, "refresh_characters", None)
    if callable(refresh):
        refresh()
    else:
        config_manager.reload()
