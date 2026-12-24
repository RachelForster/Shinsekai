"""Persistence target adapters and media directory lookup for character use cases."""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
from typing import Any

from config.character_ops import (
    CharacterPersistenceTarget,
    ConfigManagerCharacterTarget,
)


class CatalogCharacterTarget:
    """Adapt ``CharacterCatalogPort`` to ``CharacterPersistenceTarget``."""

    def __init__(self, catalog: Any, *, uow: Any | None = None) -> None:
        self._catalog = catalog
        self._uow = uow if uow is not None else getattr(catalog, "_engine", None)

    def get_by_id(self, char_id: str) -> Any | None:
        return self._catalog.get(char_id)

    def get_by_name(self, name: str) -> Any | None:
        return self._catalog.get_by_name(name)

    def list_all(self) -> Any:
        return self._catalog.list_all()

    def ensure_self_persona(self) -> Any:
        return self._catalog.ensure_self_persona()

    def restore_self_persona(self) -> Any:
        restore = getattr(self._catalog, "restore_self_persona", None)
        return restore() if callable(restore) else self._catalog.ensure_self_persona()

    def save_character(self, character: Any) -> None:
        self._catalog.put(character.id, character)

    def save_characters(self, characters: Sequence[Any]) -> None:
        if not characters:
            return
        if self._uow is not None and hasattr(self._uow, "atomic"):
            with self._uow.atomic():
                for character in characters:
                    self._catalog.put(character.id, character)
            return
        for character in characters:
            self._catalog.put(character.id, character)

    def delete_character_record(self, character: Any) -> bool:
        return bool(self._catalog.delete(character.id))


def resolve_character_target(
    state: Any,
    *,
    characters: Any | None = None,
) -> CharacterPersistenceTarget:
    """Return the active ``CharacterPersistenceTarget`` for catalog or config storage."""
    stores = getattr(state, "stores", None)
    catalog = characters or getattr(stores, "characters", None)
    if catalog is not None:
        return CatalogCharacterTarget(catalog, uow=getattr(stores, "main_db", None))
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
