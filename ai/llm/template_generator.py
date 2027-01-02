"""Backward-compatible application facade for Composite dialog templates.

Configuration and plugin discovery stay at this boundary; rendering lives in
``ai.llm.template`` and receives an explicit context. Existing import paths,
method signatures and the ``(template, warning)`` result remain supported.
"""

from collections.abc import Sequence
from typing import Any

from ai.llm.formats import resolve_dialog_format
from config.config_manager import ConfigManager, character_name_key
from config.models import (
    Background,
    SELF_PERSONA_NAME,
    is_self_persona,
    is_self_persona_id,
    is_self_persona_name,
)
from config.providers.llm_features import stage_director_enabled
from core.media.asset_tags import numbered_tags, tag_contents
from core.messaging.formats import writes_directed_lines
from sdk.adapters.dialog_format import DEFAULT_DIALOG_FORMAT_ID
from sdk.types import OutputContractPatch

from .template.dialog import DialogTemplateContext, DialogTemplateSection
from .template.integrations.characters import (
    resolve_chat_template_characters as _resolve_characters,
)
from .template.integrations.localization import (
    TRANSPARENT_BG,
    _target_voice_display_name as _voice_display_name,
    _ui_voice_same_lang as _same_voice_language,
    is_explicit_voice_language as _explicit_voice_language,
    is_transparent_background,
    resolve_template_locale,
    translate_template,
)
from .template.integrations.tools import format_llm_tools_block


config_manager = ConfigManager()
DEFAULT_DIALOG_CONTRACT_ID = "default.dialog.v1"


def _T(key: str, **kwargs) -> str:
    return translate_template(key, config_manager=config_manager, **kwargs)


_DEFAULT_T = _T


def no_valid_characters_message() -> str:
    return _T("err_no_characters")


class NoValidCharactersError(ValueError):
    """Raised when template generation has no resolvable character."""

    error_code = "no_valid_characters"

    def __init__(self) -> None:
        super().__init__(no_valid_characters_message())


def resolve_chat_template_characters(
    selected_characters: Any,
    manager: Any = None,
) -> list[tuple[str, Any]]:
    return _resolve_characters(
        selected_characters,
        config_manager if manager is None else manager,
    )


def normalize_selected_backgrounds(
    selected_backgrounds: Any,
    fallback: Any = "",
) -> list[str]:
    """Return ordered, deduplicated background names, dropping transparent when opaque groups exist."""

    source = (
        list(selected_backgrounds)
        if isinstance(selected_backgrounds, (list, tuple))
        else ([selected_backgrounds] if selected_backgrounds else [])
    )
    if not source and fallback:
        source = [fallback]
    names: list[str] = []
    seen: set[str] = set()
    for raw_name in source:
        name = str(raw_name or "").strip()
        key = name.casefold()
        if name and key not in seen:
            names.append(name)
            seen.add(key)
    opaque = [name for name in names if not is_transparent_background(name)]
    return opaque or names


def resolve_chat_template_background(
    selected_backgrounds: Any,
    manager: Any = None,
) -> Background | None:
    """Resolve selected groups into one ordered, globally numbered catalog."""

    resolved: list[Background] = []
    config = config_manager if manager is None else manager
    for name in normalize_selected_backgrounds(selected_backgrounds):
        if is_transparent_background(name):
            continue
        background = config.get_background_by_name(name)
        if background is not None:
            resolved.append(background)
    if not resolved:
        return None
    if len(resolved) == 1:
        return resolved[0]

    sprites: list[Any] = []
    bgm_list: list[str] = []
    scene_tags: list[str] = []
    music_tags: list[str] = []
    for background in resolved:
        group_sprites = list(background.sprites or [])
        group_bgm = list(background.bgm_list or [])
        sprites.extend(group_sprites)
        bgm_list.extend(group_bgm)
        scene_tags.extend(tag_contents(background.bg_tags, len(group_sprites)))
        music_tags.extend(tag_contents(background.bgm_tags, len(group_bgm)))

    return Background(
        name=" + ".join(background.name for background in resolved),
        sprite_prefix="",
        sprites=sprites,
        bg_tags=numbered_tags("场景", scene_tags),
        bgm_list=bgm_list,
        bgm_tags=numbered_tags("音乐", music_tags),
    )


def _render_template_keys(*keys: str, locale: str | None = None) -> str:
    if locale is not None and _T is _DEFAULT_T:
        return "\n".join(translate_template(key, locale=locale).strip() for key in keys)
    return "\n".join(_T(key).strip() for key in keys)


def _call_locale_hook(hook, *, locale: str, translate) -> str | None:
    try:
        return hook(locale=locale, translate=translate)
    except TypeError:
        return hook(locale=locale)


