"""Background resource-management use cases.

The HTTP bridge owns request/response transport.  This module owns operations
that combine background configuration with managed files or package I/O.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Iterable

from application.backgrounds.package_transfer import (
    BackgroundExportResult,
    export_background_package_asset,
    import_background_packages,
)
from application.media.resource_paths import MediaResourcePaths
from application.runtime.state import _jsonify
from config.background_ops.manager import BackgroundManager
from core.storage.prefix_relocation_journal import FilePrefixRelocationJournal
from i18n import is_operation_error_message
from config.background_ops import (
    BACKGROUND_MUTATION_LOCK,
    BackgroundProfileError,
    delete_all_background_bgms,
    delete_all_background_sprites,
    delete_background_and_assets,
    delete_single_background_bgm,
    delete_single_background_sprite,
    save_background_patch,
    upload_background_bgms,
    upload_background_sprites,
)


class _CatalogBackgroundTarget:
    """Adapt ``BackgroundCatalogPort`` to ``BackgroundPersistenceTarget``."""

    def __init__(self, catalog: Any) -> None:
        self._catalog = catalog

    def get_by_id(self, bg_id: str) -> Any | None:
        return self._catalog.get(bg_id)

    def get_by_name(self, name: str) -> Any | None:
        return self._catalog.get_by_name(name)

    def list_all(self) -> Any:
        return self._catalog.list_all()

    def save_background(self, background: Any) -> None:
        self._catalog.put(background.id, background)

    def delete_background_record(self, background: Any) -> bool:
        return bool(self._catalog.delete(background.id))


class BackgroundOperation(str, Enum):
    SAVE = "save"
    SAVE_IMAGE_TAGS = "save-image-tags"
    SAVE_BGM_TAGS = "save-bgm-tags"
    DELETE = "delete"
    UPLOAD_IMAGES = "upload-images"
    UPLOAD_BGM = "upload-bgm"
    DELETE_IMAGE = "delete-image"
    DELETE_ALL_IMAGES = "delete-all-images"
    DELETE_BGM = "delete-bgm"
    DELETE_ALL_BGM = "delete-all-bgm"
    IMPORT = "import"
    EXPORT = "export"


@dataclass(frozen=True)
class BackgroundRequest:
    operation: BackgroundOperation
    payload: dict[str, Any]


def parse_background_request(
    operation: BackgroundOperation,
    payload: dict[str, Any],
) -> BackgroundRequest:
    if not isinstance(payload, dict):
        raise ValueError("background payload must be an object")
    return BackgroundRequest(operation=operation, payload=dict(payload))


class BackgroundUseCase:
    """Single application entry point for background resource mutations."""

    _mutation_lock = BACKGROUND_MUTATION_LOCK

    def __init__(
        self,
        state: Any,
        *,
        file_access_roots: Iterable[Path] = (),
        backgrounds: Any | None = None,
    ):
        self._state = state
        self._backgrounds = backgrounds or getattr(getattr(state, "stores", None), "backgrounds", None)
        project_root = Path(getattr(state, "project_root_dir", "") or Path.cwd())
        self._resource_paths = MediaResourcePaths(
            project_root,
            file_access_roots=file_access_roots,
        )

    def execute(self, request: BackgroundRequest) -> Any:
        handlers = {
            BackgroundOperation.SAVE: self._save,
            BackgroundOperation.SAVE_IMAGE_TAGS: self._save_image_tags,
            BackgroundOperation.SAVE_BGM_TAGS: self._save_bgm_tags,
            BackgroundOperation.DELETE: self._delete,
            BackgroundOperation.UPLOAD_IMAGES: self._upload_images,
            BackgroundOperation.UPLOAD_BGM: self._upload_bgm,
            BackgroundOperation.DELETE_IMAGE: self._delete_image,
            BackgroundOperation.DELETE_ALL_IMAGES: self._delete_all_images,
            BackgroundOperation.DELETE_BGM: self._delete_bgm,
            BackgroundOperation.DELETE_ALL_BGM: self._delete_all_bgm,
            BackgroundOperation.IMPORT: self._import_packages,
            BackgroundOperation.EXPORT: self._export_package,
        }
        with self._mutation_lock:
            return handlers[request.operation](request.payload)

    def _catalog_target(self) -> _CatalogBackgroundTarget | None:
        if self._backgrounds is None:
            return None
        return _CatalogBackgroundTarget(self._backgrounds)

    def _media_dir(self, category: str) -> Path:
        stores = getattr(self._state, "stores", None)
        layout = getattr(stores, "layout", None) if stores is not None else None
        if layout is not None:
            return Path(layout.media_dir(category))
        return self._resource_paths.project_root / "data" / category

    def _background(self, name: str) -> Any:
        if self._backgrounds is not None:
            background = self._backgrounds.get_by_name(name)
        else:
            background = self._state.config_manager.get_background_by_name(name)
        if background is None:
            raise KeyError(f"background not found: {name}")
        return background

    def _refresh_backgrounds_catalog(self) -> None:
        config_manager = getattr(self._state, "config_manager", None)
        if config_manager is None:
            return
        refresh = getattr(config_manager, "refresh_backgrounds", None)
        if callable(refresh):
            refresh()
        else:
            config_manager.reload()

    def _after_reload(self, name: str) -> dict[str, Any]:
        self._refresh_backgrounds_catalog()
        return _jsonify(self._background(name))

    def _files(self, raw_paths: Any) -> list[Any]:
        return [
            SimpleNamespace(name=str(path))
            for path in self._resource_paths.input_files(
                raw_paths,
                field="background file",
            )
        ]

    def _save(self, payload: dict[str, Any]) -> dict[str, Any]:
        body = payload.get("background", payload)
        if not isinstance(body, dict):
            raise ValueError("background payload must be an object")
        name = str(body.get("name") or "").strip()
        original_name = str(payload.get("originalName") or "").strip() or None
        target_id = str(payload.get("id") or body.get("id") or "").strip() or None

        target = self._catalog_target()
        mgr = getattr(self._state, "background_manager", None)
        if target is not None:
            stores = getattr(self._state, "stores", None)
            layout = getattr(stores, "layout", None) if stores is not None else None
            state_dir = (
                Path(layout.state_dir)
                if layout is not None
                else (self._resource_paths.project_root / "data" / "state")
            )
            try:
                saved, _renamed, _created = save_background_patch(
                    target,
                    body,
                    original_name=original_name,
                    target_id=target_id,
                    upload_dir=self._media_dir("backgrounds"),
                    bgm_dir=self._media_dir("bgm"),
                    project_root=self._resource_paths.project_root,
                    relocation_journal=FilePrefixRelocationJournal(state_dir),
                )
            except BackgroundProfileError as exc:
                raise RuntimeError(str(exc)) from exc
            self._refresh_backgrounds_catalog()
            return _jsonify(saved)

        if isinstance(mgr, BackgroundManager) and "add_background" not in getattr(mgr, "__dict__", {}):
            try:
                saved, _renamed, _created = mgr.save_background_patch(
                    body,
                    original_name=original_name,
                    target_id=target_id,
                )
            except BackgroundProfileError as exc:
                raise RuntimeError(str(exc)) from exc
            self._refresh_backgrounds_catalog()
            return _jsonify(saved)

        prefix = str(body.get("sprite_prefix") or "temp").strip() or "temp"
        message, _names = mgr.add_background(
            name,
            prefix,
            edit_as_name=original_name,
            bg_tags=str(body.get("bg_tags") or ""),
            bgm_tags=str(body.get("bgm_tags") or ""),
        )
        if is_operation_error_message(message):
            raise RuntimeError(message)
        self._refresh_backgrounds_catalog()
        saved_obj = self._state.config_manager.get_background_by_name(name)
        if saved_obj is None:
            raise RuntimeError(message)
        return _jsonify(saved_obj)

    def _persist_background(self, background: Any) -> None:
        if self._backgrounds is not None and getattr(background, "id", None):
            self._backgrounds.put(background.id, background)
        else:
            self._state.config_manager.save_background_config()

    def _update_background_fields(self, name: str, **updates: Any) -> dict[str, Any]:
        background = self._background(name)
        bg_id = getattr(background, "id", None)
        patch_fn = (
            getattr(self._backgrounds, "patch", None)
            if self._backgrounds is not None
            else None
        )
        if self._backgrounds is not None and bg_id and callable(patch_fn):
            patch_fn(bg_id, lambda current: current.model_copy(update=updates))
        else:
            for field, value in updates.items():
                setattr(background, field, value)
            self._persist_background(background)
        return self._after_reload(name)

    def _save_image_tags(self, payload: dict[str, Any]) -> dict[str, Any]:
        name = str(payload.get("name") or "").strip()
        if not name:
            raise ValueError("background name is required")
        return self._update_background_fields(name, bg_tags=str(payload.get("bgTags") or ""))

    def _save_bgm_tags(self, payload: dict[str, Any]) -> dict[str, Any]:
        name = str(payload.get("name") or "").strip()
        if not name:
            raise ValueError("background name is required")
        return self._update_background_fields(name, bgm_tags=str(payload.get("bgmTags") or ""))

    def _delete(self, payload: dict[str, Any]) -> dict[str, Any]:
        name = str(payload.get("name") or "").strip()
        target = self._catalog_target()
        if target is not None:
            message, names = delete_background_and_assets(
                target,
                name,
                upload_dir=self._media_dir("backgrounds"),
                bgm_dir=self._media_dir("bgm"),
            )
            self._refresh_backgrounds_catalog()
        else:
            message, names = self._state.background_manager.delete_background(name)
        if is_operation_error_message(message):
            raise RuntimeError(message)
        return {"message": message, "names": names}

    def _upload_images(self, payload: dict[str, Any]) -> dict[str, Any]:
        name = str(payload.get("name") or "").strip()
        files = self._files(payload.get("paths") or [])
        bg_tags = str(payload.get("bgTags") or "")
        target = self._catalog_target()
        if target is not None:
            message, _paths, _tags = upload_background_sprites(
                target,
                name,
                files,
                bg_tags,
                upload_dir=self._media_dir("backgrounds"),
            )
        else:
            message, _paths, _tags = self._state.background_manager.upload_sprites(
                name,
                files,
                bg_tags,
            )
        if is_operation_error_message(message):
            raise RuntimeError(message)
        return self._after_reload(name)

    def _upload_bgm(self, payload: dict[str, Any]) -> dict[str, Any]:
        name = str(payload.get("name") or "").strip()
        files = self._files(payload.get("paths") or [])
        target = self._catalog_target()
        if target is not None:
            raw_bgm_tags = payload.get("bgmTags")
            bgm_tags = str(raw_bgm_tags) if raw_bgm_tags else None
            message, _paths, _tags = upload_background_bgms(
                target,
                name,
                files,
                bgm_dir=self._media_dir("bgm"),
                bgm_tags=bgm_tags,
            )
        else:
            background = self._background(name)
            background.bgm_tags = str(payload.get("bgmTags") or background.bgm_tags or "")
            self._state.config_manager.save_background_config()
            message, _dataframe, _tags = self._state.background_manager.upload_bgms(name, files)
        if is_operation_error_message(message):
            raise RuntimeError(message)
        return self._after_reload(name)

    def _delete_image(self, payload: dict[str, Any]) -> dict[str, Any]:
        name = str(payload.get("name") or "").strip()
        index = int(payload.get("index") or 0)
        target = self._catalog_target()
        if target is not None:
            message, _paths, _tags = delete_single_background_sprite(target, name, index)
        else:
            message, _paths, _tags = self._state.background_manager.delete_single_sprite(name, index)
        if is_operation_error_message(message):
            raise RuntimeError(message)
        return self._after_reload(name)

    def _delete_all_images(self, payload: dict[str, Any]) -> dict[str, Any]:
        name = str(payload.get("name") or "").strip()
        target = self._catalog_target()
        if target is not None:
            message, _paths, _tags = delete_all_background_sprites(
                target,
                name,
                upload_dir=self._media_dir("backgrounds"),
            )
        else:
            message, _paths, _tags = self._state.background_manager.delete_all_sprites(name)
        if is_operation_error_message(message):
            raise RuntimeError(message)
        return self._after_reload(name)

    def _delete_bgm(self, payload: dict[str, Any]) -> dict[str, Any]:
        name = str(payload.get("name") or "").strip()
        index = int(payload.get("index") or 0)
        target = self._catalog_target()
        if target is not None:
            message, _paths, _tags = delete_single_background_bgm(target, name, index)
        else:
            message, _paths, _tags = self._state.background_manager.delete_single_bgm(name, index)
        if is_operation_error_message(message):
            raise RuntimeError(message)
        return self._after_reload(name)

    def _delete_all_bgm(self, payload: dict[str, Any]) -> dict[str, Any]:
        name = str(payload.get("name") or "").strip()
        target = self._catalog_target()
        if target is not None:
            message, _paths, _tags = delete_all_background_bgms(
                target,
                name,
                bgm_dir=self._media_dir("bgm"),
            )
        else:
            message, _paths, _tags = self._state.background_manager.delete_all_bgms(name)
        if is_operation_error_message(message):
            raise RuntimeError(message)
        return self._after_reload(name)

    def _import_packages(self, payload: dict[str, Any]) -> list[dict[str, Any]]:
        return import_background_packages(self, payload)

    def _export_package(self, payload: dict[str, Any]) -> BackgroundExportResult:
        return export_background_package_asset(self, payload)
