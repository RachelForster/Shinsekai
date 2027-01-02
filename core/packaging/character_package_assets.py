"""Asset resolution and per-category bundlers for character archive export."""

from __future__ import annotations

from collections.abc import Mapping
import json
import os
from pathlib import Path
import shutil
from typing import Any

from core.packaging.zip_io import (
    available_package_filename,
    safe_package_basename_or_legacy_absolute,
    safe_package_relpath,
)
from core.sprite.transitions import field as transition_field, valid_transitions
from sdk.host.path_utils import safe_existing_file_path


def norm_lookup_key(raw_path: str | os.PathLike[str] | None) -> str:
    text = str(raw_path or "").strip()
    if not text:
        return ""
    resolved = str(Path(text).resolve(strict=False)).replace("\\", "/")
    return resolved.casefold() if os.name == "nt" else resolved


def resolve_existing_file(
    raw_path: Any,
    *,
    project_root: Path | None,
    fallback_dir: Path | None = None,
) -> Path | None:
    text = str(raw_path or "").strip()
    if not text:
        return None
    candidate = Path(text)
    if candidate.is_file():
        return candidate.resolve(strict=False)
    if not candidate.is_absolute() and project_root is not None:
        under_root = project_root / candidate
        if under_root.is_file():
            return under_root.resolve(strict=False)
    if fallback_dir is not None and fallback_dir.is_dir():
        try:
            rel = safe_package_relpath(text, "asset path")
            under_rel = fallback_dir / rel
            if under_rel.is_file():
                return under_rel.resolve(strict=False)
        except ValueError:
            pass
        try:
            basename = safe_package_basename_or_legacy_absolute(text, "asset path")
            under_dir = fallback_dir / basename
            if under_dir.is_file():
                return under_dir.resolve(strict=False)
        except ValueError:
            pass
    return None


def bundle_media_file(
    raw_path: str,
    *,
    field_name: str,
    prefix: str,
    project_root: Path | None,
    source_dir: Path | None,
    dest_root: Path | None,
    used_top_names: set[str],
    rescued_map: dict[Path, str],
) -> tuple[str, Path | None]:
    """Resolve an image or voice file on disk, copying mismatched files into ``dest_root``."""
    actual = resolve_existing_file(raw_path, project_root=project_root, fallback_dir=source_dir)
    if actual is None or not prefix or source_dir is None or dest_root is None:
        return safe_package_basename_or_legacy_absolute(raw_path, field_name), actual

    source_resolved = source_dir.resolve(strict=False)
    try:
        rel = actual.relative_to(source_resolved)
        rel_posix = rel.as_posix()
        dest_file = dest_root / rel
        if not dest_file.exists():
            dest_file.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(actual, dest_file)
        used_top_names.add(rel.parts[0].casefold())
        return rel_posix, actual
    except ValueError:
        pass

    if actual in rescued_map:
        return rescued_map[actual], actual

    pkg_name = available_package_filename(actual.name, used_top_names)
    used_top_names.add(pkg_name.casefold())
    dest_file = dest_root / pkg_name
    dest_file.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(actual, dest_file)
    rescued_map[actual] = pkg_name
    return pkg_name, actual


def record_exported_path(
    mapping: dict[str, str],
    raw_path: Any,
    actual: Path | None,
    exported_rel: str,
) -> None:
    raw_text = str(raw_path or "").strip()
    if raw_text:
        mapping[raw_text] = exported_rel
        mapping[norm_lookup_key(raw_text)] = exported_rel
    if actual is not None:
        mapping[str(actual)] = exported_rel
        mapping[actual.as_posix()] = exported_rel
        mapping[norm_lookup_key(actual)] = exported_rel


