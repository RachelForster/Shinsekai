"""Stage user-uploaded files inside StorageLayout's cache directory for local import routes."""

from __future__ import annotations

import os
from pathlib import Path
import shutil
import tempfile
import time
from typing import Iterable
import uuid

from core.storage.layout import StorageLayout
from sdk.host.file_io import durable_mkdir, durable_rename, sync_directory
from sdk.host.path_utils import reject_control_chars, safe_child_path, safe_filename

STAGED_UPLOAD_CACHE_SUBDIR = "staged_uploads"
STAGED_UPLOAD_TTL_SECONDS = 24 * 60 * 60
STAGED_UPLOAD_MAX_BATCHES = 32


def _remove_batch_dir(path: Path) -> int:
    shutil.rmtree(path, ignore_errors=True)
    return 0 if path.exists() else 1


def cleanup_stale_staged_uploads(
    *,
    project_root: Path | None = None,
    max_age_seconds: float = STAGED_UPLOAD_TTL_SECONDS,
    max_batches: int = STAGED_UPLOAD_MAX_BATCHES,
    now: float | None = None,
) -> int:
    """Remove expired or excess staged upload batch directories from cache."""

    layout = StorageLayout.from_env(project_root)
    stage_root = safe_child_path(layout.cache_dir, STAGED_UPLOAD_CACHE_SUBDIR)
    if not stage_root.is_dir():
        return 0

    current_time = time.time() if now is None else float(now)
    cutoff = current_time - max(0.0, float(max_age_seconds))
    keep_limit = max(0, int(max_batches))

    try:
        entries = list(stage_root.iterdir())
    except OSError:
        return 0

    removed = 0
    fresh_batches: list[tuple[float, Path]] = []
    for entry in entries:
        try:
            if not entry.is_dir():
                continue
            mtime = float(entry.stat().st_mtime)
        except OSError:
            continue
        if mtime <= cutoff:
            removed += _remove_batch_dir(entry)
        else:
            fresh_batches.append((mtime, entry))

    fresh_batches.sort(key=lambda item: item[0], reverse=True)
    for _mtime, excess_dir in fresh_batches[keep_limit:]:
        removed += _remove_batch_dir(excess_dir)
    return removed


def _validate_source_file(raw_source: str | os.PathLike[str]) -> Path:
    raw_text = reject_control_chars(os.fspath(raw_source), field="source path")
    normalized = raw_text.replace("\\", "/")
    if any(part == ".." for part in normalized.split("/")):
        raise ValueError("source path cannot contain parent traversal")
    source = Path(raw_text)
    if not source.is_file():
        raise FileNotFoundError(f"Uploaded path is not an existing file: {source.name or raw_text}")
    return source


def _atomic_copy_file(source: Path, destination: Path) -> None:
    tmp_path = destination.with_name(f".{destination.name}.{uuid.uuid4().hex[:8]}.tmp")
    try:
        with source.open("rb") as src_handle, tmp_path.open("wb") as dst_handle:
            shutil.copyfileobj(src_handle, dst_handle)
            dst_handle.flush()
            os.fsync(dst_handle.fileno())
        durable_rename(tmp_path, destination, replace=True)
        sync_directory(destination.parent)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def stage_uploaded_files(
    source_paths: Iterable[str | os.PathLike[str]],
    *,
    project_root: Path | None = None,
) -> list[str]:
    """Copy uploaded files into ``<project_root>/data/cache/staged_uploads/<batch>/``."""

    raw_items = list(source_paths)
    if not raw_items:
        raise ValueError("No files were uploaded")

    sources = [_validate_source_file(item) for item in raw_items]
    layout = StorageLayout.from_env(project_root)
    stage_root = safe_child_path(layout.cache_dir, STAGED_UPLOAD_CACHE_SUBDIR)
    try:
        cleanup_stale_staged_uploads(
            project_root=project_root,
            max_batches=max(0, STAGED_UPLOAD_MAX_BATCHES - 1),
        )
    except Exception:
        pass
    batch_dir = safe_child_path(stage_root, uuid.uuid4().hex)
    durable_mkdir(batch_dir)

    staged: list[Path] = []
    try:
        for index, source in enumerate(sources):
            name = safe_filename(source.name)
            destination = safe_child_path(batch_dir, name)
            if destination.exists():
                unique_dir = Path(
                    tempfile.mkdtemp(dir=batch_dir, prefix=f"dup_{index}_")
                )
                destination = safe_child_path(unique_dir, name)
            _atomic_copy_file(source, destination)
            staged.append(destination)
    except Exception:
        shutil.rmtree(batch_dir, ignore_errors=True)
        raise

    return [str(path) for path in staged]


__all__ = [
    "STAGED_UPLOAD_CACHE_SUBDIR",
    "STAGED_UPLOAD_MAX_BATCHES",
    "STAGED_UPLOAD_TTL_SECONDS",
    "cleanup_stale_staged_uploads",
    "stage_uploaded_files",
]
