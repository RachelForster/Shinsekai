"""Crash-recoverable directory relocation primitives on ``sprite_prefix`` changes."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
import logging
import os
from pathlib import Path
from typing import Protocol, runtime_checkable
from uuid import uuid4

from config.character_ops.prefix_path_rewrite import (
    resolve_prefix_dir,
    rewrite_character_prefix_paths,
)
from config.character_ops.target import CharacterProfileError
from i18n import tr
from sdk.host.file_io import sync_directory

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class CompletedDirRename:
    """Record of one filesystem directory rename for in-process rollback."""

    old_dir: Path
    new_dir: Path
    case_only: bool = False
    removed_empty_target: bool = False
    temp_dir: Path | None = None


@dataclass(frozen=True, slots=True)
class PlannedDirRename:
    """Planned filesystem directory rename recorded in the relocation journal."""

    category: str
    base_dir: Path
    old_dir: Path
    new_dir: Path
    temp_dir: Path | None = None
    case_only: bool = False
    removed_empty_target: bool = False


@dataclass(frozen=True, slots=True)
class PrefixRelocationPlan:
    """Atomic relocation plan across all managed character asset roots."""

    tx_id: str
    character_id: str
    old_prefix: str
    new_prefix: str
    entries: tuple[PlannedDirRename, ...]


@runtime_checkable
class PrefixRelocationLease(Protocol):
    """Lifecycle handle for a persisted prefix-relocation journal entry."""

    def finish(self) -> None: ...

    def preserve(self) -> None: ...


@runtime_checkable
class PrefixRelocationJournalPort(Protocol):
    """Port persisting prefix relocation plans across crashes."""

    def begin(self, plan: PrefixRelocationPlan) -> PrefixRelocationLease: ...


class PrefixRelocationError(CharacterProfileError):
    """Raised when renaming directories fails, recording whether rollback succeeded."""

    def __init__(self, message: str, *, rollback_complete: bool = True) -> None:
        super().__init__(message)
        self.rollback_complete = rollback_complete


def _is_same_entry(first: Path, second: Path) -> bool:
    try:
        return os.path.samefile(first, second)
    except OSError:
        return False


def _scan_dir_names(base_dir: Path) -> set[str]:
    if not base_dir.is_dir():
        return set()
    try:
        return {entry.name for entry in os.scandir(base_dir)}
    except OSError:
        return set()


def _has_entry(names: set[str], target_name: str, *, exact: bool) -> bool:
    if exact or os.name != "nt":
        return target_name in names
    target_cf = target_name.casefold()
    return any(name.casefold() == target_cf for name in names)


def _case_rename_via_temp(
    src: Path,
    dst: Path,
    *,
    temp_dir: Path | None = None,
    tag: str = "reloc",
) -> None:
    staging = temp_dir or (src.parent / f".{src.name}.{tag}-{uuid4().hex[:8]}")
    os.rename(src, staging)
    sync_directory(src.parent)
    try:
        os.rename(staging, dst)
        sync_directory(dst.parent)
    except BaseException:
        # Leave staging on abrupt termination (KeyboardInterrupt/SystemExit) for crash recovery.
        raise


def plan_prefix_relocation(
    old_prefix: str,
    new_prefix: str,
    *,
    character_id: str = "",
    upload_dir: str | Path | None = None,
    voice_dir: str | Path | None = None,
    model_dir: str | Path | None = None,
) -> PrefixRelocationPlan:
    """Pre-flight validate roots and build a deterministic directory relocation plan."""
    tx_id = uuid4().hex
    planned: list[PlannedDirRename] = []
    roots = (("sprite", upload_dir), ("speech", voice_dir), ("models", model_dir))

    for category, base_dir in roots:
        if base_dir is None:
            continue
        base_resolved = Path(base_dir).resolve(strict=False)
        try:
            old_dir = resolve_prefix_dir(base_resolved, old_prefix)
        except (ValueError, PermissionError):
            continue
        try:
            new_dir = resolve_prefix_dir(base_resolved, new_prefix)
        except (ValueError, PermissionError) as exc:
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

        case_only = False
        removed_empty_target = False
        temp_dir: Path | None = None
        if new_dir.exists():
            if _is_same_entry(old_dir, new_dir):
                case_only = True
                temp_dir = base_resolved / f".{old_dir.name}.reloc-{tx_id[:8]}"
            elif new_dir.is_dir() and not any(new_dir.iterdir()):
                removed_empty_target = True
            else:
                raise CharacterProfileError(
                    tr(
                        "crud.char.prefix_dir_exists",
                        prefix=new_prefix,
                        path=new_dir.as_posix(),
                    )
                )

        planned.append(
            PlannedDirRename(
                category=category,
                base_dir=base_resolved,
                old_dir=old_dir,
                new_dir=new_dir,
                temp_dir=temp_dir,
                case_only=case_only,
                removed_empty_target=removed_empty_target,
            )
        )

    return PrefixRelocationPlan(
        tx_id=tx_id,
        character_id=str(character_id or ""),
        old_prefix=old_prefix,
        new_prefix=new_prefix,
        entries=tuple(planned),
    )


def rollback_prefix_directory_renames(
    completed: Sequence[CompletedDirRename],
) -> bool:
    """Undo completed renames in reverse order. Return True iff all converged."""
    all_ok = True
    for entry in reversed(completed):
        try:
            if not entry.new_dir.exists():
                continue
            if entry.case_only:
                names = _scan_dir_names(entry.new_dir.parent)
                if not _has_entry(names, entry.old_dir.name, exact=True):
                    _case_rename_via_temp(
                        entry.new_dir,
                        entry.old_dir,
                        temp_dir=entry.temp_dir,
                        tag="rollback",
                    )
            else:
                if entry.old_dir.exists():
                    logger.warning(
                        "Cannot rollback %s -> %s because source path already exists",
                        entry.new_dir,
                        entry.old_dir,
                    )
                    all_ok = False
                    continue
                os.rename(entry.new_dir, entry.old_dir)
                if entry.removed_empty_target and not entry.new_dir.exists():
                    entry.new_dir.mkdir(exist_ok=True)
                sync_directory(entry.old_dir.parent)
        except OSError as exc:
            all_ok = False
            logger.warning(
                "Failed to rollback character directory rename %s -> %s: %s",
                entry.new_dir,
                entry.old_dir,
                exc,
            )
    return all_ok


def execute_planned_relocation(plan: PrefixRelocationPlan) -> list[CompletedDirRename]:
    """Execute a pre-validated ``PrefixRelocationPlan``, rolling back cleanly on OS error."""
    completed: list[CompletedDirRename] = []
    for entry in plan.entries:
        try:
            if entry.case_only:
                _case_rename_via_temp(
                    entry.old_dir, entry.new_dir, temp_dir=entry.temp_dir, tag="reloc"
                )
            else:
                if (
                    entry.removed_empty_target
                    and entry.new_dir.exists()
                    and entry.new_dir.is_dir()
                    and not any(entry.new_dir.iterdir())
                ):
                    entry.new_dir.rmdir()
                os.rename(entry.old_dir, entry.new_dir)
                sync_directory(entry.base_dir)
            completed.append(
                CompletedDirRename(
                    old_dir=entry.old_dir,
                    new_dir=entry.new_dir,
                    case_only=entry.case_only,
                    removed_empty_target=entry.removed_empty_target,
                    temp_dir=entry.temp_dir,
                )
            )
        except OSError as exc:
            rolled_back = rollback_prefix_directory_renames(completed)
            # Also recover temp_dir from an interrupted case-only step or removed empty target.
            if entry.case_only and entry.temp_dir is not None and entry.temp_dir.exists():
                try:
                    os.rename(entry.temp_dir, entry.old_dir)
                    sync_directory(entry.base_dir)
                except OSError:
                    rolled_back = False
            elif entry.removed_empty_target and not entry.new_dir.exists():
                try:
                    entry.new_dir.mkdir(exist_ok=True)
                except OSError:
                    rolled_back = False
            raise PrefixRelocationError(
                tr(
                    "crud.char.prefix_dir_rename_failed",
                    old_path=entry.old_dir.as_posix(),
                    new_path=entry.new_dir.as_posix(),
                    error=exc,
                ),
                rollback_complete=rolled_back,
            ) from exc
    return completed


def _converge_case_only_entry(entry: PlannedDirRename, *, forward: bool) -> bool:
    names = _scan_dir_names(entry.base_dir)
    temp_present = entry.temp_dir is not None and entry.temp_dir.name in names
    old_exact = _has_entry(names, entry.old_dir.name, exact=True)
    new_exact = _has_entry(names, entry.new_dir.name, exact=True)
    target = entry.new_dir if forward else entry.old_dir
    source = entry.old_dir if forward else entry.new_dir
    source_exact = old_exact if forward else new_exact
    target_exact = new_exact if forward else old_exact

    try:
        if temp_present and entry.temp_dir is not None:
            if source.exists() and not _is_same_entry(source, entry.temp_dir):
                return False
            os.rename(entry.temp_dir, target)
            sync_directory(entry.base_dir)
        elif source_exact and not target_exact:
            _case_rename_via_temp(source, target, temp_dir=entry.temp_dir, tag="recover")
        after = _scan_dir_names(entry.base_dir)
        if entry.temp_dir is not None and entry.temp_dir.name in after:
            return False
        if (temp_present or old_exact or new_exact) and not _has_entry(
            after, target.name, exact=True
        ):
            return False
        return True
    except OSError as exc:
        logger.warning("Failed case-only recovery for %s: %s", entry.base_dir, exc)
        return False


def rollback_relocation_plan(plan: PrefixRelocationPlan) -> bool:
    """Idempotently roll back any moved or temp-staged directories back to ``old_prefix``."""
    all_ok = True
    for entry in reversed(plan.entries):
        if entry.case_only:
            if not _converge_case_only_entry(entry, forward=False):
                all_ok = False
            continue
        try:
            names = _scan_dir_names(entry.base_dir)
            old_exists = _has_entry(names, entry.old_dir.name, exact=False)
            new_exists = _has_entry(names, entry.new_dir.name, exact=False)
            if new_exists and not old_exists:
                os.rename(entry.new_dir, entry.old_dir)
                if entry.removed_empty_target and not entry.new_dir.exists():
                    entry.new_dir.mkdir(exist_ok=True)
                sync_directory(entry.base_dir)
            elif old_exists and new_exists:
                all_ok = False
            elif old_exists and entry.removed_empty_target and not new_exists:
                entry.new_dir.mkdir(exist_ok=True)
        except OSError as exc:
            logger.warning("Failed rollback recovery for %s: %s", entry.old_dir, exc)
            all_ok = False
    return all_ok


def complete_relocation_plan(plan: PrefixRelocationPlan) -> bool:
    """Idempotently roll forward any remaining directories to ``new_prefix``."""
    all_ok = True
    for entry in plan.entries:
        if entry.case_only:
            if not _converge_case_only_entry(entry, forward=True):
                all_ok = False
            continue
        try:
            names = _scan_dir_names(entry.base_dir)
            old_exists = _has_entry(names, entry.old_dir.name, exact=False)
            new_exists = _has_entry(names, entry.new_dir.name, exact=False)
            if old_exists and not new_exists:
                os.rename(entry.old_dir, entry.new_dir)
                sync_directory(entry.base_dir)
            elif old_exists and new_exists:
                if (
                    entry.removed_empty_target
                    and entry.new_dir.is_dir()
                    and not any(entry.new_dir.iterdir())
                ):
                    entry.new_dir.rmdir()
                    os.rename(entry.old_dir, entry.new_dir)
                    sync_directory(entry.base_dir)
                else:
                    all_ok = False
        except OSError as exc:
            logger.warning("Failed rollforward recovery for %s: %s", entry.new_dir, exc)
            all_ok = False
    return all_ok


def relocate_prefix_directories(
    old_prefix: str,
    new_prefix: str,
    *,
    upload_dir: str | Path | None = None,
    voice_dir: str | Path | None = None,
    model_dir: str | Path | None = None,
) -> list[CompletedDirRename]:
    """Rename managed character asset folders from ``old_prefix`` to ``new_prefix`` atomically."""
    plan = plan_prefix_relocation(
        old_prefix,
        new_prefix,
        upload_dir=upload_dir,
        voice_dir=voice_dir,
        model_dir=model_dir,
    )
    return execute_planned_relocation(plan)


__all__ = [
    "CompletedDirRename",
    "PlannedDirRename",
    "PrefixRelocationError",
    "PrefixRelocationJournalPort",
    "PrefixRelocationLease",
    "PrefixRelocationPlan",
    "complete_relocation_plan",
    "execute_planned_relocation",
    "plan_prefix_relocation",
    "relocate_prefix_directories",
    "rewrite_character_prefix_paths",
    "rollback_prefix_directory_renames",
    "rollback_relocation_plan",
]