def bundle_mouth_sync(
    sprite_data: dict[str, Any],
    *,
    actual_sprite: Path | None,
    sprite_dir: Path,
    sprite_source_dir: Path | None,
    dest_sprite_root: Path | None,
    project_root: Path | None,
) -> None:
    """Validate and bundle ``mouth_sync`` manifest and mouth pose PNGs."""
    from core.sprite.mouth.manifest import valid_mouth_sync

    raw_mouth = sprite_data.get("mouth_sync")
    if not raw_mouth:
        return
    resolved_mouth = resolve_existing_file(
        raw_mouth, project_root=project_root, fallback_dir=sprite_source_dir
    )
    mouth = valid_mouth_sync(
        {
            "path": str(actual_sprite or sprite_data.get("path") or ""),
            "mouth_sync": str(resolved_mouth or raw_mouth),
        }
    )
    if not (mouth and sprite_source_dir is not None and dest_sprite_root is not None):
        sprite_data.pop("mouth_sync", None)
        return

    base = sprite_source_dir.resolve(strict=False)
    checked_direct = resolve_existing_file(
        mouth, project_root=project_root, fallback_dir=sprite_source_dir
    )
    try:
        checked = safe_existing_file_path(checked_direct or mouth, roots=[base])
        sprite_data["mouth_sync"] = checked.relative_to(base).as_posix()
    except (OSError, ValueError, PermissionError):
        checked = safe_existing_file_path(checked_direct or mouth, roots=[sprite_dir])
        mouth_root = dest_sprite_root / "mouth-sync"
        used_mouth_dirs = (
            {p.name.casefold() for p in mouth_root.iterdir()}
            if mouth_root.is_dir()
            else set()
        )
        dir_name = available_package_filename(checked.parent.name, used_mouth_dirs)
        shutil.copytree(checked.parent, mouth_root / dir_name, dirs_exist_ok=True)
        sprite_data["mouth_sync"] = f"mouth-sync/{dir_name}/manifest.json"


def _collect_valid_transitions(config: Any, *, project_root: Path | None) -> list[Any]:
    """Validate transitions cleanly even when cwd differs from ``project_root``."""
    if project_root is None:
        return list(valid_transitions(config))

    def _resolve_rel(raw: Any) -> str:
        text = str(raw or "").strip()
        if not text:
            return ""
        candidate = Path(text)
        if not candidate.is_absolute() and not candidate.exists():
            under_root = project_root / candidate
            if under_root.exists():
                return str(under_root)
        return text

    raw_sprites = (
        config.get("sprites", [])
        if isinstance(config, Mapping)
        else (getattr(config, "sprites", None) or [])
    )
    raw_edges = (
        config.get("sprite_transitions", [])
        if isinstance(config, Mapping)
        else (getattr(config, "sprite_transitions", None) or [])
    )
    if not raw_edges:
        return []

    resolved_proxy = {
        "sprites": [
            {
                "path": _resolve_rel(
                    sp.get("path", "") if isinstance(sp, Mapping) else getattr(sp, "path", "")
                ),
                "group": sp.get("group") if isinstance(sp, Mapping) else getattr(sp, "group", None),
            }
            for sp in raw_sprites
        ],
        "sprite_transitions": [
            {
                **(dict(edge) if isinstance(edge, Mapping) else edge.model_dump(mode="python")),
                "path": _resolve_rel(transition_field(edge, "path", "")),
                "from_path": _resolve_rel(transition_field(edge, "from_path", "")),
                "to_path": _resolve_rel(transition_field(edge, "to_path", "")),
            }
            for edge in raw_edges
        ],
    }
    return list(valid_transitions(resolved_proxy))


