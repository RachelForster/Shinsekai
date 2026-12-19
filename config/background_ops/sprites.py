"""Background scene image upload, deletion, and tag persistence operations."""

from __future__ import annotations

import os
from pathlib import Path
import shutil
from typing import Any

from config.background_ops.target import (
    BackgroundPersistenceTarget,
    BackgroundProfileError,
    _other_backgrounds_sharing_prefix,
    _sprite_path,
    _unlink_unshared_files,
    _with_background_lock,
)
from config.models import Background, Sprite
from i18n import err_tr, tr


@_with_background_lock
def upload_background_sprites(
    target: BackgroundPersistenceTarget,
    background_name: str,
    sprite_files: list[Any],
    bg_tags: str,
    *,
    upload_dir: str | Path,
) -> tuple[str, list[str], str]:
    """Copy uploaded background images and persist appended ``Sprite`` entries."""
    del bg_tags  # Signature parity with legacy BackgroundManager.
    if not background_name:
        return err_tr("crud.bg.select_or_create"), [], ""
    if not sprite_files:
        return err_tr("crud.bg.select_images"), [], ""

    background = target.get_by_name(background_name)
    if not background:
        return err_tr("crud.bg.not_found", name=background_name), [], ""

    bg_dir = os.path.join(str(upload_dir), background.sprite_prefix)
    Path(bg_dir).mkdir(parents=True, exist_ok=True)

    sprites = list(background.sprites or [])
    num_existing = len(sprites)
    tags_to_add = ""
    copied_paths: list[Path] = []
    try:
        for i, file in enumerate(sprite_files):
            filename = os.path.basename(file.name)
            dest_path = os.path.join(bg_dir, filename)
            shutil.copyfile(file.name, dest_path)
            copied_paths.append(Path(dest_path))
            sprites.append(Sprite(path=dest_path))
            tags_to_add += f"场景 {num_existing + i + 1}：\n"

        next_tags = (background.bg_tags or "") + tags_to_add
        updated = background.model_copy(update={"sprites": sprites, "bg_tags": next_tags})
        target.save_background(updated)
    except Exception as exc:
        if not getattr(exc, "published", False):
            for path in copied_paths:
                path.unlink(missing_ok=True)
        raise

    all_paths = [_sprite_path(s) for s in updated.sprites]
    return tr("crud.bg.images_uploaded", name=background_name, count=len(sprite_files)), all_paths, updated.bg_tags


@_with_background_lock
def delete_all_background_sprites(
    target: BackgroundPersistenceTarget,
    background_name: str,
    *,
    upload_dir: str | Path,
) -> tuple[str, list[str], str]:
    """Delete all scene images for ``background_name``."""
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
        retained = {_sprite_path(s) for item in sharing for s in (item.sprites or [])}
        _unlink_unshared_files([_sprite_path(s) for s in (background.sprites or [])], retained)
    else:
        bg_dir = os.path.join(str(upload_dir), background.sprite_prefix)
        if os.path.exists(bg_dir):
            shutil.rmtree(bg_dir)

    updated = background.model_copy(update={"sprites": [], "bg_tags": ""})
    target.save_background(updated)
    return tr("crud.bg.images_cleared", name=background_name), [], ""


@_with_background_lock
def delete_single_background_sprite(
    target: BackgroundPersistenceTarget,
    background_name: str,
    sprite_index: int,
) -> tuple[str, list[str], str]:
    """Delete one scene image by index and re-number scene tags."""
    if not background_name:
        return err_tr("crud.bg.select_first"), [], ""
    background = target.get_by_name(background_name)
    if not background:
        return err_tr("crud.bg.not_found", name=background_name), [], ""

    sprites = list(background.sprites or [])
    if not sprites or sprite_index < 0 or sprite_index >= len(sprites):
        remaining = [_sprite_path(s) for s in sprites]
        return err_tr("crud.bg.image_not_found"), remaining, background.bg_tags

    sprite_data = sprites[sprite_index]
    sprite_path = _sprite_path(sprite_data)
    if sprite_path and os.path.isfile(sprite_path):
        os.remove(sprite_path)
    sprites.pop(sprite_index)

    tags_lines = background.bg_tags.strip().split("\n") if background.bg_tags else []
    if sprite_index < len(tags_lines):
        tags_lines.pop(sprite_index)
    next_tags = ""
    for i, line in enumerate(tags_lines):
        parts = line.split("：") if "：" in line else line.split(":")
        tag_text = parts[-1].strip() if len(parts) > 1 else ""
        next_tags += f"场景 {i + 1}：{tag_text}\n"

    updated = background.model_copy(update={"sprites": sprites, "bg_tags": next_tags})
    target.save_background(updated)
    remaining = [_sprite_path(s) for s in updated.sprites]
    return tr("crud.bg.image_deleted", name=background_name, index=sprite_index + 1), remaining, next_tags


@_with_background_lock
def save_background_image_tags_op(
    target: BackgroundPersistenceTarget,
    background_name: str,
    bg_tags: str,
) -> Background:
    """Persist updated scene image tags for ``background_name``."""
    if not background_name:
        raise BackgroundProfileError(tr("crud.bg.select_or_create"))
    if not bg_tags:
        raise BackgroundProfileError(tr("crud.bg.tags_empty"))
    background = target.get_by_name(background_name)
    if not background:
        raise BackgroundProfileError(tr("crud.bg.not_found", name=background_name))
    updated = background.model_copy(update={"bg_tags": bg_tags})
    target.save_background(updated)
    return updated
