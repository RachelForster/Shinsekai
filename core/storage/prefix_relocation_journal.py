"""Durable two-phase journal and startup crash recovery for ``sprite_prefix`` relocations."""

from __future__ import annotations

from collections.abc import Callable, Mapping
import json
import logging
import os
from pathlib import Path
import re
import tempfile
from typing import Any

from filelock import FileLock, Timeout

from config.character_ops.prefix_path_rewrite import resolve_prefix_dir
from config.character_ops.prefix_relocation import (
    PlannedDirRename,
    PrefixRelocationJournalPort,
    PrefixRelocationLease,
    PrefixRelocationPlan,
    complete_relocation_plan,
    rollback_relocation_plan,
)
from sdk.host.file_io import durable_mkdir, durable_rename

logger = logging.getLogger(__name__)

PREFIX_RELOCATION_SUBDIR = "prefix_relocations"
_TX_FILENAME_RE = re.compile(r"^[0-9a-f]{32}\.json$")
_RELOC_TEMP_NAME_RE = re.compile(r"^\..+\.reloc-[0-9a-f]{8}$")


def _cleanup_journal_artifacts(journal_path: Path, lock_path: Path) -> None:
    try:
        journal_path.unlink(missing_ok=True)
    except OSError:
        logger.warning("Failed to remove relocation journal %s", journal_path, exc_info=True)
    try:
        lock_path.unlink(missing_ok=True)
    except OSError:
        logger.warning("Failed to remove relocation lock %s", lock_path, exc_info=True)


class _FileRelocationLease(PrefixRelocationLease):
    """OS-locked lease for one in-flight prefix relocation transaction."""

    def __init__(self, journal_path: Path, lock_path: Path, lock: FileLock) -> None:
        self._journal_path = journal_path
        self._lock_path = lock_path
        self._lock = lock
        self._closed = False

    def finish(self) -> None:
        if self._closed:
            return
        self._closed = True
        try:
            self._journal_path.unlink(missing_ok=True)
        except OSError:
            logger.warning(
                "Committed prefix relocation journal retained for recovery: %s",
                self._journal_path,
                exc_info=True,
            )
        finally:
            self._lock.release()
            try:
                self._lock_path.unlink(missing_ok=True)
            except OSError:
                logger.warning(
                    "Failed to remove relocation lock %s", self._lock_path, exc_info=True
                )

    def preserve(self) -> None:
        if self._closed:
            return
        self._closed = True
        self._lock.release()


class FilePrefixRelocationJournal(PrefixRelocationJournalPort):
    """File-backed two-phase commit journal under ``data/state/prefix_relocations``."""

    def __init__(self, state_dir: str | Path) -> None:
        self._journal_dir = Path(state_dir).resolve(strict=False) / PREFIX_RELOCATION_SUBDIR

    @property
    def journal_dir(self) -> Path:
        return self._journal_dir

    def begin(self, plan: PrefixRelocationPlan) -> PrefixRelocationLease:
        durable_mkdir(self._journal_dir)
        journal_path = self._journal_dir / f"{plan.tx_id}.json"
        lock_path = self._journal_dir / f"{plan.tx_id}.lock"
        lock = FileLock(str(lock_path))
        lock.acquire()
        tmp_path: Path | None = None
        try:
            payload = {
                "version": 1,
                "tx_id": plan.tx_id,
                "character_id": plan.character_id,
                "old_prefix": plan.old_prefix,
                "new_prefix": plan.new_prefix,
                "entries": [
                    {
                        "category": entry.category,
                        "base_dir": entry.base_dir.as_posix(),
                        "old_dir": entry.old_dir.as_posix(),
                        "new_dir": entry.new_dir.as_posix(),
                        "temp_dir": entry.temp_dir.as_posix() if entry.temp_dir else None,
                        "case_only": entry.case_only,
                        "removed_empty_target": entry.removed_empty_target,
                    }
                    for entry in plan.entries
                ],
            }
            fd, raw_tmp = tempfile.mkstemp(
                dir=self._journal_dir,
                prefix=f".{plan.tx_id}.",
                suffix=".tmp",
            )
            tmp_path = Path(raw_tmp)
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(payload, handle, ensure_ascii=False)
                handle.flush()
                os.fsync(handle.fileno())
            durable_rename(tmp_path, journal_path, replace=True)
            tmp_path = None
        except BaseException:
            if tmp_path is not None:
                tmp_path.unlink(missing_ok=True)
            lock.release()
            try:
                lock_path.unlink(missing_ok=True)
            except OSError:
                pass
            raise
        return _FileRelocationLease(journal_path, lock_path, lock)


