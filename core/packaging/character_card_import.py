"""Staged import for SillyTavern / CCv2 / CCv3 Character Cards (PNG, JSON, ``.charx``)."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
import os
from pathlib import Path
import re
import tempfile
from uuid import uuid4

from config.models import (
    Character,
    SELF_PERSONA_NAME,
    SELF_PERSONA_SPRITE_PREFIX,
    Sprite,
)
from core.knowledge.lorebook import ParsedLorebook, substitute_card_macros
from core.packaging.character_card_parser import (
    DEFAULT_CHARACTER_COLOR,
    ParsedCharacterCard,
    detect_character_import_kind,
    parse_json_character_card,
    parse_png_character_card,
)
from core.packaging.charx_card import parse_charx_character_card
from core.packaging.character_package_import import StagedCharacterImport
from core.packaging.zip_io import (
    available_destination,
    format_restored_path,
    rollback_staged_assets,
)
from i18n import tr
from sdk.asset_tags import numbered_tags
from sdk.host.file_io import durable_mkdir, durable_rename


@dataclass(frozen=True, slots=True)
class StagedEmbeddedLorebook:
    """Embedded ``character_book`` staged alongside its imported character."""

    character_id: str
    character_name: str
    lorebook: ParsedLorebook


def _resolve_case_insensitive_name_conflict(name: str, existing_names: set[str]) -> str:
    existing_lower = {item.casefold() for item in existing_names if item}
    if name.casefold() not in existing_lower:
        return name
    counter = 1
    candidate = f"{name}（{counter}）"
    while candidate.casefold() in existing_lower:
        counter += 1
        candidate = f"{name}（{counter}）"
    return candidate


def suggest_ascii_sprite_prefix(name: str, existing_prefixes: set[str]) -> str:
    """Generate a unique ASCII ``sprite_prefix`` preserving existing case-insensitive prefixes."""
    used_lower = {SELF_PERSONA_SPRITE_PREFIX.casefold()}
    used_lower.update(str(p).strip().casefold() for p in existing_prefixes if str(p or "").strip())

    slug = re.sub(r"[^a-z0-9]+", "_", str(name or "").strip().lower()).strip("_")
    if not slug or slug == SELF_PERSONA_SPRITE_PREFIX:
        slug = "char"

    candidate = slug
    counter = 1
    while candidate.casefold() in used_lower:
        candidate = f"{slug}{counter}"
        counter += 1
    return candidate


def build_character_setting(card: ParsedCharacterCard, *, character_name: str) -> str:
    """Map Character Card V2/V3 fields into Shinsekai ``character_setting`` Markdown."""
    sections: list[str] = []

    def _sub(text: str) -> str:
        return substitute_card_macros(text, char_name=character_name).strip()

    if card.nickname and card.nickname.casefold() != character_name.casefold():
        sections.append(f"## Nickname\n{_sub(card.nickname)}")
    if card.description:
        sections.append(f"## Description\n{_sub(card.description)}")
    if card.personality:
        sections.append(f"## Personality\n{_sub(card.personality)}")
    if card.scenario:
        sections.append(f"## Scenario\n{_sub(card.scenario)}")
    if card.system_prompt:
        sections.append(f"## System Prompt\n{_sub(card.system_prompt)}")
    if card.mes_example:
        sections.append(f"## Example Dialogue\n{_sub(card.mes_example)}")
    if card.first_mes:
        sections.append(f"## Opening Message\n{_sub(card.first_mes)}")
    if card.alternate_greetings:
        greetings = "\n\n".join(
            f"{idx}. {_sub(greeting)}"
            for idx, greeting in enumerate(card.alternate_greetings, start=1)
        )
        sections.append(f"## Alternate Greetings\n{greetings}")
    if card.post_history_instructions:
        sections.append(f"## Post-History Instructions\n{_sub(card.post_history_instructions)}")
    return "\n\n".join(sections)


def build_character_brief(card: ParsedCharacterCard, *, character_name: str) -> str:
    """Construct a concise ``<= 200``-character summary from personality or description."""
    source = card.personality or card.description or card.scenario or card.first_mes
    if not source:
        return ""
    substituted = substitute_card_macros(source, char_name=character_name).strip()
    paragraphs = [line.strip() for line in substituted.splitlines() if line.strip()]
    first = " ".join(paragraphs[0].split()) if paragraphs else ""
    if len(first) <= 200:
        return first
    return first[:197].rstrip() + "..."


def _write_durable_bytes(destination: Path, data: bytes) -> None:
    durable_mkdir(destination.parent)
    with tempfile.NamedTemporaryFile(
        dir=destination.parent,
        prefix=f".{destination.stem}.",
        suffix=".tmp",
        delete=False,
    ) as handle:
        tmp_path = Path(handle.name)
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())
    try:
        durable_rename(tmp_path, destination, replace=True)
    finally:
        tmp_path.unlink(missing_ok=True)


def stage_character_card_import(
    input_path: str | os.PathLike[str],
    *,
    existing_names: Iterable[str],
    existing_prefixes: Iterable[str],
    sprite_dir: Path,
    cwd_base: Path | None = None,
) -> StagedCharacterImport:
    """Parse a Character Card (PNG / JSON / ``.charx``), stage sprite assets, and build models."""
    source_path = Path(input_path)
    if not source_path.exists():
        raise FileNotFoundError(tr("crud.common.archive_not_found", path=input_path))

    kind = detect_character_import_kind(source_path)
    if kind == "png_card":
        parsed_source = parse_png_character_card(source_path)
    elif kind == "json_card":
        parsed_source = parse_json_character_card(source_path)
    elif kind == "charx_card":
        parsed_source = parse_charx_character_card(source_path)
    else:
        raise ValueError(f"Unsupported character card import kind: {kind}")

    card = parsed_source.card
    staged = StagedCharacterImport()
    try:
        imported_names = {SELF_PERSONA_NAME, *(str(n) for n in existing_names if n)}
        imported_prefixes = {
            SELF_PERSONA_SPRITE_PREFIX,
            *(str(p) for p in existing_prefixes if p),
        }

        new_name = _resolve_case_insensitive_name_conflict(card.name, imported_names)
        new_prefix = suggest_ascii_sprite_prefix(card.name, imported_prefixes)

        dest_sprite_dir = sprite_dir / new_prefix
        sprites: list[Sprite] = []
        sprite_tags: list[str] = []

        if parsed_source.images:
            existed = dest_sprite_dir.exists()
            durable_mkdir(dest_sprite_dir)
            if not existed:
                staged.created_dirs.append(dest_sprite_dir)

            for image in parsed_source.images:
                dest_file = available_destination(dest_sprite_dir, image.filename)
                _write_durable_bytes(dest_file, image.data)
                sprites.append(Sprite(path=format_restored_path(dest_file, cwd_base)))
                sprite_tags.append(image.tag.strip() or "default")

        emotion_tags = numbered_tags("立绘", sprite_tags) if sprites else ""
        model = Character(
            id=uuid4().hex,
            name=new_name,
            color=DEFAULT_CHARACTER_COLOR,
            sprite_prefix=new_prefix,
            sprites=sprites,
            emotion_tags=emotion_tags,
            character_setting=build_character_setting(card, character_name=new_name),
            character_brief=build_character_brief(card, character_name=new_name),
        )
        staged.characters.append(model)
        staged.raw_dicts.append(model.model_dump(mode="json"))
        staged.source_formats[model.id] = card.source_format
        if card.character_book is not None and card.character_book.entries:
            staged.embedded_lorebooks.append(
                StagedEmbeddedLorebook(
                    character_id=model.id,
                    character_name=model.name,
                    lorebook=card.character_book,
                )
            )
        return staged
    except BaseException:
        rollback_staged_assets(staged.created_dirs)
        raise


__all__ = [
    "StagedEmbeddedLorebook",
    "build_character_brief",
    "build_character_setting",
    "stage_character_card_import",
    "suggest_ascii_sprite_prefix",
]
