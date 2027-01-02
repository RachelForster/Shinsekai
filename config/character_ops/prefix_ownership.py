"""Which character a ``sprite_prefix`` folder belongs to, also when folders are nested."""

from __future__ import annotations

from collections.abc import Iterable

from config.character_ops.target import CharacterPersistenceTarget, CharacterProfileError
from config.models import (
    SELF_PERSONA_NAME,
    SELF_PERSONA_SPRITE_PREFIX,
    Character,
    find_self_persona,
    is_self_persona,
    is_self_persona_id,
    is_self_persona_name,
)
from i18n import tr


def _parts(prefix: str | None) -> tuple[str, ...]:
    """Folder names in ``prefix``; names that differ in case only are the same on Windows."""
    raw = str(prefix or "").strip().replace("\\", "/").casefold()
    return tuple(part for part in raw.split("/") if part and part != ".")


def lies_inside(inner: str | None, outer: str | None) -> bool:
    """Whether the folder ``inner`` is somewhere below the folder ``outer``."""
    inner_parts, outer_parts = _parts(inner), _parts(outer)
    return (
        bool(outer_parts)
        and len(inner_parts) > len(outer_parts)
        and inner_parts[: len(outer_parts)] == outer_parts
    )


def _nested(first: str | None, second: str | None) -> bool:
    return lies_inside(first, second) or lies_inside(second, first)


def validate_prefix_ownership(
    target: CharacterPersistenceTarget,
    prefix: str,
    *,
    raw_name: str,
    trimmed_edit_as: str,
    cleaned_id: str,
    existing: Character | None,
) -> None:
    """Refuse a folder that another character uses, or one inside or around it."""
    if not prefix:
        return
    owner_is_self = (
        is_self_persona(existing)
        if existing is not None
        else (
            is_self_persona_id(cleaned_id)
            or (not trimmed_edit_as and is_self_persona_name(raw_name))
        )
    )
    if prefix == SELF_PERSONA_SPRITE_PREFIX and not owner_is_self:
        self_char = find_self_persona(target.list_all())
        self_name = str(getattr(self_char, "name", "") or SELF_PERSONA_NAME)
        raise CharacterProfileError(
            tr("crud.char.prefix_taken_self", prefix=prefix, self_name=self_name)
        )
    for candidate in target.list_all():
        c_prefix = str(getattr(candidate, "sprite_prefix", "") or "").strip()
        if not c_prefix or c_prefix != prefix:
            continue
        if existing is not None:
            same_id = (
                getattr(candidate, "id", None) is not None
                and getattr(candidate, "id", None) == getattr(existing, "id", None)
            )
            if candidate is not existing and not same_id and candidate.name != existing.name:
                raise CharacterProfileError(
                    tr("crud.char.prefix_taken_other", prefix=prefix, owner=candidate.name)
                )
        elif trimmed_edit_as:
            if candidate.name != trimmed_edit_as:
                raise CharacterProfileError(
                    tr("crud.char.prefix_taken_other", prefix=prefix, owner=candidate.name)
                )
        elif not (owner_is_self and is_self_persona(candidate)):
            raise CharacterProfileError(
                tr("crud.char.prefix_taken_other", prefix=prefix, owner=candidate.name)
            )

    # A character that already has such a folder can still be saved; only a new choice is checked.
    if existing is not None and str(existing.sprite_prefix or "").strip() == prefix:
        return
    if not owner_is_self and _nested(prefix, SELF_PERSONA_SPRITE_PREFIX):
        raise CharacterProfileError(
            tr("crud.char.prefix_taken_self", prefix=prefix, self_name=SELF_PERSONA_NAME)
        )
    for candidate in target.list_all():
        is_own_record = candidate is existing or (
            existing is not None and candidate.id == existing.id
        )
        if is_own_record:
            continue
        if _parts(prefix) == _parts(candidate.sprite_prefix):
            raise CharacterProfileError(
                tr("crud.char.prefix_taken_other", prefix=prefix, owner=candidate.name)
            )
        if _nested(prefix, candidate.sprite_prefix):
            raise CharacterProfileError(
                tr(
                    "crud.char.prefix_overlaps_other",
                    prefix=prefix,
                    owner=candidate.name,
                    other=candidate.sprite_prefix,
                )
            )


def refuse_moving_other_folders(
    old_prefix: str, owner: Character, characters: Iterable[Character]
) -> None:
    """Moving a folder would take along another character's folder inside it."""
    for candidate in characters:
        if candidate.id != owner.id and lies_inside(candidate.sprite_prefix, old_prefix):
            raise CharacterProfileError(
                tr(
                    "crud.char.prefix_holds_other",
                    prefix=old_prefix,
                    owner=candidate.name,
                    other=candidate.sprite_prefix,
                )
            )


__all__ = ["lies_inside", "refuse_moving_other_folders", "validate_prefix_ownership"]