def format_reminder(
    output_format_id: str = DEFAULT_DIALOG_FORMAT_ID,
    *,
    locale: str | None = None,
) -> str:
    """Close system prompts with the active output-format and tool protocol rules."""
    resolved = resolve_dialog_format(output_format_id)
    resolved_locale = (
        locale if locale is not None else resolve_template_locale(config_manager)
    )
    tr = _T if _T is not _DEFAULT_T else None
    reminder = _call_locale_hook(
        resolved.render_format_reminder,
        locale=resolved_locale,
        translate=tr,
    )
    if not isinstance(reminder, str) or not reminder.strip():
        reminder = _render_template_keys("closing_custom_reminder", locale=locale)
    protocol = _call_locale_hook(
        resolved.render_tool_protocol,
        locale=resolved_locale,
        translate=tr,
    )
    if not isinstance(protocol, str) or not protocol.strip():
        protocol = _render_template_keys("closing_custom_tool_protocol", locale=locale)
    return f"{reminder.strip()}\n{protocol.strip()}"


def json_format_reminder(*, locale: str | None = None) -> str:
    """Close system prompts with the output format and tool protocol rules."""
    return format_reminder(DEFAULT_DIALOG_FORMAT_ID, locale=locale)


def _format_llm_tools_block() -> str:
    return format_llm_tools_block(_T)


_DEFAULT_FORMAT_LLM_TOOLS_BLOCK = _format_llm_tools_block


def _format_llm_tools_block_for_format(output_format_id: str) -> str:
    if _format_llm_tools_block is not _DEFAULT_FORMAT_LLM_TOOLS_BLOCK:
        return _format_llm_tools_block()
    resolved = resolve_dialog_format(output_format_id)
    resolved_locale = resolve_template_locale(config_manager)
    tr = _T if _T is not _DEFAULT_T else None
    custom_intro = _call_locale_hook(
        resolved.render_tools_intro,
        locale=resolved_locale,
        translate=tr,
    )
    intro_text = (
        custom_intro
        if isinstance(custom_intro, str) and custom_intro.strip()
        else _T("custom_tools_intro")
    )

    def _format_translate(key: str, **kwargs: Any) -> str:
        if key == "tools_intro":
            return intro_text
        return _T(key, **kwargs)

    return format_llm_tools_block(_format_translate)


def _ui_voice_same_lang(characters=None) -> bool:
    return _same_voice_language(config_manager, characters=characters)


def _is_explicit_voice_language() -> bool:
    return _explicit_voice_language(config_manager)


def _target_voice_display_name(characters=None) -> str:
    return _voice_display_name(config_manager, _T, characters=characters)


