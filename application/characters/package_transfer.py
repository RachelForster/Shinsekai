"""Character archive import and export operations."""

from __future__ import annotations

from dataclasses import dataclass
import inspect
from pathlib import Path
from typing import Any

from application.runtime.state import _jsonify


@dataclass(frozen=True, slots=True)
class CharacterExportResult:
    """Transport-neutral reference to an exported character package."""

    path: str


def _resolve_package_base_dir(use_case: Any) -> Path:
    stores = getattr(use_case._state, "stores", None)
    layout = getattr(stores, "layout", None) if stores is not None else None
    if layout is not None and getattr(layout, "project_root", None) is not None:
        return Path(layout.project_root)
    return Path(use_case._resource_paths.project_root)


def _resolve_package_media_dirs(use_case: Any) -> tuple[Path, Path, Path]:
    from tools import file_util

    stores = getattr(use_case._state, "stores", None)
    project_root = use_case._resource_paths.project_root
    default_data = Path("./data")
    sprite_dir = (
        Path(file_util.SPRITE_DIR)
        if file_util.SPRITE_DIR != default_data / "sprite"
        else (stores.layout.media_dir("sprite") if stores is not None else project_root / "data" / "sprite")
    )
    speech_dir = (
        Path(file_util.SPEECH_DIR)
        if file_util.SPEECH_DIR != default_data / "speech"
        else (stores.layout.media_dir("speech") if stores is not None else project_root / "data" / "speech")
    )
    model_dir = (
        Path(file_util.MODEL_DIR)
        if file_util.MODEL_DIR != default_data / "models"
        else (stores.layout.media_dir("models") if stores is not None else project_root / "data" / "models")
    )
    return sprite_dir, speech_dir, model_dir


def import_character_packages(use_case: Any, payload: dict[str, Any]) -> list[dict[str, Any]]:
    import logging
    from application.knowledge.import_lorebook import import_embedded_lorebook
    from core.packaging.character_card_import import stage_character_card_import
    from core.packaging.character_card_parser import detect_character_import_kind
    from core.packaging.character_package import stage_character_package_import
    from core.packaging.zip_io import rollback_staged_assets

    files = use_case._files(payload.get("paths") or [])
    stores = getattr(use_case._state, "stores", None)
    base_dir = _resolve_package_base_dir(use_case)
    sprite_dir, speech_dir, model_dir = _resolve_package_media_dirs(use_case)

    existing_source = (
        stores.characters.list_all()
        if stores is not None
        else (getattr(getattr(use_case._state.config_manager, "config", None), "characters", None) or ())
    )
    existing_names = {c.name for c in existing_source if getattr(c, "name", "")}
    existing_prefixes = {c.sprite_prefix for c in existing_source if getattr(c, "sprite_prefix", "")}

    imported = []
    created_dirs: list[Path] = []
    embedded_lorebooks = []
    source_formats: dict[str, str] = {}
    committed = False
    try:
        for item in files:
            kind = detect_character_import_kind(Path(item.name))
            if kind == "shinsekai_package":
                staged = stage_character_package_import(
                    item.name,
                    existing_names=existing_names,
                    existing_prefixes=existing_prefixes,
                    sprite_dir=sprite_dir,
                    speech_dir=speech_dir,
                    model_dir=model_dir,
                    cwd_base=Path.cwd(),
                )
            else:
                staged = stage_character_card_import(
                    item.name,
                    existing_names=existing_names,
                    existing_prefixes=existing_prefixes,
                    sprite_dir=sprite_dir,
                    cwd_base=base_dir,
                )
            created_dirs.extend(staged.created_dirs)
            imported.extend(staged.characters)
            embedded_lorebooks.extend(staged.embedded_lorebooks)
            source_formats.update(staged.source_formats)
            for char in staged.characters:
                existing_names.add(char.name)
                existing_prefixes.add(char.sprite_prefix)

        if stores is not None:
            with stores.main_db.atomic():
                for char in imported:
                    stores.characters.put(char.id, char)
            committed = True
            use_case._refresh_characters_catalog()
        else:
            chars = getattr(use_case._state.config_manager.config, "characters", None)
            if isinstance(chars, list):
                chars.extend(imported)
            use_case._state.config_manager.save_characters_config()
            committed = True
            use_case._refresh_characters_catalog()
    except BaseException:
        if not committed:
            rollback_staged_assets(created_dirs)
        raise

    lorebook_results: dict[str, dict[str, Any]] = {}
    binding_store = getattr(stores, "knowledge_bindings", None) if stores is not None else None
    transfer_logger = logging.getLogger(__name__)
    for entry in embedded_lorebooks:
        try:
            lorebook_results[entry.character_id] = import_embedded_lorebook(
                entry.lorebook,
                character_name=entry.character_name,
                binding_store=binding_store,
            )
        except Exception as exc:
            transfer_logger.warning(
                "Failed to import embedded lorebook for character %s: %s",
                entry.character_name,
                exc,
                exc_info=True,
            )
            lorebook_results[entry.character_id] = {
                "status": "error",
                "knowledgeId": None,
                "entryCount": len(entry.lorebook.entries),
                "savedCount": 0,
                "duplicateCount": 0,
                "bound": False,
                "error": str(exc),
            }

    results: list[dict[str, Any]] = []
    for char in imported:
        item_dict = _jsonify(char)
        if char.id in source_formats:
            item_dict["import_meta"] = {
                "sourceFormat": source_formats[char.id],
                "spriteCount": len(char.sprites),
                "lorebook": lorebook_results.get(char.id),
            }
        results.append(item_dict)
    return results


def export_character_package_asset(
    use_case: Any, payload: dict[str, Any]
) -> CharacterExportResult:
    name = str(payload.get("name") or "")
    character = use_case._character(name)
    from tools import file_util

    output, relative = use_case._resource_paths.export_target(name, ".char")
    export_fn = file_util.export_character
    params = inspect.signature(export_fn).parameters
    if {"sprite_dir", "speech_dir", "model_dir"}.issubset(params):
        sprite_dir, speech_dir, model_dir = _resolve_package_media_dirs(use_case)
        extra_kwargs: dict[str, Any] = {
            "sprite_dir": sprite_dir,
            "speech_dir": speech_dir,
            "model_dir": model_dir,
        }
        if "project_root" in params:
            extra_kwargs["project_root"] = use_case._resource_paths.project_root
        export_fn(
            [character],
            output.as_posix(),
            open_folder=False,
            **extra_kwargs,
        )
    else:
        export_fn([character], output.as_posix(), open_folder=False)
    return CharacterExportResult(path=relative)
