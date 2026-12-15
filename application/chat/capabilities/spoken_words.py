"""Session capability: while the stage director is on, ask the reply for spoken words only.

The rule goes with every request instead of into the chat template: a saved conversation keeps the
system prompt it was created with, and the director can be switched on or off between turns. With
the director off nothing else writes a line's actions and expressions, so the reply keeps doing it.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import TYPE_CHECKING, Any

from ai.llm.template.core import TemplateContext
from ai.llm.template.integrations.localization import resolve_template_locale
from ai.llm.template.session import strip_system_messages_with_markers
from ai.llm.template.session.spoken_words import ALL_SPOKEN_WORDS_CONTEXT_MARKERS, SPOKEN_WORDS_SPEC
from application.chat.capabilities.contracts import (
    BaseSessionCapability,
    BaseTurnContextProvider,
    StartupCapabilityContext,
    TurnContextProvider,
)
from application.chat.dialog_media.stage_director import stage_director_enabled

if TYPE_CHECKING:
    from sdk.hooks import BeforeChatContext


class SpokenWordsTurnContextProvider(BaseTurnContextProvider):
    capability_id = "spoken_words"

    def __init__(self, *, config: Any) -> None:
        self._config = config

    def before_chat(self, context: BeforeChatContext) -> None:
        strip_system_messages_with_markers(context.messages, ALL_SPOKEN_WORDS_CONTEXT_MARKERS)
        if not stage_director_enabled(self._config):
            return
        rule = SPOKEN_WORDS_SPEC.render_system(TemplateContext(locale=resolve_template_locale(self._config)))
        context.messages.append({"role": "system", "content": rule.strip()})


class SpokenWordsSessionCapability(BaseSessionCapability):
    capability_id = "spoken_words"

    def __init__(self) -> None:
        self._provider: SpokenWordsTurnContextProvider | None = None

    def on_llm_ready(self, context: StartupCapabilityContext) -> None:
        self._provider = SpokenWordsTurnContextProvider(config=context.config)

    def turn_context_providers(self) -> Sequence[TurnContextProvider]:
        return (self._provider,) if self._provider is not None else ()


__all__ = ["SpokenWordsSessionCapability", "SpokenWordsTurnContextProvider"]
