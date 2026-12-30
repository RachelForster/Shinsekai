"""Pass-through character package (``.char`` / ``.cha``) export orchestration."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from copy import deepcopy
import json
import os
from pathlib import Path
import shutil
import tempfile
from typing import Any

import yaml

from config.models import Character
from core.packaging.character_package_assets import (
    bundle_media_file,
    bundle_mouth_sync,
    export_character_avatars,
    export_character_transitions,
    record_exported_path,
    resolve_existing_file,
)
from core.packaging.character_voice_refs import prepare_voice_references_for_export
from core.packaging.voice_sample import ignore_voice_design_batches
from core.packaging.zip_io import safe_package_name, write_directory_zip

RESERVED_CHARACTER_PACKAGE_FIELDS = frozenset(
    {"id", "display_name", "is_builtin", "pinned", "undeletable", "avatar_state_history"}
)


def _character_to_export_dict(character_or_config: Any) -> dict[str, Any]:
    """Serialize any Character or compatibility wrapper via Pass-Through model_dump."""
    if isinstance(character_or_config, Character):
        dumped = character_or_config.model_dump(
            mode="json",
            exclude=set(RESERVED_CHARACTER_PACKAGE_FIELDS),
        )
    elif hasattr(character_or_config, "to_character"):
        dumped = character_or_config.to_character().model_dump(
            mode="json",
            exclude=set(RESERVED_CHARACTER_PACKAGE_FIELDS),
        )
    elif hasattr(character_or_config, "model_dump"):
        dumped = character_or_config.model_dump(
            mode="json",
            exclude=set(RESERVED_CHARACTER_PACKAGE_FIELDS),
        )
    else:
        raw = (
            dict(character_or_config)
            if isinstance(character_or_config, Mapping)
            else dict(getattr(character_or_config, "__dict__", {}))
        )
        for reserved in RESERVED_CHARACTER_PACKAGE_FIELDS:
            raw.pop(reserved, None)
        dumped = deepcopy(raw)

    # Preserve legacy empty relation_graph representation & reset transitions for validated export.
    rel = dumped.get("relation_graph")
    if isinstance(rel, dict) and not rel.get("nodes") and not rel.get("edges"):
        dumped["relation_graph"] = {}
    dumped["sprite_transitions"] = []
    return dumped


def export_character_package(
    characters: Sequence[Any],
    output_path: str | os.PathLike[str],
    *,
    sprite_dir: Path,
    speech_dir: Path,
    model_dir: Path,
    project_root: Path | None = None,
) -> Path:
    """Export one or more characters and bundled media into a ``.char`` / ``.cha`` archive."""
    del model_dir  # Model weights live at configured paths collected from each character.
    from core.media.asset_import import ignore_pending_batches

    resolved_sprite_dir = sprite_dir.resolve(strict=False)
    inferred_root = (
        resolved_sprite_dir.parent.parent
        if resolved_sprite_dir.parent.name == "data"
        else resolved_sprite_dir.parent
    )
    effective_project_root = (
        project_root.resolve(strict=False) if project_root is not None else inferred_root
    )

    with tempfile.TemporaryDirectory(prefix="shinsekai-char-export-") as raw_temp:
        temp_dir = Path(raw_temp)
        manifest_data: dict[str, Any] = {"original_paths": {}}
        character_data_list: list[dict[str, Any]] = []

        for config in characters:
            char_data = _character_to_export_dict(config)
            prefix = safe_package_name(char_data.get("sprite_prefix", ""), "sprite_prefix")

            # 1) Voice model weights & reference audio.
            for key in ("gpt_model_path", "sovits_model_path", "refer_audio_path"):
                actual_model = resolve_existing_file(
                    char_data.get(key), project_root=effective_project_root
                )
                if actual_model is not None:
                    new_relative_path = Path("models") / actual_model.name
                    manifest_data["original_paths"][actual_model.name] = str(actual_model)
                    destination_path = temp_dir / new_relative_path
                    destination_path.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(actual_model, destination_path)
                    char_data[key] = str(new_relative_path)
                else:
                    char_data[key] = None

            # 2) Static sprites directory, speech directory, and mismatched asset rescue.
            sprite_source_dir = sprite_dir / prefix if prefix else None
            dest_sprite_root = temp_dir / "sprites" / prefix if prefix else None
            if sprite_source_dir is not None and sprite_source_dir.is_dir() and dest_sprite_root is not None:
                shutil.copytree(
                    sprite_source_dir,
                    dest_sprite_root,
                    dirs_exist_ok=True,
                    ignore=ignore_pending_batches,
                )

            speech_source_dir = speech_dir / prefix if prefix else None
            dest_speech_root = temp_dir / "speech" / prefix if prefix else None
            if speech_source_dir is not None and speech_source_dir.is_dir() and dest_speech_root is not None:
                shutil.copytree(
                    speech_source_dir, dest_speech_root, dirs_exist_ok=True,
                    ignore=ignore_voice_design_batches,
                )

            used_sprite_names: set[str] = (
                {p.name.casefold() for p in dest_sprite_root.iterdir()}
                if dest_sprite_root is not None and dest_sprite_root.is_dir()
                else set()
            )
            used_speech_names: set[str] = (
                {p.name.casefold() for p in dest_speech_root.iterdir()}
                if dest_speech_root is not None and dest_speech_root.is_dir()
                else set()
            )
            rescued_sprites: dict[Path, str] = {}
            rescued_voices: dict[Path, str] = {}
            exported_sprite_paths: dict[str, str] = {}

            sprites = char_data.get("sprites") or []
            normalized_sprites: list[dict[str, Any]] = []
            for sprite in sprites if isinstance(sprites, list) else []:
                sprite_data = (
                    sprite.model_dump(mode="json")
                    if hasattr(sprite, "model_dump")
                    else (
                        dict(sprite)
                        if isinstance(sprite, dict)
                        else {"path": str(getattr(sprite, "path", ""))}
                    )
                )
                actual_sprite: Path | None = None
                if sprite_data.get("path"):
                    raw_sprite_path = sprite_data["path"]
                    exported_rel, actual_sprite = bundle_media_file(
                        raw_sprite_path,
                        field_name="sprite path",
                        prefix=prefix,
                        project_root=effective_project_root,
                        source_dir=sprite_source_dir,
                        dest_root=dest_sprite_root,
                        used_top_names=used_sprite_names,
                        rescued_map=rescued_sprites,
                    )
                    sprite_data["path"] = exported_rel
                    record_exported_path(
                        exported_sprite_paths, raw_sprite_path, actual_sprite, exported_rel
                    )
                else:
                    sprite_data["path"] = ""

                if sprite_data.get("voice_path"):
                    exported_voice, _ = bundle_media_file(
                        sprite_data["voice_path"],
                        field_name="voice_path",
                        prefix=prefix,
                        project_root=effective_project_root,
                        source_dir=speech_source_dir,
                        dest_root=dest_speech_root,
                        used_top_names=used_speech_names,
                        rescued_map=rescued_voices,
                    )
                    sprite_data["voice_path"] = exported_voice

                bundle_mouth_sync(
                    sprite_data,
                    actual_sprite=actual_sprite,
                    sprite_dir=sprite_dir,
                    sprite_source_dir=sprite_source_dir,
                    dest_sprite_root=dest_sprite_root,
                    project_root=effective_project_root,
                )

                if sprite_data.get("voice_type") is None and "voice_type" in sprite_data:
                    del sprite_data["voice_type"]
                if "group" in sprite_data and not sprite_data["group"]:
                    del sprite_data["group"]
                normalized_sprites.append(sprite_data)
            if isinstance(sprites, list):
                char_data["sprites"] = normalized_sprites

            # 3) Verified sprite transition clips.
            export_character_transitions(
                config,
                char_data,
                prefix=prefix,
                sprite_dir=sprite_dir,
                sprite_source_dir=sprite_source_dir,
                dest_sprite_root=dest_sprite_root,
                temp_dir=temp_dir,
                project_root=effective_project_root,
                exported_sprite_paths=exported_sprite_paths,
            )

            # 4) Dynamic avatar banks & dependency closure.
            export_character_avatars(
                char_data,
                prefix=prefix,
                sprite_dir=sprite_dir,
                speech_dir=speech_dir,
                temp_dir=temp_dir,
                project_root=effective_project_root,
            )

            # 5) Multi-emotion voice references.
            prepare_voice_references_for_export(
                char_data,
                speech_dir=speech_dir,
                prefix=prefix,
                temp_dir=temp_dir,
                project_root=effective_project_root,
            )

            character_data_list.append(char_data)

        (temp_dir / "character.yaml").write_text(
            yaml.safe_dump(character_data_list, allow_unicode=True, sort_keys=False),
            encoding="utf-8",
        )
        (temp_dir / "manifest.json").write_text(
            json.dumps(manifest_data, indent=4, ensure_ascii=False),
            encoding="utf-8",
        )
        return write_directory_zip(temp_dir, output_path)


__all__ = [
    "RESERVED_CHARACTER_PACKAGE_FIELDS",
    "_character_to_export_dict",
    "export_character_package",
]
