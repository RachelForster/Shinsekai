"""Return the built-in persona to its preset while its identity and memories stay."""

from __future__ import annotations

from collections.abc import Sequence
import logging
from pathlib import Path
import shutil

from config.character_ops.prefix_ownership import lies_inside
from config.character_ops.prefix_path_rewrite import relative_to_dir, resolve_prefix_dir
from config.character_ops.relations import rename_references_in_other_graphs
from config.character_ops.target import CharacterPersistenceTarget, _with_character_lock
from config.models import Character, build_default_self_persona, is_self_persona

logger = logging.getLogger(__name__)


def _remove_own_files(folder: Path, kept: Sequence[Path]) -> bool:
    """Remove ``folder`` but not the folders in ``kept``; return whether own files remain."""
    inside = [item for item in kept if relative_to_dir(item, folder) is not None]
    if any(relative_to_dir(item, folder) == Path(".") for item in inside):
        return False
    try:
        if inside:
            return any([_remove_own_files(child, inside) for child in folder.iterdir()])
        if folder.is_dir() and not folder.is_symlink():
            shutil.rmtree(folder)
        else:
            folder.unlink()
    except OSError:
        logger.warning("Could not remove persona files: %s", folder, exc_info=True)
        return True
    return False


def _remove_asset_dirs(
    prefix: str, others: Sequence[Character], base_dirs: Sequence[str | Path]
) -> bool:
    """Remove the persona's files, not another character's; return whether some remain."""
    files_remain = False
    for base_dir in base_dirs if prefix else ():
        try:
            folder = resolve_prefix_dir(base_dir, prefix)
            kept = [
                resolve_prefix_dir(base_dir, other.sprite_prefix)
                for other in others
                if lies_inside(other.sprite_prefix, prefix)
            ]
        except (ValueError, PermissionError):
            files_remain = True  # Unclear whose folder that is, so it stays.
            continue
        if folder.is_dir():
            files_remain |= _remove_own_files(folder, [item for item in kept if item.is_dir()])
    return files_remain


@_with_character_lock
def reset_self_persona(
    target: CharacterPersistenceTarget,
    *,
    upload_dir: str | Path,
    voice_dir: str | Path,
    model_dir: str | Path,
) -> tuple[Character, str | None, bool]:
    """Clear the persona's text, pictures and voices.

    Returns the preset, its former name when that changed, and whether files remain.
    The record is saved first, so a file that is in use never leaves it half reset.
    """
    existing = target.ensure_self_persona()
    preset = build_default_self_persona()
    others = [item for item in target.list_all() if not is_self_persona(item)]
    renamed_from = existing.name if existing.name != preset.name else None
    records = [preset]
    if renamed_from:
        records += rename_references_in_other_graphs(
            others, renamed_id=preset.id, old_name=renamed_from, new_name=preset.name
        )
    save_batch = getattr(target, "save_characters", None)
    if callable(save_batch):
        save_batch(records)
    else:
        for record in records:
            target.save_character(record)

    prefix = str(existing.sprite_prefix or "").strip()
    files_remain = _remove_asset_dirs(prefix, others, (upload_dir, voice_dir, model_dir))
    return preset, renamed_from, files_remain


__all__ = ["reset_self_persona"]
