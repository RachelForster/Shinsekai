"""Return the built-in persona to its preset while its identity and memories stay."""

from __future__ import annotations

from collections.abc import Sequence
import logging
from pathlib import Path
import shutil

from config.character_ops.relations import rename_references_in_other_graphs
from config.character_ops.target import CharacterPersistenceTarget, _with_character_lock
from config.models import Character, build_default_self_persona, is_self_persona
from sdk.host.path_utils import safe_child_path

logger = logging.getLogger(__name__)


def _owned_by_others(prefix: str, characters: Sequence[Character]) -> bool:
    """Whether another character keeps files in or below ``prefix``."""
    wanted = prefix.replace("\\", "/").strip("/").casefold()
    for character in characters:
        other = str(character.sprite_prefix or "").replace("\\", "/").strip("/ ").casefold()
        if other == wanted or other.startswith(f"{wanted}/"):
            return True
    return False


def _remove_asset_dirs(prefix: str, base_dirs: Sequence[str | Path]) -> bool:
    """Remove the persona's folders; return whether something could not be removed."""
    files_remain = False
    for base_dir in base_dirs:
        base = safe_child_path(Path(base_dir), ".")
        folder = safe_child_path(Path(base_dir), prefix)
        if folder == base or not folder.is_dir():
            continue
        try:
            shutil.rmtree(folder)
        except OSError:
            files_remain = True
            logger.warning("Could not remove persona files: %s", folder, exc_info=True)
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
    if not prefix or _owned_by_others(prefix, others):
        return preset, renamed_from, False
    return preset, renamed_from, _remove_asset_dirs(prefix, (upload_dir, voice_dir, model_dir))


__all__ = ["reset_self_persona"]