def export_character_transitions(
    config: Any,
    char_data: dict[str, Any],
    *,
    prefix: str,
    sprite_dir: Path,
    sprite_source_dir: Path | None,
    dest_sprite_root: Path | None,
    temp_dir: Path,
    project_root: Path | None,
    exported_sprite_paths: Mapping[str, str],
) -> None:
    """Bundle verified sprite transition clips and link endpoints."""
    if not prefix:
        return
    transitions_dest_dir = (
        dest_sprite_root / "transitions" if dest_sprite_root is not None else None
    )
    used_clips: set[str] = (
        {p.name.casefold() for p in transitions_dest_dir.iterdir()}
        if transitions_dest_dir is not None and transitions_dest_dir.is_dir()
        else set()
    )
    for edge in _collect_valid_transitions(config, project_root=project_root):
        clip = safe_existing_file_path(
            transition_field(edge, "path"),
            roots=[sprite_dir / prefix, sprite_dir],
        )
        clip_in_prefix = False
        if sprite_source_dir is not None:
            try:
                clip.relative_to((sprite_source_dir / "transitions").resolve(strict=False))
                clip_in_prefix = True
            except ValueError:
                clip_in_prefix = False
        if clip_in_prefix and dest_sprite_root is not None:
            relative = Path("transitions") / clip.name
            destination = dest_sprite_root / relative
        else:
            clip_name = available_package_filename(clip.name, used_clips)
            used_clips.add(clip_name.casefold())
            relative = Path("transitions") / clip_name
            destination = temp_dir / "sprites" / prefix / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(clip, destination)
        raw_from = transition_field(edge, "from_path")
        raw_to = transition_field(edge, "to_path")
        from_rel = exported_sprite_paths.get(
            norm_lookup_key(raw_from)
        ) or safe_package_basename_or_legacy_absolute(raw_from, "transition source")
        to_rel = exported_sprite_paths.get(
            norm_lookup_key(raw_to)
        ) or safe_package_basename_or_legacy_absolute(raw_to, "transition target")
        char_data["sprite_transitions"].append(
            {
                **dict(edge),
                "path": relative.as_posix(),
                "from_path": from_rel,
                "to_path": to_rel,
            }
        )


def export_character_avatars(
    char_data: dict[str, Any],
    *,
    prefix: str,
    sprite_dir: Path,
    speech_dir: Path,
    temp_dir: Path,
    project_root: Path | None,
) -> None:
    """Bundle dynamic avatar banks and full dependency closures."""
    if not prefix:
        return
    from core.media.avatar.registry import adapter_for, is_registered_format

    resolved_sprite_dir = sprite_dir.resolve(strict=False)
    source_root = sprite_dir / prefix
    speech_root = speech_dir / prefix
    for kind, bank in (char_data.get("avatars") or {}).items():
        if not isinstance(bank, dict) or not bank.get("model_path") or not is_registered_format(kind):
            continue
        resolved_model = resolve_existing_file(bank["model_path"], project_root=project_root)
        if resolved_model is None:
            continue
        try:
            model = safe_existing_file_path(resolved_model, roots=[source_root])
            effective_source_root = source_root
        except (OSError, ValueError, PermissionError):
            model = safe_existing_file_path(resolved_model, roots=[sprite_dir])
            rel_parts = model.relative_to(resolved_sprite_dir).parts
            if len(rel_parts) < 2:
                continue
            effective_source_root = sprite_dir / rel_parts[0]
        adapter = adapter_for(kind)
        files = set(adapter.inspect(model).files)
        for sprite in bank.get("sprites", []):
            resolved_state = resolve_existing_file(
                sprite["path"], project_root=project_root, fallback_dir=model.parent
            )
            state_file = safe_existing_file_path(resolved_state or sprite["path"], roots=[model.parent])
            state = adapter.parse_state(model, json.loads(state_file.read_text(encoding="utf-8")))
            files.add(state_file)
            files.update(adapter.state_files(model, state))
            if sprite.get("voice_path"):
                resolved_av_voice = resolve_existing_file(
                    sprite["voice_path"], project_root=project_root
                )
                voice = safe_existing_file_path(
                    resolved_av_voice or sprite["voice_path"],
                    roots=[
                        speech_root,
                        speech_dir,
                        model.parent,
                        effective_source_root / "avatar-voices" / kind,
                    ],
                )
                relative_voice = Path("avatar-voices") / kind / voice.name
                destination = temp_dir / "sprites" / prefix / relative_voice
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(voice, destination)
                sprite["voice_path"] = relative_voice.as_posix()
            sprite["path"] = state_file.relative_to(
                effective_source_root.resolve(strict=False)
            ).as_posix()
        for dep_file in files:
            checked = safe_existing_file_path(dep_file, roots=[effective_source_root])
            destination = (
                temp_dir
                / "sprites"
                / prefix
                / checked.relative_to(effective_source_root.resolve(strict=False))
            )
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(checked, destination)
        bank["model_path"] = model.relative_to(
            effective_source_root.resolve(strict=False)
        ).as_posix()


__all__ = [
    "bundle_media_file",
    "bundle_mouth_sync",
    "export_character_avatars",
    "export_character_transitions",
    "norm_lookup_key",
    "record_exported_path",
    "resolve_existing_file",
]
