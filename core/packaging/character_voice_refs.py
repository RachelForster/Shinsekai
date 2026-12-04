"""Packaging helpers for bundling and restoring character multi-emotion voice references."""

from __future__ import annotations

import hashlib
import os
from pathlib import Path
import re
import shutil
from typing import Any

from core.packaging.zip_io import format_restored_path, safe_package_relpath


def _export_voice_filename(source: Path) -> str:
    digest = hashlib.sha1(source.read_bytes()).hexdigest()[:10]
    safe_stem = re.sub(r"[^A-Za-z0-9._-]+", "_", source.stem).strip("._-") or "voice"
    return f"vref_{safe_stem[:48]}_{digest}{source.suffix.lower() or '.wav'}"


def prepare_voice_references_for_export(
    char_data: dict[str, Any],
    *,
    speech_dir: Path,
    prefix: str,
    temp_dir: Path,
) -> None:
    """Normalize and bundle ``voice_references`` audio files into ``speech/<prefix>/``."""
    raw_refs = char_data.get("voice_references")
    if not isinstance(raw_refs, list):
        return

    speech_root = (speech_dir / prefix).resolve(strict=False) if prefix else None
    export_speech_root = (temp_dir / "speech" / prefix).resolve(strict=False) if prefix else None
    normalized: list[dict[str, Any]] = []

    for item in raw_refs:
        entry = (
            item.model_dump(mode="json")
            if hasattr(item, "model_dump")
            else (dict(item) if isinstance(item, dict) else None)
        )
        if not isinstance(entry, dict):
            continue
        raw_path = str(entry.get("path") or "").strip()
        if not raw_path or not os.path.isfile(raw_path) or not prefix or export_speech_root is None:
            continue
        src = Path(raw_path).resolve(strict=False)
        rel_path: str
        if speech_root is not None:
            try:
                rel_path = src.relative_to(speech_root).as_posix()
            except ValueError:
                rel_path = ""
        else:
            rel_path = ""
        if not rel_path:
            rel_path = f"voice_refs/{_export_voice_filename(src)}"
        dest = export_speech_root / Path(*rel_path.split("/"))
        if not dest.exists():
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dest)
        entry["path"] = rel_path
        normalized.append(entry)

    char_data["voice_references"] = normalized


def validate_packaged_voice_references(char_data: dict[str, Any]) -> None:
    """Verify every bundled ``voice_references[*].path`` is a safe relative path."""
    raw_refs = char_data.get("voice_references")
    if not isinstance(raw_refs, list):
        return
    for item in raw_refs:
        if not isinstance(item, dict):
            continue
        raw_path = str(item.get("path") or "").strip()
        if raw_path:
            safe_package_relpath(raw_path, "voice reference")


def restore_voice_references_on_import(
    char_data: dict[str, Any],
    *,
    dest_speech_dir: Path,
    new_prefix: str,
    cwd_base: Path | None,
) -> None:
    """Rewrite imported ``voice_references`` relative archive paths to destination paths."""
    raw_refs = char_data.get("voice_references")
    if not isinstance(raw_refs, list):
        return
    for item in raw_refs:
        if not isinstance(item, dict):
            continue
        raw_path = str(item.get("path") or "").strip()
        if not raw_path:
            continue
        relative = safe_package_relpath(raw_path, "voice reference")
        if new_prefix:
            target = dest_speech_dir / relative
            if not target.exists() and len(relative.parts) == 1:
                alt = dest_speech_dir / "voice_refs" / relative.name
                if alt.exists():
                    target = alt
            item["path"] = format_restored_path(target, cwd_base)
        else:
            item["path"] = relative.as_posix()


__all__ = [
    "prepare_voice_references_for_export",
    "restore_voice_references_on_import",
    "validate_packaged_voice_references",
]
