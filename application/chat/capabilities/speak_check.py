"""Session capability: before a turn nobody asked for, she judges whether this is a moment to speak.

A plugin prompt (heartbeat, proactive chatter) makes her speak unasked. The host already drops it
under do-not-disturb and while this computer shows the user is busy (``busy_gate``); what the user
said (a meeting, sleep, "don't disturb me") only she can judge, so such a turn carries one
``[Shinsekai:speak_check]`` block with the reply that says nothing.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import TYPE_CHECKING, Any

from ai.llm.template.integrations.localization import resolve_template_locale
from ai.llm.template.session import strip_system_messages_with_markers
from ai.llm.template.session.speak_check import (
    ALL_SPEAK_CHECK_CONTEXT_MARKERS,
    SPEAK_CHECK_SPEC,
    SpeakCheckPromptContext,
)
from application.chat.capabilities.contracts import (
    BaseSessionCapability,
    BaseTurnContextProvider,
    StartupCapabilityContext,
    TurnContextProvider,
)
from core.messaging.dialog_output import silent_dialog_reply
from sdk.messages import PLUGIN_PROMPT_SOURCE

if TYPE_CHECKING:
    from sdk.hooks import BeforeChatContext


class SpeakCheckTurnContextProvider(BaseTurnContextProvider):
    """Add the block to the requests of a plugin-prompt turn."""

    capability_id = "speak_check"

    def __init__(self, *, config: Any, output_format_id: str) -> None:
        self._config = config
        self._silent_reply = silent_dialog_reply(output_format_id)

    def before_chat(self, context: BeforeChatContext) -> None:
        strip_system_messages_with_markers(context.messages, ALL_SPEAK_CHECK_CONTEXT_MARKERS)
        asked = next((m for m in reversed(context.messages) if m.get("role") == "user"), {})
        if not self._silent_reply or asked.get("source") != PLUGIN_PROMPT_SOURCE:
            return
        block = SPEAK_CHECK_SPEC.render_system(
            SpeakCheckPromptContext(
                silent_reply=self._silent_reply,
                locale=resolve_template_locale(self._config),
            )
        )
        context.messages.append({"role": "system", "content": block})


class SpeakCheckSessionCapability(BaseSessionCapability):
    """Own the speak-check provider of one chat session."""

    capability_id = "speak_check"

    def __init__(self) -> None:
        self._provider: SpeakCheckTurnContextProvider | None = None

    def on_llm_ready(self, context: StartupCapabilityContext) -> None:
        self._provider = SpeakCheckTurnContextProvider(
            config=context.config,
            output_format_id=str(getattr(context.args, "output_format", "") or ""),
        )

    def turn_context_providers(self) -> Sequence[TurnContextProvider]:
        return (self._provider,) if self._provider is not None else ()


__all__ = ["SpeakCheckSessionCapability", "SpeakCheckTurnContextProvider"]
