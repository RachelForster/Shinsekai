"""Packaging helpers for bundling and restoring character multi-emotion voice references."""

from __future__ import annotations

import hashlib
import os
from pathlib import Path
import re
import shutil
from typing import Any
from uuid import uuid4

from core.packaging.zip_io import format_restored_path, safe_package_relpath
from sdk.host.voice_tags import (
    dedupe_voice_trigger_tag,
    normalize_voice_trigger_tag,
)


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
    project_root: Path | None = None,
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
        if not raw_path or not prefix or export_speech_root is None:
            continue
        candidate = Path(raw_path)
        if candidate.is_file():
            src = candidate.resolve(strict=False)
        elif (
            project_root is not None
            and not candidate.is_absolute()
            and (project_root / candidate).is_file()
        ):
            src = (project_root / candidate).resolve(strict=False)
        else:
            continue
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


def _normalize_imported_voice_ref_invariants(raw_refs: list[Any]) -> None:
    """Enforce unique non-empty IDs and unique valid non-reserved tags on import."""
    seen_ids: set[str] = set()
    seen_tags: set[str] = set()
    for item in raw_refs:
        if not isinstance(item, dict):
            continue
        raw_id = str(item.get("id") or "").strip()
        if not raw_id or raw_id in seen_ids:
            uid = uuid4().hex
            while uid in seen_ids:
                uid = uuid4().hex
            raw_id = uid
        item["id"] = raw_id
        seen_ids.add(raw_id)

        raw_tag = str(item.get("trigger_tag") or "").strip()
        if not raw_tag:
            item["trigger_tag"] = ""
            continue
        normalized_tag: str | None = None
        try:
            candidate = normalize_voice_trigger_tag(raw_tag, coerce=False)
            if candidate and candidate not in seen_tags:
                normalized_tag = candidate
        except ValueError:
            normalized_tag = None

        if normalized_tag is None:
            coerced = normalize_voice_trigger_tag(raw_tag, coerce=True)
            normalized_tag = dedupe_voice_trigger_tag(coerced, seen_tags) if coerced else ""
        item["trigger_tag"] = normalized_tag
        if normalized_tag:
            seen_tags.add(normalized_tag)


def restore_voice_references_on_import(
    char_data: dict[str, Any],
    *,
    dest_speech_dir: Path,
    new_prefix: str,
    cwd_base: Path | None,
) -> None:
    """Rewrite imported ``voice_references`` relative archive paths and enforce invariants."""
    raw_refs = char_data.get("voice_references")
    if not isinstance(raw_refs, list):
        return
    _normalize_imported_voice_ref_invariants(raw_refs)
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
