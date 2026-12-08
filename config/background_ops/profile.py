"""Background group profile CRUD, prefix relocation, and cascade asset cleanup."""

from __future__ import annotations

from collections.abc import Mapping
import os
from pathlib import Path
import shutil
from typing import Any, Optional

from config.background_ops.prefix_relocation import (
    plan_background_prefix_relocation,
    rewrite_background_prefix_paths,
)
from config.background_ops.target import (
    BackgroundPersistenceTarget,
    BackgroundProfileError,
    _with_background_lock,
)
from config.character_ops.prefix_relocation import (
    PrefixRelocationError,
    PrefixRelocationJournalPort,
    PrefixRelocationLease,
    execute_planned_relocation,
    rollback_prefix_directory_renames,
)
from config.schema import Background, Sprite
from i18n import err_tr, tr

_PROTECTED_BACKGROUND_FIELDS = frozenset({"id", "sprites", "bgm_list"})


def _sprite_path(sprite: Sprite | dict[str, Any]) -> str:
    return sprite.path if isinstance(sprite, Sprite) else str(sprite.get("path", "") or "")


def _allocate_unique_background_prefix(
    requested_prefix: str,
    existing_backgrounds: list[Background],
) -> str:
    used = {
        str(getattr(item, "sprite_prefix", "") or "").strip().lower()
        for item in existing_backgrounds
        if str(getattr(item, "sprite_prefix", "") or "").strip()
    }
    cleaned = str(requested_prefix or "").strip()
    base = cleaned if cleaned and cleaned.lower() != "temp" else ""
    if base:
        if base.lower() not in used:
            return base
        suffix = 2
        while f"{base}_{suffix}".lower() in used:
            suffix += 1
        return f"{base}_{suffix}"
    if cleaned.lower() == "temp" and "temp" not in used:
        return "temp"
    index = 1
    while f"bg_{index}" in used:
        index += 1
    return f"bg_{index}"


def _other_backgrounds_sharing_prefix(
    target: BackgroundPersistenceTarget,
    sprite_prefix: str,
    *,
    exclude_id: str | None = None,
    exclude_name: str = "",
) -> list[Background]:
    normalized = str(sprite_prefix or "").strip().lower()
    if not normalized:
        return []
    others: list[Background] = []
    for item in target.list_all():
        if exclude_id and getattr(item, "id", None) == exclude_id:
            continue
        if exclude_name and item.name == exclude_name:
            continue
        if str(getattr(item, "sprite_prefix", "") or "").strip().lower() == normalized:
            others.append(item)
    return others


def _unlink_unshared_files(paths: list[str], retained_paths: set[str]) -> None:
    retained_norm = {os.path.normcase(os.path.abspath(p)) for p in retained_paths if p}
    for raw in paths:
        if not raw:
            continue
        norm = os.path.normcase(os.path.abspath(raw))
        if norm in retained_norm:
            continue
        if os.path.isfile(raw):
            try:
                os.remove(raw)
            except OSError:
                pass


