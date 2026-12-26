"""YAML fallback I/O and catalog serialization helpers for ``ConfigManager``."""

from __future__ import annotations

from collections.abc import Callable, Sequence
import os
from pathlib import Path
import sys
import tempfile
from typing import Any

import yaml

from config.models import (
    ApiConfig,
    AppConfig,
    Background,
    Character,
    Effect,
    SystemConfig,
    normalize_saved_api_config_dict,
)
from config.sprites.voice import normalize_sprite_voice_types
from sdk.host.file_io import durable_mkdir, durable_rename


def normalize_root_key(project_root: str | os.PathLike[str] | None = None) -> str:
    """Return a normalized case-folded path key identifying a workspace root."""
    raw = (
        os.fspath(project_root).strip()
        if project_root is not None
        else (
            os.environ.get("SHINSEKAI_PROJECT_ROOT", "").strip()
            or os.environ.get("EASYAI_PROJECT_ROOT", "").strip()
        )
    )
    candidate = Path(raw).expanduser() if raw else Path.cwd()
    try:
        resolved = candidate.resolve(strict=False)
    except (OSError, RuntimeError, ValueError):
        resolved = candidate
    return os.path.normcase(str(resolved))


def read_app_version(default_path: Path) -> str:
    """Read the VERSION marker from the repo root or frozen bundle directory."""
    candidates = [default_path]
    frozen_root = getattr(sys, "_MEIPASS", None)
    if frozen_root:
        candidates.append(Path(frozen_root) / "VERSION")
    candidates.append(Path(sys.executable).resolve(strict=False).parent / "VERSION")
    seen: set[Path] = set()
    for candidate in candidates:
        try:
            path = candidate.resolve(strict=False)
        except OSError:
            path = candidate
        if path in seen:
            continue
        seen.add(path)
        try:
            text = path.read_text(encoding="utf-8").strip()
        except Exception:
            continue
        if text:
            return text
    return "unknown"


def load_yaml_file(file_path: Path) -> Any:
    """Load a YAML file, returning ``{}`` when absent and raising ``IOError`` on failure."""
    if not file_path.exists():
        print(f"警告：配置文件未找到：{file_path}")
        return {}
    try:
        with open(file_path, "r", encoding="utf-8") as handle:
            return yaml.safe_load(handle)
    except Exception as exc:
        raise IOError(f"加载配置文件 {file_path} 失败: {exc}")


def save_yaml_file(
    file_path: Path,
    data: Any,
    *,
    rename_fn: Callable[..., Any] = durable_rename,
) -> None:
    """Atomically write YAML via temp file + fsync + durable rename."""
    durable_mkdir(file_path.parent)
    temporary_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=file_path.parent,
            prefix=f".{file_path.name}.",
            suffix=".tmp",
            delete=False,
        ) as handle:
            temporary_path = Path(handle.name)
            yaml.dump(
                data,
                handle,
                Dumper=yaml.SafeDumper,
                allow_unicode=True,
                default_flow_style=False,
                sort_keys=False,
            )
            handle.flush()
            os.fsync(handle.fileno())
        try:
            rename_fn(temporary_path, file_path, replace=True)
        except OSError as exc:
            if not temporary_path.exists():
                # On POSIX, os.replace can publish the file before directory fsync fails.
                setattr(exc, "published", True)
                temporary_path = None
            raise
        temporary_path = None
    finally:
        if temporary_path is not None:
            temporary_path.unlink(missing_ok=True)


def load_characters_yaml_data(raw: Any) -> list[Character]:
    """Validate raw YAML list data into ``Character`` models."""
    items = raw if isinstance(raw, list) else []
    return [
        Character.model_validate(normalize_sprite_voice_types(item))
        for item in items
    ]


def load_backgrounds_yaml_data(raw: Any) -> list[Background]:
    """Validate raw YAML list data into ``Background`` models."""
    items = raw if isinstance(raw, list) else []
    return [Background.model_validate(item) for item in items]


def load_effects_yaml_data(raw: Any) -> list[Effect]:
    """Validate raw YAML list data into ``Effect`` models."""
    items = raw if isinstance(raw, list) else []
    return [Effect.model_validate(item) for item in items]


def dump_characters_for_yaml(characters: Sequence[Character]) -> list[dict[str, Any]]:
    """Serialize ``Character`` instances into normalized YAML-ready dicts."""
    return [
        Character.model_validate(
            normalize_sprite_voice_types(char.model_dump(mode="python"))
        ).model_dump(mode="json", by_alias=True)
        for char in characters
    ]


def dump_backgrounds_for_yaml(backgrounds: Sequence[Background]) -> list[dict[str, Any]]:
    """Serialize ``Background`` instances into YAML-ready dicts."""
    return [
        Background.model_validate(bg.model_dump(mode="python")).model_dump(
            mode="json",
            by_alias=True,
        )
        for bg in backgrounds
    ]


def dump_effects_for_yaml(effects: Sequence[Effect]) -> list[dict[str, Any]]:
    """Serialize ``Effect`` instances into YAML-ready dicts."""
    return [ef.model_dump(mode="json", by_alias=True) for ef in effects]


def load_api_yaml_data(raw: Any, *, file_exists: bool = True) -> ApiConfig:
    """Validate raw ``api.yaml`` data, applying saved-file migrations only for files on disk."""
    if not file_exists or raw is None:
        return ApiConfig()
    return ApiConfig.model_validate(normalize_saved_api_config_dict(raw))


def load_yaml_app_config(
    load_yaml_fn: Callable[[Path], Any],
    *,
    api_path: Path,
    system_path: Path,
    characters_path: Path,
    background_path: Path,
    effect_path: Path,
) -> AppConfig:
    """Load and validate a full ``AppConfig`` snapshot from fallback YAML files."""
    raw_api = load_yaml_fn(api_path)
    return AppConfig(
        api_config=load_api_yaml_data(raw_api, file_exists=api_path.is_file() or bool(raw_api)),
        system_config=SystemConfig.model_validate(load_yaml_fn(system_path)),
        characters=load_characters_yaml_data(load_yaml_fn(characters_path)),
        background_list=load_backgrounds_yaml_data(load_yaml_fn(background_path)),
        effect_list=load_effects_yaml_data(load_yaml_fn(effect_path)),
    )
