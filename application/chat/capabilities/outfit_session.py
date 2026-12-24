"""Outfit wiring of one chat session: the per-turn block, saving, and the outfit commands."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from typing import TYPE_CHECKING, Any

from ai.llm.template.session import (
    ALL_OUTFIT_CONTEXT_MARKERS,
    strip_system_messages_with_markers,
)
from application.chat.capabilities.contracts import (
    BaseSessionCapability,
    BaseTurnContextProvider,
    SessionRuntimeCapabilityContext,
    StartupCapabilityContext,
    TurnAdmissionDecision,
    TurnAdmissionRequest,
    TurnContextProvider,
)
from application.chat.capabilities.outfit import OutfitRuntimeController
from application.runtime.extensions import RuntimeSlot

OUTFIT_CONTROLLER_SLOT: RuntimeSlot[OutfitRuntimeController] = RuntimeSlot(
    "outfit_controller",
    legacy_attr="outfit_controller",
)
from application.chat.capabilities.stage_notes import replies_leave_expressions_to_director
from sdk.adapters.dialog_format import DEFAULT_DIALOG_FORMAT_ID

if TYPE_CHECKING:
    from sdk.hooks import BeforeChatContext, MessageAddedContext


class OutfitBeforeChatProvider(BaseTurnContextProvider):
    """Inject active outfit state and valid group sprite IDs before each LLM turn."""

    capability_id = "outfit"

    def __init__(self, controller: OutfitRuntimeController) -> None:
        self.controller = controller

    def admit_turn(self, request: TurnAdmissionRequest) -> TurnAdmissionDecision | None:
        self.controller.begin_turn()
        return None

    def before_chat(self, context: BeforeChatContext) -> None:
        strip_system_messages_with_markers(context.messages, ALL_OUTFIT_CONTEXT_MARKERS)
        content = self.controller.format_before_chat_message()
        if content:
            context.messages.append({"role": "system", "content": content})


class OutfitPersistenceProvider(BaseTurnContextProvider):
    """Flush streamed outfit transitions into SqliteSessionStore right after assistant turn row append."""

    capability_id = "outfit_persistence"

    def __init__(self, controller: OutfitRuntimeController) -> None:
        self.controller = controller

    def message_added(self, context: MessageAddedContext) -> None:
        if context.role == "assistant":
            self.controller.flush_pending_to_store()


class OutfitSessionCapability(BaseSessionCapability):
    """Own per-session `OutfitRuntimeController`, prompt context, and outfit commands."""

    capability_id = "outfit"

    def __init__(self) -> None:
        self.controller = OutfitRuntimeController()
        self._before_provider = OutfitBeforeChatProvider(self.controller)
        self._persistence_provider: OutfitPersistenceProvider | None = None
        self._tts_manager: Any = None

    def on_llm_ready(self, context: StartupCapabilityContext) -> None:
        self._tts_manager = getattr(context, "tts_manager", None)
        self.controller.director_picks_expressions = lambda: replies_leave_expressions_to_director(
            context.args, getattr(self._tts_manager, "tts_adapter", None), context.config
        )
        self.controller.player_name = str(getattr(context.args, "player_character", "") or "").strip()
        history_arg = str(getattr(context.args, "history", "") or "").strip()
        media_mode = str(
            getattr(context.args, "media_selection_mode", "indexed") or "indexed"
        )
        output_format = str(
            getattr(context.args, "output_format", DEFAULT_DIALOG_FORMAT_ID)
            or DEFAULT_DIALOG_FORMAT_ID
        )
        raw_auto = getattr(context.args, "auto_outfit_switch", None)
        auto_arg = raw_auto if isinstance(raw_auto, bool) else None
        initial_outfits_raw = str(
            getattr(context.args, "initial_outfits", "") or ""
        ).strip()

        self.controller.initialize(
            context.config,
            history_arg=history_arg,
            media_selection_mode=media_mode,
            output_format=output_format,
            auto_outfit_switch_arg=auto_arg,
            initial_outfits_raw=initial_outfits_raw,
            character_names=context.character_names,
        )
        initial_path = str(getattr(context.args, "init_sprite_path", "") or "")
        if initial_path:
            context.args.init_sprite_path = self.controller.resolve_initial_sprite_path(initial_path)
        if history_arg and self.controller.has_any_multi_group_character():
            self._persistence_provider = OutfitPersistenceProvider(self.controller)
        else:
            self._persistence_provider = None

    def configure_session_runtime(
        self,
        context: SessionRuntimeCapabilityContext,
    ) -> None:
        self._tts_manager = self._tts_manager or getattr(context.runtime, "tts_manager", None)
        self.controller.bind_runtime(
            transport=context.transport if context.mode == "stream" else None,
            ui_updates=context.ui_updates,
        )
        if context.app_runtime is not None:
            try:
                OUTFIT_CONTROLLER_SLOT.set(context.app_runtime, self.controller)
            except Exception:
                pass
        if context.mode == "stream":
            self.controller.emit_state()

    def turn_context_providers(self) -> Sequence[TurnContextProvider]:
        if self._persistence_provider is not None:
            return (self._before_provider, self._persistence_provider)
        return (self._before_provider,)

    def command_handlers(self) -> Mapping[str, Callable[[object], None]]:
        return {
            "set-character-outfit": self._handle_set_character_outfit,
            "set-auto-outfit-switch": self._handle_set_auto_outfit_switch,
        }

    def _handle_set_character_outfit(self, payload: object) -> None:
        if not isinstance(payload, Mapping):
            raise ValueError("set-character-outfit payload must be an object.")
        cname = str(
            payload.get("characterName") or payload.get("name") or ""
        ).strip()
        raw_group = payload.get("group")
        if raw_group is None and "activeGroup" in payload:
            raw_group = payload.get("activeGroup")
        group = str(raw_group).strip() if isinstance(raw_group, str) else None
        locked = (
            bool(payload["locked"])
            if isinstance(payload.get("locked"), bool)
            else None
        )
        self.controller.set_character_outfit(cname, group=group, locked=locked)

    def _handle_set_auto_outfit_switch(self, payload: object) -> None:
        if isinstance(payload, bool):
            enabled = payload
        elif isinstance(payload, Mapping) and isinstance(payload.get("enabled"), bool):
            enabled = bool(payload["enabled"])
        elif isinstance(payload, Mapping) and isinstance(
            payload.get("autoOutfitSwitch"), bool
        ):
            enabled = bool(payload["autoOutfitSwitch"])
        else:
            raise ValueError("set-auto-outfit-switch requires a boolean enabled field.")
        self.controller.set_auto_outfit_switch_enabled(enabled)

    def on_shutdown(self) -> None:
        self.controller.flush_pending_to_store()
        self.controller.bind_runtime(transport=None, ui_updates=None)


__all__ = [
    "OutfitBeforeChatProvider",
    "OutfitPersistenceProvider",
    "OutfitSessionCapability",
]
