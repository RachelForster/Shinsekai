"""Session capability and turn context provider for dynamic TTS expressiveness hints."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from typing import TYPE_CHECKING, Any

from ai.llm.template.session import (
    ALL_TTS_STYLE_CONTEXT_MARKERS,
    strip_system_messages_with_markers,
)
from application.chat.capabilities.contracts import (
    BaseSessionCapability,
    BaseTurnContextProvider,
    SessionRuntimeCapabilityContext,
    StartupCapabilityContext,
    TurnContextProvider,
)
from application.chat.dialog_media.director_mode import DirectorMode, director_mode_of
from application.chat.dialog_media.reply_voice_cues import reply_voice_cue_guidance
from sdk.adapters.dialog_format import DEFAULT_DIALOG_FORMAT_ID

if TYPE_CHECKING:
    from sdk.hooks import BeforeChatContext


class TtsStyleTurnContextProvider(BaseTurnContextProvider):
    """Inject active TTS capability guidance into the system prompt before each chat turn."""

    capability_id = "tts_style"

    def __init__(
        self,
        *,
        config: Any,
        tts_adapter_getter: Callable[[], Any | None],
        output_format_id: str = DEFAULT_DIALOG_FORMAT_ID,
        director_mode: DirectorMode | None = None,
    ) -> None:
        self._config = config
        self._tts_adapter_getter = tts_adapter_getter
        self._output_format_id = str(output_format_id or DEFAULT_DIALOG_FORMAT_ID)
        self._director_enabled = director_mode.enabled if director_mode is not None else None

    def before_chat(self, context: BeforeChatContext) -> None:
        strip_system_messages_with_markers(
            context.messages, ALL_TTS_STYLE_CONTEXT_MARKERS
        )
        # A two-step engine leaves every voice cue to the stage director; with the director on, the
        # reply is only asked for the cues the director does not write (reply_voice_cues).
        rendered = reply_voice_cue_guidance(
            self._tts_adapter_getter(),
            config=self._config,
            output_format_id=self._output_format_id,
            director_enabled=self._director_enabled,
        )
        if rendered:
            context.messages.append({"role": "system", "content": rendered})


class TtsStyleSessionCapability(BaseSessionCapability):
    """Expose active TTS expressiveness flags to the LLM session cleanly."""

    capability_id = "tts_style"

    def __init__(self) -> None:
        self._tts_manager: Any = None
        self._provider: TtsStyleTurnContextProvider | None = None

    def _active_tts_adapter(self) -> Any | None:
        return getattr(self._tts_manager, "tts_adapter", None)

    def on_llm_ready(self, context: StartupCapabilityContext) -> None:
        self._tts_manager = getattr(context, "tts_manager", None)
        output_format_id = str(
            getattr(context.args, "output_format", DEFAULT_DIALOG_FORMAT_ID)
            or DEFAULT_DIALOG_FORMAT_ID
        )
        self._provider = TtsStyleTurnContextProvider(
            config=context.config,
            tts_adapter_getter=self._active_tts_adapter,
            output_format_id=output_format_id,
            director_mode=director_mode_of(context.args),
        )

        dispatcher = context.hook_dispatcher
        if dispatcher is None and hasattr(context.llm_manager, "hook_dispatcher"):
            dispatcher = getattr(context.llm_manager, "hook_dispatcher", None)
        if dispatcher is not None and hasattr(dispatcher, "register_before_chat"):
            self._provider.delegates_to_hook_dispatcher = True
            dispatcher.register_before_chat(
                self._provider.before_chat,
                label="tts_style_before_chat",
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
            output_format_id = str(
                getattr(context.args, "output_format", DEFAULT_DIALOG_FORMAT_ID)
                or DEFAULT_DIALOG_FORMAT_ID
            )
            self._provider = TtsStyleTurnContextProvider(
                config=context.config,
                tts_adapter_getter=self._active_tts_adapter,
                output_format_id=output_format_id,
                director_mode=director_mode_of(context.args),
            )

    def turn_context_providers(self) -> Sequence[TurnContextProvider]:
        return (self._provider,) if self._provider is not None else ()


__all__ = [
    "TtsStyleSessionCapability",
    "TtsStyleTurnContextProvider",
]