class TemplateGenerator:
    def __init__(
        self,
        output_contract_patches: list[OutputContractPatch] | None = None,
    ) -> None:
        self._output_contract_patches = output_contract_patches

    def _get_output_contract_patches(self) -> list[OutputContractPatch]:
        if self._output_contract_patches is not None:
            return list(self._output_contract_patches)
        try:
            from plugin_system.host import get_plugin_output_contract_patches

            return get_plugin_output_contract_patches(DEFAULT_DIALOG_CONTRACT_ID)
        except Exception:
            return []

    def resolve_chat_template_characters(
        self,
        selected_characters: Any,
    ) -> list[tuple[str, Any]]:
        return resolve_chat_template_characters(selected_characters)

    def generate_chat_template(
        self,
        selected_characters,
        bg_name,
        use_effect,
        use_cg,
        use_llm_translation,
        use_cot=False,
        use_choice=True,
        use_narration=True,
        use_stat=True,
        max_speech_chars: int = 0,
        max_dialog_items: int = 0,
        primary_characters: Any = None,
        media_selection_mode: str = "indexed",
        player_character: str = "",
        read_player_speech: bool = False,
        allow_player_dialogue: bool = True,
        output_format: str = DEFAULT_DIALOG_FORMAT_ID,
        include_character_profiles: bool = True,
        character_entries: Sequence[tuple[str, str]] | None = None,
        stage_director: bool | None = None,
    ):
        """Render the system prompt; ``stage_director`` defaults to the director switch as it is now."""
        if character_entries is not None:
            resolved_pairs: list[tuple[str, Any]] = []
            seen_display: set[str] = set()
            for entry in character_entries:
                if not isinstance(entry, (tuple, list)) or len(entry) != 2:
                    continue
                display_name = str(entry[0] or "").strip()
                local_name = str(entry[1] or "").strip()
                if not local_name:
                    continue
                matched = self.resolve_chat_template_characters([local_name])
                if not matched:
                    continue
                canonical_local, char_obj = matched[0]
                prompt_name = display_name or canonical_local
                if prompt_name in seen_display:
                    continue
                seen_display.add(prompt_name)
                resolved_pairs.append((prompt_name, char_obj))
            characters = resolved_pairs
            if not characters:
                raise NoValidCharactersError()
        else:
            if not selected_characters:
                raise NoValidCharactersError()
            characters = self.resolve_chat_template_characters(selected_characters)
        cleaned_player_arg = str(player_character or "").strip()
        player = next(
            (
                character
                for name, character in characters
                if character_name_key(name) == character_name_key(cleaned_player_arg)
                or (
                    (is_self_persona_name(cleaned_player_arg) or is_self_persona_id(cleaned_player_arg))
                    and is_self_persona(character)
                )
            ),
            None,
        )
        if player is None and cleaned_player_arg:
            if is_self_persona_name(cleaned_player_arg) or is_self_persona_id(
                cleaned_player_arg
            ):
                getter_self = getattr(config_manager, "get_self_persona", None)
                candidate = getter_self() if callable(getter_self) else None
                if candidate is None:
                    getter = getattr(config_manager, "get_character_by_name", None)
                    candidate = getter(SELF_PERSONA_NAME) if callable(getter) else None
                if candidate is not None and is_self_persona(candidate):
                    player = candidate
            else:
                getter = getattr(config_manager, "get_character_by_name", None)
                candidate = getter(cleaned_player_arg) if callable(getter) else None
                if candidate is None:
                    getter_self = getattr(config_manager, "get_self_persona", None)
                    self_candidate = getter_self() if callable(getter_self) else None
                    if (
                        self_candidate is not None
                        and is_self_persona(self_candidate)
                        and character_name_key(
                            str(getattr(self_candidate, "name", "") or "")
                        )
                        == character_name_key(cleaned_player_arg)
                    ):
                        candidate = self_candidate
                if candidate is not None and is_self_persona(candidate):
                    player = candidate
        resolved_player_name = (
            str(getattr(player, "name", "") or cleaned_player_arg).strip()
            if player is not None
            else ""
        )
        if player is not None and not allow_player_dialogue:
            player_is_self = is_self_persona(player)
            resolved_player_key = character_name_key(resolved_player_name)
            characters = [
                (name, character)
                for name, character in characters
                if not (
                    is_self_persona(character)
                    if player_is_self
                    else character_name_key(name) == resolved_player_key
                )
            ]
        if not characters and player is None:
            raise NoValidCharactersError()
        background = resolve_chat_template_background(bg_name)
        has_background = background is not None
        resolved_locale = resolve_template_locale(config_manager)
        resolved_format = resolve_dialog_format(output_format).format_id
        resolved_media_mode = "semantic" if media_selection_mode == "semantic" else "indexed"
        directed_lines = writes_directed_lines(
            director_enabled=(
                stage_director_enabled(config_manager) if stage_director is None else stage_director is True
            ),
            output_format=resolved_format,
            media_selection_mode=resolved_media_mode,
        )
        voice_characters = list(characters)
        if (
            player is not None
            and read_player_speech
            and not any(
                character_name_key(name) == character_name_key(resolved_player_name)
                for name, _character in voice_characters
            )
        ):
            voice_characters.append((resolved_player_name, player))
        effective_translation = bool(
            use_llm_translation and not _ui_voice_same_lang(characters=voice_characters)
        )
        translation_mandatory = bool(
            effective_translation and _is_explicit_voice_language()
        )
        context = DialogTemplateContext(
            characters=tuple(characters),
            translate=_T,
            target_voice_name=_target_voice_display_name(characters=voice_characters),
            json_reminder=format_reminder(resolved_format),
            locale=resolved_locale,
            player_name=resolved_player_name,
            player_character=player,
            read_player_speech=bool(read_player_speech and player is not None),
            allow_player_dialogue=allow_player_dialogue,
            primary_character_names=(
                None
                if primary_characters is None
                else frozenset(
                    name
                    for name, _character in self.resolve_chat_template_characters(
                        primary_characters
                    )
                )
            ),
            tools_block=_format_llm_tools_block_for_format(resolved_format),
            background=background,
            has_real_background=has_background,
            output_contract_patches=tuple(self._get_output_contract_patches()),
            use_effect=use_effect,
            use_cg=use_cg,
            # The director writes the image prompt, so the reply only describes the scene.
            cg_by_director=bool(use_cg) and stage_director_enabled(config_manager),
            use_llm_translation=effective_translation,
            translation_mandatory=translation_mandatory,
            use_cot=use_cot,
            use_choice=use_choice,
            use_narration=use_narration,
            use_stat=use_stat,
            max_speech_chars=max_speech_chars,
            max_dialog_items=max_dialog_items,
            media_selection_mode=resolved_media_mode,
            include_character_profiles=include_character_profiles,
            output_format_id=resolved_format,
            directed_lines=directed_lines,
        )
        return DialogTemplateSection().render(context), ""
