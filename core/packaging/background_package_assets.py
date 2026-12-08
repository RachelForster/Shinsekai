"""Asset resolution, rescue, and bundling helpers for background packages."""

from __future__ import annotations

from collections.abc import Iterable, Sequence
import os
from pathlib import Path
import re
import shutil
from typing import Any, Literal

from config.character_ops.prefix_path_rewrite import relative_to_dir
from core.packaging.zip_io import (
    available_package_filename,
    safe_package_basename_or_legacy_absolute,
    safe_package_name,
    safe_package_relpath,
)
from sdk.exception import AppError
from sdk.host.path_utils import (
    is_portable_relative_path,
    reject_control_chars,
    safe_child_path,
    safe_existing_file_path,
    safe_existing_path,
)

_URL_SCHEME_RE = re.compile(r"^(?:https?|blob|data|vfs):", re.IGNORECASE)
_NON_PREFIX_ASCII_RE = re.compile(r"[^A-Za-z0-9._-]+")
_WINDOWS_DRIVE_ABS_RE = re.compile(r"^[A-Za-z]:[/\\]")


def _dedupe_paths(paths: Iterable[Path]) -> tuple[Path, ...]:
    ordered: list[Path] = []
    seen: set[str] = set()
    for raw in paths:
        resolved = raw.resolve(strict=False)
        key = resolved.as_posix().casefold() if os.name == "nt" else resolved.as_posix()
        if key not in seen:
            seen.add(key)
            ordered.append(resolved)
    return tuple(ordered)


def _derive_fallback_prefix(bg_name: str) -> str:
    slug = _NON_PREFIX_ASCII_RE.sub("_", str(bg_name or "")).strip("._-")
    return safe_package_name(slug or "background", "background sprite_prefix") or "background"


def _missing_asset_error(
    asset_kind: Literal["image", "bgm"],
    *,
    bg_name: str,
    index: int,
    raw_path: str,
) -> AppError:
    error_code = "bg_export_image_missing" if asset_kind == "image" else "bg_export_bgm_missing"
    return AppError(
        error_code,
        {"name": bg_name, "index": index + 1, "path": raw_path},
        f"Missing {asset_kind} file for background {bg_name!r} at index {index + 1}: {raw_path}",
        http_status=400,
    )


def _invalid_asset_error(
    asset_kind: Literal["image", "bgm"],
    *,
    bg_name: str,
    index: int,
    raw_path: str,
) -> AppError:
    return AppError(
        "bg_export_asset_invalid",
        {"name": bg_name, "index": index + 1, "path": raw_path},
        f"Invalid {asset_kind} path for background {bg_name!r} at index {index + 1}: {raw_path}",
        http_status=400,
    )


def _out_of_bounds_error(
    asset_kind: Literal["image", "bgm"],
    *,
    bg_name: str,
    index: int,
    raw_path: str,
) -> AppError:
    return AppError(
        "bg_export_asset_out_of_bounds",
        {"name": bg_name, "index": index + 1, "path": raw_path},
        f"Out-of-bounds {asset_kind} path for background {bg_name!r} at index {index + 1}: {raw_path}",
        http_status=403,
    )


def _rescue_moved_workspace_asset(
    raw_text: str,
    *,
    category_dir: Path,
    category_name: str,
) -> Path | None:
    if not category_dir.is_dir():
        return None
    normalized = raw_text.replace("\\", "/")
    searchable = normalized if normalized.startswith("/") else f"/{normalized}"
    marker = f"/data/{category_name}/"
    idx = searchable.casefold().rfind(marker.casefold())
    if idx < 0:
        return None
    tail = searchable[idx + len(marker) :]
    try:
        rel = safe_package_relpath(tail, f"background {category_name} path")
        return safe_existing_file_path(
            rel,
            roots=[category_dir],
            field=f"background {category_name} path",
        )
    except (ValueError, PermissionError, FileNotFoundError, OSError):
        return None


