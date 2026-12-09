"""Background BGM upload, deletion, and tag persistence operations."""

from __future__ import annotations

import os
from pathlib import Path
import shutil
from typing import Any, Optional

from config.background_ops.target import (
    BackgroundPersistenceTarget,
    BackgroundProfileError,
    _other_backgrounds_sharing_prefix,
    _unlink_unshared_files,
    _with_background_lock,
)
from config.models import Background
from i18n import err_tr, tr


@_with_background_lock
def upload_background_bgms(
    target: BackgroundPersistenceTarget,
    background_name: str,
    bgm_files: list[Any],
    *,
    bgm_dir: str | Path,
    bgm_tags: Optional[str] = None,
) -> tuple[str, list[str], str]:
    """Copy uploaded BGM files and persist the updated list and tags in a single write."""
    if not background_name:
        return err_tr("crud.bg.select_or_create"), [], ""
    if not bgm_files:
        return err_tr("crud.bg.select_bgm"), [], ""
    background = target.get_by_name(background_name)
    if not background:
        return err_tr("crud.bg.not_found", name=background_name), [], ""

    dest_dir = os.path.join(str(bgm_dir), background.sprite_prefix)
    Path(dest_dir).mkdir(parents=True, exist_ok=True)

    bgm_list = list(getattr(background, "bgm_list", None) or [])
    num_existing = len(bgm_list)
    tags_to_add = ""
    copied_paths: list[Path] = []
    try:
        for i, file in enumerate(bgm_files):
            filename = os.path.basename(file.name)
            dest_path = os.path.join(dest_dir, filename)
            shutil.copyfile(file.name, dest_path)
            copied_paths.append(Path(dest_path))
            bgm_list.append(dest_path)
            tags_to_add += f"音乐 {num_existing + i + 1}：\n"

        base_tags = bgm_tags if bgm_tags is not None else (getattr(background, "bgm_tags", "") or "")
        next_tags = base_tags + tags_to_add
        updated = background.model_copy(update={"bgm_list": bgm_list, "bgm_tags": next_tags})
        target.save_background(updated)
    except Exception as exc:
        if not getattr(exc, "published", False):
            for path in copied_paths:
                path.unlink(missing_ok=True)
        raise

    return (
        tr("crud.bg.bgm_uploaded", name=background_name, count=len(bgm_files)),
        list(updated.bgm_list),
        updated.bgm_tags,
    )


@_with_background_lock
def delete_all_background_bgms(
    target: BackgroundPersistenceTarget,
    background_name: str,
    *,
    bgm_dir: str | Path,
) -> tuple[str, list[str], str]:
    """Delete all BGM files and metadata for ``background_name``."""
    if not background_name:
        return err_tr("crud.bg.select_first"), [], ""
    background = target.get_by_name(background_name)
    if not background:
        return err_tr("crud.bg.not_found", name=background_name), [], ""

    sharing = _other_backgrounds_sharing_prefix(
        target,
        background.sprite_prefix,
        exclude_id=getattr(background, "id", None),
        exclude_name=background.name,
    )
    if sharing:
        retained = {str(p) for item in sharing for p in (item.bgm_list or []) if p}
        _unlink_unshared_files([str(p) for p in (background.bgm_list or []) if p], retained)
    else:
        dest_dir = os.path.join(str(bgm_dir), background.sprite_prefix)
        if os.path.exists(dest_dir):
            shutil.rmtree(dest_dir)

    updated = background.model_copy(update={"bgm_list": [], "bgm_tags": ""})
    target.save_background(updated)
    return tr("crud.bg.bgm_cleared", name=background_name), [], ""


@_with_background_lock
def delete_single_background_bgm(
    target: BackgroundPersistenceTarget,
    background_name: str,
    bgm_index: int,
) -> tuple[str, list[str], str]:
    """Delete a single BGM track by index and re-number BGM tags."""
    if not background_name:
        return err_tr("crud.bg.select_first"), [], ""
    background = target.get_by_name(background_name)
    if not background:
        return err_tr("crud.bg.not_found", name=background_name), [], ""

    bgm_list = list(getattr(background, "bgm_list", None) or [])
    bgm_tags = str(getattr(background, "bgm_tags", "") or "")
    if not bgm_list or bgm_index < 0 or bgm_index >= len(bgm_list):
        return err_tr("crud.bg.bgm_not_found"), bgm_list, bgm_tags

    bgm_path = bgm_list[bgm_index]
    if bgm_path and os.path.isfile(bgm_path):
        os.remove(bgm_path)
    bgm_list.pop(bgm_index)

    tags_lines = bgm_tags.strip().split("\n") if bgm_tags else []
    if bgm_index < len(tags_lines):
        tags_lines.pop(bgm_index)
    next_tags = ""
    for i, line in enumerate(tags_lines):
        parts = line.split("：") if "：" in line else line.split(":")
        tag_text = parts[-1].strip() if len(parts) > 1 else ""
        next_tags += f"音乐 {i + 1}：{tag_text}\n"

    updated = background.model_copy(update={"bgm_list": bgm_list, "bgm_tags": next_tags})
    target.save_background(updated)
    return (
        tr("crud.bg.bgm_deleted", name=background_name, index=bgm_index + 1),
        list(updated.bgm_list),
        next_tags,
    )


@_with_background_lock
def save_background_bgm_tags_op(
    target: BackgroundPersistenceTarget,
    background_name: str,
    bgm_tags: str,
) -> Background:
    """Persist updated BGM tags for ``background_name``."""
    if not background_name:
        raise BackgroundProfileError(tr("crud.bg.select_or_create"))
    if not bgm_tags:
        raise BackgroundProfileError(tr("crud.bg.bgm_tags_empty"))
    background = target.get_by_name(background_name)
    if not background:
        raise BackgroundProfileError(tr("crud.bg.not_found", name=background_name))
    updated = background.model_copy(update={"bgm_tags": bgm_tags})
    target.save_background(updated)
    return updated
