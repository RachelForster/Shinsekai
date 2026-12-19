"""The outfit block of one request: what each character wears and how to change it."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any

from ai.llm.template.integrations.localization import resolve_template_locale
from ai.llm.template.session import (
    OUTFIT_CONTEXT_SPEC,
    OutfitCharacterEntry,
    OutfitContextPromptContext,
)
from application.chat.dialog_formats import resolve_outfit_format_hint
from config.sprites.assets import get_character_assets
from config.sprites.groups import (
    filter_sprite_indices_for_group,
    has_multiple_sprite_groups,
    list_character_sprite_groups,
    resolve_effective_sprite_group,
)
from core.chat_history.models import OutfitState
from core.media.asset_tags import tag_contents


def lookup_character(config: Any | None, name: str) -> Any | None:
    cname = str(name or "").strip()
    if not cname or config is None:
        return None
    getter = getattr(config, "get_character_by_name", None)
    if callable(getter):
        return getter(cname)
    for char in getattr(getattr(config, "config", None), "characters", ()) or ():
        if str(getattr(char, "name", "") or "").strip() == cname:
            return char
    return None


@dataclass(frozen=True)
class OutfitPromptView:
    """What the block is rendered from: one consistent copy of the controller's state."""

    config: Any | None
    character_names: tuple[str, ...]
    media_selection_mode: str
    output_format: str
    auto_switch: bool
    states: Mapping[str, OutfitState] = field(default_factory=dict)
    director_picks_expressions: bool = False
    """The stage director chooses the expressions: only the player's sprite numbers are listed."""
    player_name: str = ""
    failed_switches: frozenset[str] = frozenset()
    """Characters whose outfit change in the last reply named no outfit they have."""


def render_outfit_block(view: OutfitPromptView) -> str:
    if view.config is None:
        return ""

    target_names = list(view.character_names) if view.character_names else [
        str(getattr(c, "name", "") or "").strip()
        for c in (getattr(getattr(view.config, "config", None), "characters", ()) or ())
    ]
    entries: list[OutfitCharacterEntry] = []
    switch_example_character = ""
    switch_example_target_group = ""
    for cname in target_names:
        if not cname:
            continue
        char = lookup_character(view.config, cname)
        if char is None or not has_multiple_sprite_groups(char):
            continue
        groups = tuple(list_character_sprite_groups(char))
        st = view.states.get(cname)
        active_group = resolve_effective_sprite_group(
            char, st.active_group if st is not None else None
        )
        locked = bool(st.locked) if st is not None else False
        if view.auto_switch and not locked and not switch_example_character:
            switch_example_character = cname
            switch_example_target_group = next(
                group for group in groups if group != active_group
            )
        sprite_tag_items: list[tuple[int, str]] = []
        if view.media_selection_mode != "semantic" and (
            not view.director_picks_expressions or cname == view.player_name
        ):
            assets = get_character_assets(
                char, getattr(char, "avatar_type", "static")
            )
            tags = tag_contents(assets.emotion_tags, len(assets.sprites))
            indices = filter_sprite_indices_for_group(char, active_group)
            sprite_tag_items = [
                (idx + 1, str(tags[idx] or ""))
                for idx in indices
                if 0 <= idx < len(assets.sprites)
            ]
        entries.append(
            OutfitCharacterEntry(
                name=cname,
                active_group=active_group,
                locked=locked,
                groups=groups,
                sprite_tag_items=tuple(sprite_tag_items),
            )
        )

    if not entries:
        return ""

    active_locale = resolve_template_locale(view.config)
    custom_rule, custom_example = resolve_outfit_format_hint(
        output_format=view.output_format,
        locale=active_locale,
        media_selection_mode=view.media_selection_mode,
        auto_switch_enabled=bool(
            view.auto_switch and switch_example_character and switch_example_target_group
        ),
        example_character=switch_example_character,
        example_target_group=switch_example_target_group,
        directed_lines=view.director_picks_expressions,
    )
    return OUTFIT_CONTEXT_SPEC.render_system(
        OutfitContextPromptContext(
            entries=tuple(entries),
            media_selection_mode=view.media_selection_mode,
            switch_example_character=switch_example_character,
            switch_example_target_group=switch_example_target_group,
            output_format_id=view.output_format,
            custom_outfit_rule=custom_rule,
            custom_outfit_example=custom_example,
            director_picks_expressions=view.director_picks_expressions,
            failed_switch_names=tuple(entry.name for entry in entries if entry.name in view.failed_switches),
            locale=active_locale,
        )
    )


__all__ = ["OutfitPromptView", "lookup_character", "render_outfit_block"]