def _resolve_background_asset(
    raw_path: Any,
    *,
    asset_kind: Literal["image", "bgm"],
    index: int,
    bg_name: str,
    category_dir: Path,
    category_name: str,
    source_prefix_dir: Path | None,
    trusted_roots: Sequence[Path],
) -> Path:
    raw_display = str(raw_path or "")
    if not raw_display.strip():
        raise _invalid_asset_error(asset_kind, bg_name=bg_name, index=index, raw_path=raw_display)
    try:
        raw_text = reject_control_chars(raw_display, field=f"background {asset_kind} path")
    except ValueError as exc:
        raise _invalid_asset_error(
            asset_kind, bg_name=bg_name, index=index, raw_path=raw_display
        ) from exc
    if _URL_SCHEME_RE.match(raw_text):
        raise _invalid_asset_error(asset_kind, bg_name=bg_name, index=index, raw_path=raw_text)

    candidate = Path(raw_text)
    if candidate.is_absolute():
        try:
            resolved = safe_existing_path(
                raw_text,
                roots=trusted_roots,
                field=f"background {asset_kind} path",
            )
        except PermissionError as exc:
            if candidate.exists():
                raise _out_of_bounds_error(
                    asset_kind, bg_name=bg_name, index=index, raw_path=raw_text
                ) from exc
            rescued = _rescue_moved_workspace_asset(
                raw_text, category_dir=category_dir, category_name=category_name
            )
            if rescued is not None:
                return rescued
            raise _out_of_bounds_error(
                asset_kind, bg_name=bg_name, index=index, raw_path=raw_text
            ) from exc

        if resolved.is_file():
            return resolved
        if source_prefix_dir is not None and source_prefix_dir.is_dir():
            try:
                basename = safe_package_basename_or_legacy_absolute(
                    raw_text, f"background {asset_kind} path"
                )
                return safe_existing_file_path(
                    basename,
                    roots=[source_prefix_dir],
                    field=f"background {asset_kind} path",
                )
            except (ValueError, PermissionError, FileNotFoundError, OSError):
                pass
        raise _missing_asset_error(asset_kind, bg_name=bg_name, index=index, raw_path=raw_text)

    if raw_text.startswith("/") or _WINDOWS_DRIVE_ABS_RE.match(raw_text):
        if os.path.isabs(raw_text) and candidate.exists():
            raise _out_of_bounds_error(
                asset_kind, bg_name=bg_name, index=index, raw_path=raw_text
            )
        rescued = _rescue_moved_workspace_asset(
            raw_text, category_dir=category_dir, category_name=category_name
        )
        if rescued is not None:
            return rescued
        raise _out_of_bounds_error(
            asset_kind, bg_name=bg_name, index=index, raw_path=raw_text
        )

    if not is_portable_relative_path(raw_text):
        raise _out_of_bounds_error(asset_kind, bg_name=bg_name, index=index, raw_path=raw_text)

    probe_roots = _dedupe_paths(
        (
            *trusted_roots,
            *([source_prefix_dir] if source_prefix_dir is not None and source_prefix_dir.is_dir() else ()),
            *([category_dir] if category_dir.is_dir() else ()),
        )
    )
    for root in probe_roots:
        try:
            return safe_existing_file_path(
                raw_text,
                roots=(root,),
                field=f"background {asset_kind} path",
            )
        except PermissionError as exc:
            raise _out_of_bounds_error(
                asset_kind, bg_name=bg_name, index=index, raw_path=raw_text
            ) from exc
        except (FileNotFoundError, NotADirectoryError):
            continue

    rescued = _rescue_moved_workspace_asset(
        raw_text, category_dir=category_dir, category_name=category_name
    )
    if rescued is not None:
        return rescued

    raise _missing_asset_error(asset_kind, bg_name=bg_name, index=index, raw_path=raw_text)


def _bundle_background_entries(
    raw_entries: Sequence[tuple[int, Any]],
    *,
    asset_kind: Literal["image", "bgm"],
    bg_name: str,
    category_dir: Path,
    category_name: str,
    source_prefix_dir: Path | None,
    dest_root: Path,
    trusted_roots: Sequence[Path],
) -> list[str]:
    if not raw_entries:
        return []

    source_resolved = source_prefix_dir.resolve(strict=False) if source_prefix_dir is not None else None
    resolved_items: list[tuple[int, Any, Path, Path | None]] = []
    used_top_names: set[str] = set()

    # Pass 1: validate every asset before copying and reserve in-prefix top names.
    for index, raw_path in raw_entries:
        actual = _resolve_background_asset(
            raw_path,
            asset_kind=asset_kind,
            index=index,
            bg_name=bg_name,
            category_dir=category_dir,
            category_name=category_name,
            source_prefix_dir=source_prefix_dir,
            trusted_roots=trusted_roots,
        )
        rel = relative_to_dir(actual, source_resolved) if source_resolved is not None else None
        if rel == Path("."):
            rel = None
        if rel is not None:
            used_top_names.add(rel.parts[0].casefold())
        resolved_items.append((index, raw_path, actual, rel))

    # Pass 2: copy resolved assets into the staging archive in exact declared order.
    rescued_map: dict[Path, str] = {}
    exported_relpaths: list[str] = []
    for index, raw_path, actual, rel in resolved_items:
        if rel is not None:
            pkg_rel = rel.as_posix()
        elif actual in rescued_map:
            pkg_rel = rescued_map[actual]
        else:
            pkg_rel = available_package_filename(actual.name, used_top_names)
            used_top_names.add(pkg_rel.casefold())
            rescued_map[actual] = pkg_rel

        dest_file = safe_child_path(dest_root, pkg_rel)
        try:
            dest_file.parent.mkdir(parents=True, exist_ok=True)
            if not dest_file.exists():
                shutil.copy2(actual, dest_file)
            if not dest_file.is_file():
                raise OSError(f"Copied asset missing at destination: {dest_file}")
        except OSError as exc:
            raise AppError(
                "bg_export_copy_failed",
                {"name": bg_name, "index": index + 1, "path": str(raw_path)},
                f"Failed to copy {asset_kind} file for background {bg_name!r}: {exc}",
                http_status=500,
            ) from exc
        exported_relpaths.append(pkg_rel)

    return exported_relpaths


def _restore_packaged_media_relpath(
    raw_path: Any,
    field_name: str,
    *,
    source_root: Path,
) -> Path:
    """Resolve packaged relative media path, preserving subdirectories present in archive."""
    try:
        rel = safe_package_relpath(raw_path, field_name)
    except ValueError:
        return Path(safe_package_basename_or_legacy_absolute(raw_path, field_name))
    if len(rel.parts) == 1 or (source_root / rel).is_file():
        return rel
    return Path(rel.name)