@_with_background_lock
def save_background_patch(
    target: BackgroundPersistenceTarget,
    patch: Mapping[str, Any],
    *,
    original_name: Optional[str] = None,
    target_id: Optional[str] = None,
    upload_dir: str | Path | None = None,
    bgm_dir: str | Path | None = None,
    project_root: Path | None = None,
    relocation_journal: PrefixRelocationJournalPort | None = None,
) -> tuple[Background, str | None, bool]:
    """Create or update a background group via model-merge without per-field parameters."""
    raw_name = str(patch.get("name") or "").strip()
    if not raw_name:
        raise BackgroundProfileError(tr("crud.common.name_empty"))

    trimmed_edit_as = str(original_name).strip() if original_name else ""
    cleaned_id = str(target_id or patch.get("id") or "").strip()

    existing = target.get_by_id(cleaned_id) if cleaned_id else None
    if existing is None and trimmed_edit_as:
        existing = target.get_by_name(trimmed_edit_as)
    if existing is None:
        existing = target.get_by_name(raw_name)

    if existing is not None:
        taken = target.get_by_name(raw_name)
        if taken is not None and taken is not existing:
            same_id = (
                getattr(taken, "id", None) is not None
                and getattr(taken, "id", None) == getattr(existing, "id", None)
            )
            if not same_id:
                raise BackgroundProfileError(tr("crud.bg.duplicate_name", name=raw_name))

        merged = existing.model_dump(mode="python")
        for key, value in patch.items():
            if key in _PROTECTED_BACKGROUND_FIELDS:
                continue
            merged[key] = value
        raw_prefix = patch["sprite_prefix"] if "sprite_prefix" in patch else existing.sprite_prefix
        next_prefix = str(raw_prefix or "temp").strip() or "temp"
        existing_prefix = str(existing.sprite_prefix or "").strip()
        if next_prefix.lower() != existing_prefix.lower():
            if _other_backgrounds_sharing_prefix(
                target,
                next_prefix,
                exclude_id=getattr(existing, "id", None),
                exclude_name=existing.name,
            ):
                raise BackgroundProfileError(tr("crud.bg.prefix_in_use", prefix=next_prefix))
        merged["id"] = existing.id
        merged["name"] = raw_name
        merged["sprite_prefix"] = next_prefix

        shared_old_prefix = bool(
            existing_prefix
            and _other_backgrounds_sharing_prefix(
                target,
                existing_prefix,
                exclude_id=getattr(existing, "id", None),
                exclude_name=existing.name,
            )
        )
        should_relocate = bool(
            existing_prefix
            and next_prefix
            and existing_prefix != next_prefix
            and not shared_old_prefix
            and any(root is not None for root in (upload_dir, bgm_dir))
        )
        if should_relocate:
            rewrite_background_prefix_paths(
                merged,
                existing_prefix,
                next_prefix,
                upload_dir=upload_dir,
                bgm_dir=bgm_dir,
                project_root=project_root,
            )

        validated = Background.model_validate(merged)
        renamed_from = existing.name if existing.name != validated.name else None

        lease: PrefixRelocationLease | None = None
        completed_renames = []
        if should_relocate:
            plan = plan_background_prefix_relocation(
                existing_prefix,
                next_prefix,
                background_id=validated.id,
                upload_dir=upload_dir,
                bgm_dir=bgm_dir,
            )
            if plan.entries and relocation_journal is not None:
                lease = relocation_journal.begin(plan)
            try:
                completed_renames = (
                    execute_planned_relocation(plan) if plan.entries else []
                )
            except PrefixRelocationError as exc:
                if lease is not None:
                    if exc.rollback_complete:
                        lease.finish()
                    else:
                        lease.preserve()
                raise BackgroundProfileError(str(exc)) from exc
            except BaseException:
                if lease is not None:
                    lease.preserve()
                raise

        try:
            target.save_background(validated)
        except Exception:
            rolled_back = rollback_prefix_directory_renames(completed_renames)
            if lease is not None:
                if rolled_back:
                    lease.finish()
                else:
                    lease.preserve()
            raise
        except BaseException:
            if lease is not None:
                lease.preserve()
            raise
        if lease is not None:
            lease.finish()
        return validated, renamed_from, False

    merged = {
        key: value
        for key, value in patch.items()
        if key not in _PROTECTED_BACKGROUND_FIELDS
    }
    merged["name"] = raw_name
    merged["sprite_prefix"] = _allocate_unique_background_prefix(
        str(patch.get("sprite_prefix") or ""),
        list(target.list_all()),
    )
    merged["sprites"] = []
    merged["bgm_list"] = []
    validated = Background.model_validate(merged)
    target.save_background(validated)
    return validated, None, True


@_with_background_lock
def delete_background_and_assets(
    target: BackgroundPersistenceTarget,
    name: str,
    *,
    upload_dir: str | Path,
    bgm_dir: str | Path,
) -> tuple[str, list[str]]:
    """Delete a background group record and its managed image/BGM directories."""
    current_names = [b.name for b in target.list_all()]
    if not name or name == "新背景":
        return err_tr("crud.bg.select_to_delete"), current_names

    background = target.get_by_name(name)
    if background is None:
        return err_tr("crud.bg.not_found", name=name), current_names

    if not target.delete_background_record(background):
        return err_tr("crud.bg.not_found", name=name), current_names

    remaining = list(target.list_all())
    new_names = [b.name for b in remaining]
    sprite_prefix = str(background.sprite_prefix or "").strip()
    if not sprite_prefix:
        return tr("crud.bg.deleted_unloaded"), new_names

    sharing = [
        item
        for item in remaining
        if str(getattr(item, "sprite_prefix", "") or "").strip().lower() == sprite_prefix.lower()
    ]
    if sharing:
        retained_sprites = {_sprite_path(s) for item in sharing for s in (item.sprites or [])}
        retained_bgms = {str(p) for item in sharing for p in (item.bgm_list or []) if p}
        _unlink_unshared_files([_sprite_path(s) for s in (background.sprites or [])], retained_sprites)
        _unlink_unshared_files([str(p) for p in (background.bgm_list or []) if p], retained_bgms)
    else:
        for base_dir in (upload_dir, bgm_dir):
            target_dir = Path(base_dir) / sprite_prefix
            if target_dir.exists():
                shutil.rmtree(target_dir)
    return tr("crud.bg.deleted", name=name), new_names


__all__ = [
    "delete_background_and_assets",
    "save_background_patch",
]
