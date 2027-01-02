"""Session capability injecting per-character inline ``{tag}`` voice reference hints."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from typing import TYPE_CHECKING, Any

from ai.llm.template.integrations.localization import (
    _ui_voice_same_lang,
    resolve_template_locale,
)
from ai.llm.template.session import (
    ALL_VOICE_REFERENCE_CONTEXT_MARKERS,
    VOICE_REFERENCE_CONTEXT_SPEC,
    VoiceReferenceCharacterEntry,
    VoiceReferenceContextPromptContext,
    VoiceReferenceTagEntry,
    strip_system_messages_with_markers,
)
from application.chat.capabilities.contracts import (
    BaseSessionCapability,
    BaseTurnContextProvider,
    SessionRuntimeCapabilityContext,
    StartupCapabilityContext,
    TurnContextProvider,
)
from sdk.adapters.dialog_format import DEFAULT_DIALOG_FORMAT_ID
from sdk.host.voice_tags import normalize_voice_trigger_tag

if TYPE_CHECKING:
    from sdk.hooks import BeforeChatContext


def _session_characters(config: Any, character_names: Sequence[str]) -> list[Any]:
    clean_names = [str(n).strip() for n in character_names if str(n).strip()]
    if not clean_names:
        return []
    getter = getattr(config, "get_character_by_name", None)
    if callable(getter):
        resolved = [getter(name) for name in clean_names]
        return [char for char in resolved if char is not None]
    by_name = {
        str(getattr(char, "name", "") or "").strip(): char
        for char in (getattr(getattr(config, "config", None), "characters", ()) or ())
        if str(getattr(char, "name", "") or "").strip()
    }
    return [by_name[name] for name in clean_names if name in by_name]


def _has_translate_channel(
    config: Any,
    characters: Sequence[Any],
    explicit_flag: Any = None,
) -> bool:
    if isinstance(explicit_flag, bool):
        return explicit_flag
    try:
        return not bool(_ui_voice_same_lang(config, characters=characters))
    except Exception:
        return False


class VoiceReferenceTurnContextProvider(BaseTurnContextProvider):
    """Inject character voice ``{tag}`` options into the system prompt before each turn."""

    capability_id = "voice_references"

    def __init__(
        self,
        *,
        config: Any,
        tts_adapter_getter: Callable[[], Any | None],
        character_names: Sequence[str] = (),
        output_format_id: str = DEFAULT_DIALOG_FORMAT_ID,
        use_llm_translation: bool | None = None,
        player_character: str = "",
        read_player_speech: bool = False,
    ) -> None:
        self._config = config
        self._tts_adapter_getter = tts_adapter_getter
        self._character_names = tuple(
            str(n).strip() for n in character_names if str(n).strip()
        )
        self._output_format_id = str(output_format_id or DEFAULT_DIALOG_FORMAT_ID)
        self._use_llm_translation = use_llm_translation
        self._player_character = str(player_character or "").strip()
        self._read_player_speech = bool(read_player_speech)

    def before_chat(self, context: BeforeChatContext) -> None:
        strip_system_messages_with_markers(
            context.messages, ALL_VOICE_REFERENCE_CONTEXT_MARKERS
        )
        if self._tts_adapter_getter() is None:
            return

        chars = _session_characters(self._config, self._character_names)
        entries: list[VoiceReferenceCharacterEntry] = []
        forbidden_speakers: list[str] = []
        for char in chars:
            char_name = str(getattr(char, "name", "") or "").strip()
            if (
                self._player_character
                and not self._read_player_speech
                and char_name.casefold() == self._player_character.casefold()
            ):
                if char_name:
                    forbidden_speakers.append(char_name)
                continue
            raw_refs = getattr(char, "voice_references", None) or ()
            tag_entries: list[VoiceReferenceTagEntry] = []
            for ref in raw_refs:
                raw_tag = (
                    ref.get("trigger_tag")
                    if isinstance(ref, dict)
                    else getattr(ref, "trigger_tag", "")
                )
                raw_path = (
                    ref.get("path")
                    if isinstance(ref, dict)
                    else getattr(ref, "path", "")
                )
                raw_emotion = (
                    ref.get("emotion")
                    if isinstance(ref, dict)
                    else getattr(ref, "emotion", "")
                )
                clean_tag = normalize_voice_trigger_tag(raw_tag, coerce=True)
                if not clean_tag or not str(raw_path or "").strip():
                    continue
                tag_entries.append(
                    VoiceReferenceTagEntry(
                        trigger_tag=clean_tag,
                        emotion=str(raw_emotion or "").strip(),
                    )
                )
            if tag_entries:
                entries.append(
                    VoiceReferenceCharacterEntry(
                        name=char_name,
                        tags=tuple(tag_entries),
                    )
                )
            elif char_name:
                forbidden_speakers.append(char_name)

        if not entries:
            return

        rendered = VOICE_REFERENCE_CONTEXT_SPEC.render_system(
            VoiceReferenceContextPromptContext(
                entries=tuple(entries),
                forbidden_speakers=tuple(dict.fromkeys(forbidden_speakers)),
                output_format_id=self._output_format_id,
                has_translate_channel=_has_translate_channel(
                    self._config, chars, self._use_llm_translation
                ),
                locale=resolve_template_locale(self._config),
            )
        ).strip()
        if rendered:
            context.messages.append({"role": "system", "content": rendered})


class VoiceReferenceSessionCapability(BaseSessionCapability):
    """Expose per-character emotion voice reference tags to the LLM session."""

    capability_id = "voice_references"

    def __init__(self) -> None:
        self._tts_manager: Any = None
        self._provider: VoiceReferenceTurnContextProvider | None = None

    def _active_tts_adapter(self) -> Any | None:
        return getattr(self._tts_manager, "tts_adapter", None)

    def _build_provider(
        self,
        *,
        config: Any,
        args: Any,
        character_names: Sequence[str],
    ) -> VoiceReferenceTurnContextProvider:
        output_format_id = str(
            getattr(args, "output_format", DEFAULT_DIALOG_FORMAT_ID)
            or DEFAULT_DIALOG_FORMAT_ID
        )
        raw_tr = getattr(args, "use_llm_translation", None)
        explicit_tr = raw_tr if isinstance(raw_tr, bool) else None
        return VoiceReferenceTurnContextProvider(
            config=config,
            tts_adapter_getter=self._active_tts_adapter,
            character_names=character_names,
            output_format_id=output_format_id,
            use_llm_translation=explicit_tr,
            player_character=str(getattr(args, "player_character", "") or "").strip(),
            read_player_speech=bool(getattr(args, "read_player_speech", False)),
        )

    def on_llm_ready(self, context: StartupCapabilityContext) -> None:
        self._tts_manager = getattr(context, "tts_manager", None)
        self._provider = self._build_provider(
            config=context.config,
            args=context.args,
            character_names=context.character_names,
        )
        dispatcher = context.hook_dispatcher
        if dispatcher is None and hasattr(context.llm_manager, "hook_dispatcher"):
            dispatcher = getattr(context.llm_manager, "hook_dispatcher", None)
        if dispatcher is not None and hasattr(dispatcher, "register_before_chat"):
            self._provider.delegates_to_hook_dispatcher = True
            dispatcher.register_before_chat(
                self._provider.before_chat,
                label="voice_references_before_chat",
            )

    def configure_session_runtime(
        self,
        context: SessionRuntimeCapabilityContext,
    ) -> None:
        if self._tts_manager is None:
            self._tts_manager = getattr(context.runtime, "tts_manager", None) or getattr(
                context.startup, "tts_manager", None
            )
        if self._provider is None:
            startup_names = getattr(context.startup, "character_names", ()) or ()
            self._provider = self._build_provider(
                config=context.config,
                args=context.args,
                character_names=startup_names,
            )

    def turn_context_providers(self) -> Sequence[TurnContextProvider]:
        return (self._provider,) if self._provider is not None else ()


__all__ = [
    "VoiceReferenceSessionCapability",
    "VoiceReferenceTurnContextProvider",
]
