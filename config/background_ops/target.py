"""Persistence target abstractions decoupling background operations from storage backends."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from functools import wraps
import os
from threading import RLock
from typing import Any, Protocol, TypeVar, runtime_checkable

from config.character_ops.target import _sync_pydantic_model_in_place
from config.models import Background, Sprite

_F = TypeVar("_F", bound=Callable[..., Any])

BACKGROUND_MUTATION_LOCK = RLock()


def _with_background_lock(fn: _F) -> _F:
    """Serialize background read-modify-write mutations across direct and legacy callers."""

    @wraps(fn)
    def _wrapped(*args: Any, **kwargs: Any) -> Any:
        with BACKGROUND_MUTATION_LOCK:
            return fn(*args, **kwargs)

    return _wrapped  # type: ignore[return-value]


class BackgroundProfileError(ValueError):
    """Domain validation or uniqueness conflict raised during background mutations."""


@runtime_checkable
class BackgroundPersistenceTarget(Protocol):
    """Minimal storage contract consumed by domain background operations."""

    def get_by_id(self, bg_id: str) -> Background | None: ...

    def get_by_name(self, name: str) -> Background | None: ...

    def list_all(self) -> Sequence[Background]: ...

    def save_background(self, background: Background) -> None: ...

    def delete_background_record(self, background: Background) -> bool: ...


class ConfigManagerBackgroundTarget:
    """Adapter backing ``BackgroundPersistenceTarget`` with a ``ConfigManager`` or test double."""

    def __init__(
        self,
        config_manager: Any,
        *,
        save_fn: Callable[[], None] | None = None,
        custom_save: bool = False,
    ) -> None:
        self._cm = config_manager
        self._save_fn = save_fn or config_manager.save_background_config
        self._custom_save = custom_save or (
            "save_background_config" in getattr(config_manager, "__dict__", {})
        )
        self._seen_by_id: dict[str, Background] = {}

    def _row_backend(self) -> Any | None:
        if self._custom_save:
            return None
        backend = getattr(self._cm, "active_backend", None)
        return backend if backend is not None and hasattr(backend, "put_background") else None

    def _remember(self, background: Background | None) -> Background | None:
        if background is not None:
            bg_id = str(getattr(background, "id", "") or "").strip()
            if bg_id:
                self._seen_by_id[bg_id] = background
        return background

    def _backgrounds_list(self) -> list[Background] | None:
        try:
            items = self._cm.config.background_list
        except Exception:
            return None
        return items if isinstance(items, list) else None

    def list_all(self) -> list[Background]:
        backend = self._row_backend()
        if backend is not None:
            return list(backend.list_backgrounds())
        items = self._backgrounds_list()
        if items is not None:
            return list(items)
        return list(self._seen_by_id.values())

    def get_by_id(self, bg_id: str) -> Background | None:
        cleaned = str(bg_id or "").strip()
        if not cleaned:
            return None
        backend = self._row_backend()
        if backend is not None:
            return self._remember(backend.get_background_by_id(cleaned))
        for item in self.list_all():
            if str(getattr(item, "id", "") or "") == cleaned:
                return self._remember(item)
        return self._seen_by_id.get(cleaned)

    def get_by_name(self, name: str) -> Background | None:
        backend = self._row_backend()
        if backend is not None:
            return self._remember(backend.get_background_by_name(name))
        return self._remember(self._cm.get_background_by_name(name))

    def _find_list_entry(
        self,
        items: list[Background],
        background: Background,
    ) -> Background | None:
        target_id = getattr(background, "id", None)
        for item in items:
            if item is background or (target_id and getattr(item, "id", None) == target_id):
                return item
        for item in items:
            if getattr(item, "name", None) == background.name:
                return item
        return None

    def save_background(self, background: Background) -> None:
        backend = self._row_backend()
        if backend is not None:
            items = self._backgrounds_list()
            mem_entry = self._find_list_entry(items, background) if items is not None else None
            backend.put_background(background)
            if mem_entry is not None:
                _sync_pydantic_model_in_place(mem_entry, background)
            refresh = getattr(self._cm, "refresh_backgrounds", None)
            if callable(refresh):
                refresh()
            return

        items = self._backgrounds_list()
        if items is not None:
            existing = self._find_list_entry(items, background)
        else:
            bg_id = str(getattr(background, "id", "") or "").strip()
            existing = (self._seen_by_id.get(bg_id) if bg_id else None) or self.get_by_name(background.name)
        if existing is not None:
            prev_dict = dict(existing.__dict__)
            prev_fields = (
                set(existing.__pydantic_fields_set__)
                if hasattr(existing, "__pydantic_fields_set__")
                else None
            )
            _sync_pydantic_model_in_place(existing, background)
            try:
                self._save_fn()
            except Exception as exc:
                if not getattr(exc, "published", False):
                    existing.__dict__.clear()
                    existing.__dict__.update(prev_dict)
                    if prev_fields is not None:
                        object.__setattr__(existing, "__pydantic_fields_set__", prev_fields)
                raise
            return

        if items is None:
            self._save_fn()
            return

        items.append(background)
        try:
            self._save_fn()
        except Exception as exc:
            if not getattr(exc, "published", False):
                try:
                    items.remove(background)
                except ValueError:
                    pass
            raise

    def delete_background_record(self, background: Background) -> bool:
        backend = self._row_backend()
        if backend is not None:
            deleted = bool(backend.delete_background(background.id))
            if deleted:
                refresh = getattr(self._cm, "refresh_backgrounds", None)
                if callable(refresh):
                    refresh()
            return deleted

        items = self._backgrounds_list()
        if items is None:
            return False
        existing = self._find_list_entry(items, background)
        if existing is None:
            return False
        items.remove(existing)
        try:
            self._save_fn()
        except Exception as exc:
            if not getattr(exc, "published", False):
                items.append(existing)
            raise
        return True


def _sprite_path(sprite: Sprite | dict[str, Any]) -> str:
    return sprite.path if isinstance(sprite, Sprite) else str(sprite.get("path", "") or "")


def _other_backgrounds_sharing_prefix(
    target: BackgroundPersistenceTarget,
    sprite_prefix: str,
    *,
    exclude_id: str | None = None,
    exclude_name: str = "",
) -> list[Background]:
    normalized = str(sprite_prefix or "").strip().lower()
    if not normalized:
        return []
    others: list[Background] = []
    for item in target.list_all():
        if exclude_id and getattr(item, "id", None) == exclude_id:
            continue
        if exclude_name and item.name == exclude_name:
            continue
        if str(getattr(item, "sprite_prefix", "") or "").strip().lower() == normalized:
            others.append(item)
    return others


def _unlink_unshared_files(paths: list[str], retained_paths: set[str]) -> None:
    retained_norm = {os.path.normcase(os.path.abspath(p)) for p in retained_paths if p}
    for raw in paths:
        if not raw:
            continue
        norm = os.path.normcase(os.path.abspath(raw))
        if norm in retained_norm:
            continue
        if os.path.isfile(raw):
            try:
                os.remove(raw)
            except OSError:
                pass
