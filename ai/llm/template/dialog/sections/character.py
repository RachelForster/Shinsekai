"""Character sprite catalog and profiles."""

from dataclasses import dataclass
from typing import Any
from config.sprites.assets import get_character_assets
from config.models import is_self_persona
from config.sprites.groups import (
    filter_sprite_indices_for_group,
    has_multiple_sprite_groups,
    list_character_sprite_groups,
    resolve_default_sprite_group,
)
from config.sprites.voice import plays_fixed_recording
from core.media.asset_tags import tag_contents

from ...core import Section, TextSection
from ..context import DialogTemplateContext
from ..wardrobe_notes import extract_wardrobe_notes


def _character_sprite_catalog_text(
    context: DialogTemplateContext,
    name: str,
    character: Any,
) -> str:
    assets = get_character_assets(
        character, getattr(character, "avatar_type", "static")
    )
    if not has_multiple_sprite_groups(character):
        return (
            context.translate(
                "sprites_count",
                name=name,
                n=len(assets.sprites),
            )
            + f"{assets.emotion_tags}\n\n"
        )
    default_group = resolve_default_sprite_group(character)
    indices = filter_sprite_indices_for_group(character, default_group)
    tags = tag_contents(assets.emotion_tags, len(assets.sprites))
    filtered_tags = ", ".join(
        f"{idx + 1}:{tags[idx]}" if tags[idx] else f"{idx + 1}:"
        for idx in indices
        if 0 <= idx < len(assets.sprites)
    )
    return (
        context.translate(
            "sprites_count",
            name=name,
            n=len(indices),
        )
        + f"{filtered_tags}\n\n"
    )


def _is_player(context: DialogTemplateContext, name: str, character: Any) -> bool:
    if context.player_character is None:
        return False
    return character is context.player_character or name == str(context.player_name or "").strip()


def _recording_sprites_text(name: str, character: Any) -> str:
    """The character's sprites that play a fixed recording, as ``id:description "recorded words"``."""
    assets = get_character_assets(character, getattr(character, "avatar_type", "static"))
    count = len(assets.sprites)
    indices = (
        filter_sprite_indices_for_group(character, resolve_default_sprite_group(character))
        if has_multiple_sprite_groups(character)
        else range(count)
    )
    tags = tag_contents(assets.emotion_tags, count)
    entries = []
    for idx in indices:
        if not 0 <= idx < count or not plays_fixed_recording(assets.sprites[idx]):
            continue
        words = " ".join(str(getattr(assets.sprites[idx], "voice_text", "") or "").split())
        entries.append(f"{idx + 1:02d}:{tags[idx]}" + (f' "{words}"' if words else ""))
    return ", ".join(entries)


def _directed_sprite_node(
    context: DialogTemplateContext, index: int, name: str, character: Any
) -> TextSection[DialogTemplateContext]:
    """In director mode only the player's sprites are listed, and others' fixed recordings."""
    if _is_player(context, name, character):
        return TextSection(f"sprite.{index}", text=_character_sprite_catalog_text(context, name, character))
    recordings = _recording_sprites_text(name, character)
    return TextSection(
        f"sprite.{index}",
        enabled=bool(recordings),
        text=lambda ctx: ctx.translate("directed_recordings_for", name=name) + f"{recordings}\n\n",
    )


def _sprite_node(
    context: DialogTemplateContext, index: int, name: str, character: Any
) -> TextSection[DialogTemplateContext]:
    if context.leaves_sprites_to_director:
        return _directed_sprite_node(context, index, name, character)
    return TextSection(f"sprite.{index}", text=_character_sprite_catalog_text(context, name, character))


def _with_self_persona_note(
    context: DialogTemplateContext,
    body: str,
    character: Any,
) -> str:
    if not is_self_persona(character):
        return body
    note = context.translate("self_persona_identity_note").strip()
    if not note:
        return body
    return f"{note}\n{body}" if body else note


def _profile_node(
    index: int, name: str, character: Any
) -> TextSection[DialogTemplateContext]:
    setting = str(getattr(character, "character_setting", "") or "")
    self_flagged = is_self_persona(character)
    return TextSection(
        f"profile.{index}",
        enabled=bool(setting) or self_flagged,
        text=lambda context: context.translate("profile_for", name=name)
        + _with_self_persona_note(context, setting, character)
        + "\n\n",
    )


def _wardrobe_note_lines(character: Any, setting: str, brief: str) -> str:
    """Return the wardrobe notes of a multi-outfit character's setting.

    Compact mode shows only the brief for supporting characters, but the outfit
    switching rule relies on wardrobe notes kept in the full setting.
    """
    groups = list_character_sprite_groups(character)
    if len(groups) < 2:
        return ""
    return extract_wardrobe_notes(setting, groups, brief)


def _brief_node(
    index: int, name: str, character: Any
) -> TextSection[DialogTemplateContext]:
    brief = str(getattr(character, "character_brief", "") or "").strip()
    setting = str(getattr(character, "character_setting", "") or "")
    content = brief or setting
    wardrobe = _wardrobe_note_lines(character, setting, brief) if brief else ""
    self_flagged = is_self_persona(character)
    return TextSection(
        f"brief.{index}",
        enabled=bool(content) or self_flagged,
        text=lambda context: context.translate("brief_for", name=name)
        + _with_self_persona_note(context, content, character)
        + (
            "\n" + context.translate("brief_wardrobe_notes") + wardrobe
            if wardrobe
            else ""
        )
        + "\n\n",
    )


@dataclass(frozen=True)
class CharacterSection(Section[DialogTemplateContext]):
    id: str = "characters"

    def _resolve_children(
        self, context: DialogTemplateContext
    ) -> tuple[Section[DialogTemplateContext], ...]:
        primary_names = context.primary_character_names
        primary_characters = (
            context.characters
            if primary_names is None
            else tuple(
                (name, character)
                for name, character in context.characters
                if name in primary_names
            )
        )
        supporting_characters = (
            ()
            if primary_names is None
            else tuple(
                (name, character)
                for name, character in context.characters
                if name not in primary_names
            )
        )
        sprite_nodes = tuple(
            _sprite_node(context, index, name, character)
            for index, (name, character) in enumerate(context.characters)
        )
        sprites = TextSection(
            "sprites",
            enabled=not context.uses_vibe and any(node.enabled for node in sprite_nodes),
            text=context.translate("sprites_header"),
            children=sprite_nodes,
        )
        profiles = TextSection(
            "profiles",
            enabled=context.include_character_profiles,
            text=context.translate("profile_header"),
            children=tuple(
                _profile_node(index, name, character)
                for index, (name, character) in enumerate(primary_characters)
            ),
        )
        briefs = TextSection(
            "briefs",
            enabled=context.include_character_profiles and bool(supporting_characters),
            text=context.translate("brief_header"),
            children=tuple(
                _brief_node(index, name, character)
                for index, (name, character) in enumerate(supporting_characters)
            ),
        )
        return sprites, profiles, briefs, *self.children
