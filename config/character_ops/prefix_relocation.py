"""Relocate character asset directories and stored paths on ``sprite_prefix`` changes."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
import logging
import os
from pathlib import Path
from typing import Any
from uuid import uuid4

from config.character_ops.target import CharacterProfileError
from i18n import tr
from sdk.host.path_utils import safe_child_path

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class CompletedDirRename:
    """Record of one filesystem directory rename for rollback on failure."""

    old_dir: Path
    new_dir: Path
    case_only: bool = False
    removed_empty_target: bool = False


def _is_same_entry(first: Path, second: Path) -> bool:
    try:
        return os.path.samefile(first, second)
    except OSError:
        return False


def _resolve_prefix_dir(base_dir: str | Path, prefix: str) -> Path:
    base_resolved = Path(base_dir).resolve(strict=False)
    # Validate containment against path traversal, drive letters, and control chars.
    safe_child_path(base_resolved, prefix)
    raw_parts = [
        part
        for part in str(prefix).replace("\\", "/").split("/")
        if part and part != "."
    ]
    if not raw_parts or any(part == ".." for part in raw_parts):
        raise ValueError(f"Invalid sprite_prefix path: {prefix!r}")
    candidate = base_resolved.joinpath(*raw_parts)
    if _relative_to_dir(candidate, base_resolved) == Path("."):
        raise ValueError(f"Invalid sprite_prefix path: {prefix!r}")
    return candidate


def _relative_to_dir(candidate: Path, root: Path) -> Path | None:
    cand_parts = candidate.parts
    root_parts = root.parts
    if len(cand_parts) < len(root_parts):
        return None
    if os.name == "nt":
        matched = [p.casefold() for p in cand_parts[: len(root_parts)]] == [
            p.casefold() for p in root_parts
        ]
    else:
        matched = cand_parts[: len(root_parts)] == root_parts
    if not matched:
        return None
    tail = cand_parts[len(root_parts) :]
    return Path(*tail) if tail else Path(".")


def _case_rename_via_temp(src: Path, dst: Path, *, tag: str) -> None:
    temp_dir = src.parent / f".{src.name}.{tag}-{uuid4().hex[:8]}"
    os.rename(src, temp_dir)
    try:
        os.rename(temp_dir, dst)
    except BaseException:
        try:
            if temp_dir.exists() and not src.exists():
                os.rename(temp_dir, src)
        except OSError:
            pass
        raise


def rollback_prefix_directory_renames(
    completed: Sequence[CompletedDirRename],
) -> None:
    """Undo previously completed directory renames in reverse order."""
    for entry in reversed(completed):
        try:
            if not entry.new_dir.exists():
                continue
            if entry.case_only:
                _case_rename_via_temp(entry.new_dir, entry.old_dir, tag="rollback")
            else:
                if entry.old_dir.exists():
                    logger.warning(
                        "Cannot rollback %s -> %s because source path already exists",
                        entry.new_dir,
                        entry.old_dir,
                    )
                    continue
                os.rename(entry.new_dir, entry.old_dir)
                if entry.removed_empty_target and not entry.new_dir.exists():
                    entry.new_dir.mkdir(exist_ok=True)
        except OSError as exc:
            logger.warning(
                "Failed to rollback character directory rename %s -> %s: %s",
                entry.new_dir,
                entry.old_dir,
                exc,
            )


def relocate_prefix_directories(
    old_prefix: str,
    new_prefix: str,
    *,
    upload_dir: str | Path | None = None,
    voice_dir: str | Path | None = None,
    model_dir: str | Path | None = None,
) -> list[CompletedDirRename]:
    """Rename managed character asset folders from ``old_prefix`` to ``new_prefix`` atomically."""
    completed: list[CompletedDirRename] = []
    for base_dir in (upload_dir, voice_dir, model_dir):
        if base_dir is None:
            continue
        try:
            old_dir = _resolve_prefix_dir(base_dir, old_prefix)
        except (ValueError, PermissionError):
            continue
        try:
            new_dir = _resolve_prefix_dir(base_dir, new_prefix)
        except (ValueError, PermissionError) as exc:
            rollback_prefix_directory_renames(completed)
            raise CharacterProfileError(
                tr(
                    "crud.char.prefix_dir_rename_failed",
                    old_path=old_dir.as_posix(),
                    new_path=str(new_prefix),
                    error=exc,
                )
            ) from exc

        if not old_dir.exists():
            continue

        try:
            if new_dir.exists():
                if _is_same_entry(old_dir, new_dir):
                    _case_rename_via_temp(old_dir, new_dir, tag="rename")
                    completed.append(
                        CompletedDirRename(old_dir=old_dir, new_dir=new_dir, case_only=True)
                    )
                elif new_dir.is_dir() and not any(new_dir.iterdir()):
                    new_dir.rmdir()
                    os.rename(old_dir, new_dir)
                    completed.append(
                        CompletedDirRename(
                            old_dir=old_dir,
                            new_dir=new_dir,
                            removed_empty_target=True,
                        )
                    )
                else:
                    rollback_prefix_directory_renames(completed)
                    raise CharacterProfileError(
                        tr(
                            "crud.char.prefix_dir_exists",
                            prefix=new_prefix,
                            path=new_dir.as_posix(),
                        )
                    )
            else:
                os.rename(old_dir, new_dir)
                completed.append(CompletedDirRename(old_dir=old_dir, new_dir=new_dir))
        except CharacterProfileError:
            raise
        except OSError as exc:
            rollback_prefix_directory_renames(completed)
            raise CharacterProfileError(
                tr(
                    "crud.char.prefix_dir_rename_failed",
                    old_path=old_dir.as_posix(),
                    new_path=new_dir.as_posix(),
                    error=exc,
                )
            ) from exc

    return completed


def _build_dir_pairs(
    old_prefix: str,
    new_prefix: str,
    *,
    upload_dir: str | Path | None,
    voice_dir: str | Path | None,
    model_dir: str | Path | None,
    project_root: Path | None,
) -> tuple[dict[str, tuple[Path, Path]], list[Path]]:
    pairs: dict[str, tuple[Path, Path]] = {}
    rel_bases: list[Path] = []
    seen_bases: set[str] = set()

    def _add_rel_base(candidate: Path | None) -> None:
        if candidate is None:
            return
        resolved = candidate.resolve(strict=False)
        key = resolved.as_posix().casefold() if os.name == "nt" else resolved.as_posix()
        if key not in seen_bases:
            seen_bases.add(key)
            rel_bases.append(resolved)

    _add_rel_base(project_root)

    for category, base_dir in (
        ("sprite", upload_dir),
        ("speech", voice_dir),
        ("models", model_dir),
    ):
        if base_dir is None:
            continue
        base_resolved = Path(base_dir).resolve(strict=False)
        _add_rel_base(base_resolved.parent.parent if base_resolved.parent.name == "data" else base_resolved.parent)
        _add_rel_base(base_resolved.parent)
        try:
            old_dir = _resolve_prefix_dir(base_resolved, old_prefix)
            new_dir = _resolve_prefix_dir(base_resolved, new_prefix)
        except (ValueError, PermissionError):
            continue
        pairs[category] = (old_dir, new_dir)

    _add_rel_base(Path.cwd())
    return pairs, rel_bases


def _rewrite_path(
    raw: Any,
    pairs: Sequence[tuple[Path, Path]],
    *,
    rel_bases: Sequence[Path],
) -> Any:
    if not isinstance(raw, str) or not pairs:
        return raw
    text = raw.strip()
    if not text or text.lower().startswith(("http://", "https://")):
        return raw

    candidate = Path(text)
    if candidate.is_absolute():
        resolved = candidate.resolve(strict=False)
        for old_dir, new_dir in pairs:
            rel = _relative_to_dir(resolved, old_dir)
            if rel is not None:
                target = new_dir if rel == Path(".") else new_dir / rel
                return target.as_posix()
        return raw

    for base in rel_bases:
        resolved = (base / candidate).resolve(strict=False)
        for old_dir, new_dir in pairs:
            rel = _relative_to_dir(resolved, old_dir)
            if rel is not None:
                target = new_dir if rel == Path(".") else new_dir / rel
                rel_out = _relative_to_dir(target, base)
                return rel_out.as_posix() if rel_out is not None else target.as_posix()
    return raw


def _rewrite_entry_fields(
    entry: Any,
    field_pairs: Mapping[str, Sequence[tuple[Path, Path]]],
    *,
    rel_bases: Sequence[Path],
) -> Any:
    if isinstance(entry, Mapping):
        updated = dict(entry)
        changed = False
        for field_name, pairs in field_pairs.items():
            if field_name in updated and updated[field_name]:
                rewritten = _rewrite_path(updated[field_name], pairs, rel_bases=rel_bases)
                if rewritten != updated[field_name]:
                    updated[field_name] = rewritten
                    changed = True
        return updated if changed else entry

    updates: dict[str, Any] = {}
    for field_name, pairs in field_pairs.items():
        if hasattr(entry, field_name):
            val = getattr(entry, field_name)
            if val:
                rewritten = _rewrite_path(val, pairs, rel_bases=rel_bases)
                if rewritten != val:
                    updates[field_name] = rewritten
    if updates and hasattr(entry, "model_copy"):
        return entry.model_copy(update=updates)
    return entry


def rewrite_character_prefix_paths(
    merged: dict[str, Any],
    old_prefix: str,
    new_prefix: str,
    *,
    upload_dir: str | Path | None = None,
    voice_dir: str | Path | None = None,
    model_dir: str | Path | None = None,
    project_root: Path | None = None,
) -> None:
    """Rewrite all character asset paths inside ``merged`` from ``old_prefix`` to ``new_prefix``."""
    pairs_by_cat, rel_bases = _build_dir_pairs(
        old_prefix,
        new_prefix,
        upload_dir=upload_dir,
        voice_dir=voice_dir,
        model_dir=model_dir,
        project_root=project_root,
    )
    if not pairs_by_cat:
        return

    sprite_pairs = [pairs_by_cat["sprite"]] if "sprite" in pairs_by_cat else []
    voice_pairs = [pairs_by_cat["speech"]] if "speech" in pairs_by_cat else []
    model_pairs = [pairs_by_cat["models"]] if "models" in pairs_by_cat else []
    voice_or_sprite = [*voice_pairs, *sprite_pairs]
    model_or_voice = [*model_pairs, *voice_pairs]

    if isinstance(merged.get("sprites"), list):
        merged["sprites"] = [
            _rewrite_entry_fields(
                item,
                {
                    "path": sprite_pairs,
                    "voice_path": voice_or_sprite,
                    "mouth_sync": sprite_pairs,
                },
                rel_bases=rel_bases,
            )
            for item in merged["sprites"]
        ]

    if isinstance(merged.get("sprite_transitions"), list):
        merged["sprite_transitions"] = [
            _rewrite_entry_fields(
                edge,
                {
                    "path": sprite_pairs,
                    "from_path": sprite_pairs,
                    "to_path": sprite_pairs,
                },
                rel_bases=rel_bases,
            )
            for edge in merged["sprite_transitions"]
        ]

    if isinstance(merged.get("avatars"), Mapping):
        rewritten_avatars: dict[str, Any] = {}
        for kind, bank in merged["avatars"].items():
            if isinstance(bank, Mapping):
                bank_copy = dict(bank)
                if bank_copy.get("model_path"):
                    bank_copy["model_path"] = _rewrite_path(
                        bank_copy["model_path"], sprite_pairs, rel_bases=rel_bases
                    )
                if isinstance(bank_copy.get("sprites"), list):
                    bank_copy["sprites"] = [
                        _rewrite_entry_fields(
                            sp,
                            {"path": sprite_pairs, "voice_path": voice_or_sprite},
                            rel_bases=rel_bases,
                        )
                        for sp in bank_copy["sprites"]
                    ]
                rewritten_avatars[kind] = bank_copy
            elif hasattr(bank, "model_copy"):
                updates: dict[str, Any] = {}
                if getattr(bank, "model_path", ""):
                    updates["model_path"] = _rewrite_path(
                        bank.model_path, sprite_pairs, rel_bases=rel_bases
                    )
                if isinstance(getattr(bank, "sprites", None), list):
                    updates["sprites"] = [
                        _rewrite_entry_fields(
                            sp,
                            {"path": sprite_pairs, "voice_path": voice_or_sprite},
                            rel_bases=rel_bases,
                        )
                        for sp in bank.sprites
                    ]
                rewritten_avatars[kind] = bank.model_copy(update=updates) if updates else bank
            else:
                rewritten_avatars[kind] = bank
        merged["avatars"] = rewritten_avatars

    if isinstance(merged.get("avatar_state_history"), Mapping):
        next_history: dict[str, list[str]] = {}
        for raw_key, states in merged["avatar_state_history"].items():
            new_key = str(_rewrite_path(raw_key, sprite_pairs, rel_bases=rel_bases))
            bucket = next_history.setdefault(new_key, [])
            for item in states or ():
                if item not in bucket:
                    bucket.append(item)
        merged["avatar_state_history"] = next_history

    if isinstance(merged.get("voice_references"), list):
        merged["voice_references"] = [
            _rewrite_entry_fields(
                ref,
                {"path": voice_pairs},
                rel_bases=rel_bases,
            )
            for ref in merged["voice_references"]
        ]

    for field_name, pairs in (
        ("gpt_model_path", model_pairs),
        ("sovits_model_path", model_pairs),
        ("refer_audio_path", model_or_voice),
    ):
        if merged.get(field_name):
            merged[field_name] = _rewrite_path(
                merged[field_name], pairs, rel_bases=rel_bases
            )


__all__ = [
    "CompletedDirRename",
    "relocate_prefix_directories",
    "rewrite_character_prefix_paths",
    "rollback_prefix_directory_renames",
]