def _decode_validated_plan(
    journal_path: Path,
    *,
    allowed_roots: Mapping[str, Path],
) -> PrefixRelocationPlan:
    raw = json.loads(journal_path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict) or raw.get("version") != 1:
        raise ValueError("Unsupported relocation journal payload")
    tx_id = str(raw.get("tx_id") or "").strip()
    if tx_id != journal_path.stem:
        raise ValueError("Mismatched tx_id in relocation journal")
    old_prefix = str(raw.get("old_prefix") or "").strip()
    new_prefix = str(raw.get("new_prefix") or "").strip()
    character_id = str(raw.get("character_id") or "").strip()
    if not old_prefix or not new_prefix or not character_id:
        raise ValueError("Missing identity fields in relocation journal")

    entries_raw = raw.get("entries")
    if not isinstance(entries_raw, list):
        raise ValueError("Relocation journal entries must be a list")

    validated_entries: list[PlannedDirRename] = []
    for item in entries_raw:
        if not isinstance(item, dict):
            raise ValueError("Invalid relocation entry")
        category = str(item.get("category") or "").strip()
        allowed_root = allowed_roots.get(category)
        if allowed_root is None:
            raise ValueError(f"Unsupported relocation category: {category!r}")
        expected_base = Path(allowed_root).resolve(strict=False)
        declared_base = Path(str(item.get("base_dir") or "")).resolve(strict=False)
        if declared_base != expected_base:
            raise ValueError("Relocation base_dir outside trusted media root")
        expected_old = resolve_prefix_dir(expected_base, old_prefix)
        expected_new = resolve_prefix_dir(expected_base, new_prefix)
        declared_old = Path(str(item.get("old_dir") or ""))
        declared_new = Path(str(item.get("new_dir") or ""))
        if declared_old.name != expected_old.name or declared_new.name != expected_new.name:
            raise ValueError("Relocation directory names do not match declared prefixes")
        if declared_old.parent.resolve(strict=False) != expected_base:
            raise ValueError("Relocation old_dir escapes trusted root")
        if declared_new.parent.resolve(strict=False) != expected_base:
            raise ValueError("Relocation new_dir escapes trusted root")

        temp_dir: Path | None = None
        raw_temp = item.get("temp_dir")
        if raw_temp is not None:
            temp_candidate = Path(str(raw_temp))
            if (
                not _RELOC_TEMP_NAME_RE.fullmatch(temp_candidate.name)
                or temp_candidate.parent.resolve(strict=False) != expected_base
            ):
                raise ValueError("Unsafe relocation temp_dir path")
            temp_dir = expected_base / temp_candidate.name

        validated_entries.append(
            PlannedDirRename(
                category=category,
                base_dir=expected_base,
                old_dir=expected_old,
                new_dir=expected_new,
                temp_dir=temp_dir,
                case_only=bool(item.get("case_only", False)),
                removed_empty_target=bool(item.get("removed_empty_target", False)),
            )
        )

    return PrefixRelocationPlan(
        tx_id=tx_id,
        character_id=character_id,
        old_prefix=old_prefix,
        new_prefix=new_prefix,
        entries=tuple(validated_entries),
    )


def recover_pending_prefix_relocations(
    state_dir: str | Path,
    *,
    allowed_roots: Mapping[str, Path],
    get_character_prefix: Callable[[str], str | None],
    get_background_prefix: Callable[[str], str | None] | None = None,
) -> int:
    """Converge interrupted ``sprite_prefix`` directory relocations with committed DB state."""
    journal_dir = Path(state_dir).resolve(strict=False) / PREFIX_RELOCATION_SUBDIR
    if not journal_dir.is_dir():
        return 0

    resolved_count = 0
    for candidate in sorted(journal_dir.iterdir()):
        if not _TX_FILENAME_RE.fullmatch(candidate.name):
            continue
        lock_path = candidate.with_suffix(".lock")
        lock = FileLock(str(lock_path), timeout=0)
        try:
            lock.acquire()
        except Timeout:
            continue
        clean_after = False
        try:
            plan = _decode_validated_plan(candidate, allowed_roots=allowed_roots)
            is_bg_plan = any(
                entry.category in {"backgrounds", "bgm"} for entry in plan.entries
            )
            if is_bg_plan:
                if get_background_prefix is None:
                    continue
                current_prefix = get_background_prefix(plan.character_id)
            else:
                current_prefix = get_character_prefix(plan.character_id)
            if current_prefix == plan.new_prefix:
                converged = complete_relocation_plan(plan)
            elif current_prefix is None or current_prefix == plan.old_prefix:
                converged = rollback_relocation_plan(plan)
            else:
                logger.warning(
                    "Deferring relocation recovery %s: persisted prefix %r differs from %r/%r",
                    plan.tx_id,
                    current_prefix,
                    plan.old_prefix,
                    plan.new_prefix,
                )
                converged = False

            if converged:
                clean_after = True
                resolved_count += 1
        except (OSError, ValueError) as exc:
            logger.warning(
                "Skipping invalid prefix relocation journal %s: %s",
                candidate.name,
                exc,
            )
        finally:
            lock.release()
            if clean_after:
                _cleanup_journal_artifacts(candidate, lock_path)
    return resolved_count


__all__ = [
    "FilePrefixRelocationJournal",
    "PREFIX_RELOCATION_SUBDIR",
    "recover_pending_prefix_relocations",
]
