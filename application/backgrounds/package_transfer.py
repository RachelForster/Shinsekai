"""Background archive import and export operations."""

from __future__ import annotations

from dataclasses import dataclass
import inspect
from pathlib import Path
from typing import Any

from application.runtime.state import _jsonify


@dataclass(frozen=True, slots=True)
class BackgroundExportResult:
    """Transport-neutral reference to an exported background package."""

    path: str


def _resolve_package_media_dirs(use_case: Any) -> tuple[Path, Path]:
    from tools import file_util

    stores = getattr(use_case._state, "stores", None)
    layout = getattr(stores, "layout", None) if stores is not None else None
    project_root = use_case._resource_paths.project_root
    default_data = Path("./data")
    bg_upload_dir = (
        Path(file_util.BACKGROUND_UPLOAD_DIR)
        if file_util.BACKGROUND_UPLOAD_DIR != default_data / "backgrounds"
        else (
            Path(layout.media_dir("backgrounds"))
            if layout is not None
            else project_root / "data" / "backgrounds"
        )
    )
    bgm_upload_dir = (
        Path(file_util.BGM_UPLOAD_DIR)
        if file_util.BGM_UPLOAD_DIR != default_data / "bgm"
        else (
            Path(layout.media_dir("bgm"))
            if layout is not None
            else project_root / "data" / "bgm"
        )
    )
    return bg_upload_dir, bgm_upload_dir


def import_background_packages(use_case: Any, payload: dict[str, Any]) -> list[dict[str, Any]]:
    files = use_case._files(payload.get("paths") or [])
    from core.packaging.background_package import stage_background_package_import
    from core.packaging.zip_io import rollback_staged_assets

    stores = getattr(use_case._state, "stores", None)
    bg_upload_dir, bgm_upload_dir = _resolve_package_media_dirs(use_case)

    existing = list(
        stores.backgrounds.list_all()
        if stores is not None
        else use_case._state.config_manager.config.background_list
    )
    imported = []
    created_dirs: list[Path] = []
    committed = False
    try:
        for item in files:
            staged = stage_background_package_import(
                item.name,
                existing_configs=[*existing, *imported],
                background_upload_dir=bg_upload_dir,
                bgm_upload_dir=bgm_upload_dir,
            )
            created_dirs.extend(staged.created_dirs)
            imported.extend(staged.backgrounds)

        if stores is not None:
            with stores.main_db.atomic():
                for bg in imported:
                    stores.backgrounds.put(bg.id, bg)
            committed = True
            use_case._refresh_backgrounds_catalog()
        else:
            target_list = use_case._state.config_manager.config.background_list
            for background in imported:
                if background not in target_list:
                    target_list.append(background)
            use_case._state.config_manager.save_background_config()
            committed = True
            use_case._refresh_backgrounds_catalog()
        return [_jsonify(item) for item in imported]
    except BaseException:
        if not committed:
            rollback_staged_assets(created_dirs)
        raise


def export_background_package_asset(
    use_case: Any, payload: dict[str, Any]
) -> BackgroundExportResult:
    name = str(payload.get("name") or "")
    background = use_case._background(name)
    from tools import file_util

    output, relative = use_case._resource_paths.export_target(name, ".bg")
    export_fn = file_util.export_background
    params = inspect.signature(export_fn).parameters
    if {"background_upload_dir", "bgm_upload_dir"}.issubset(params):
        bg_upload_dir, bgm_upload_dir = _resolve_package_media_dirs(use_case)
        extra_kwargs: dict[str, Any] = {
            "background_upload_dir": bg_upload_dir,
            "bgm_upload_dir": bgm_upload_dir,
        }
        if "project_root" in params:
            extra_kwargs["project_root"] = use_case._resource_paths.project_root
        if "allowed_roots" in params:
            extra_kwargs["allowed_roots"] = use_case._resource_paths.file_access_roots
        export_fn(
            [background],
            output.as_posix(),
            open_folder=False,
            **extra_kwargs,
        )
    else:
        export_fn([background], output.as_posix(), open_folder=False)
    return BackgroundExportResult(path=relative)


__all__ = [
    "BackgroundExportResult",
    "export_background_package_asset",
    "import_background_packages",
]
