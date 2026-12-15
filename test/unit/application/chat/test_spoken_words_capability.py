"""With the stage director on, every request asks the reply for spoken words only."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest

from ai.llm.template import PROMPT_CATALOG
from ai.llm.template.session.spoken_words import SPOKEN_WORDS_CONTEXT_MARKER
from application.chat.capabilities import build_default_session_capabilities
from application.chat.capabilities.spoken_words import (
    SpokenWordsSessionCapability,
    SpokenWordsTurnContextProvider,
)
from config.models import ApiConfig
from sdk.hooks import BeforeChatContext

pytestmark = pytest.mark.unit


def _config(enabled: bool | None, language: str = "zh_CN") -> Any:
    config = SimpleNamespace(system_config=SimpleNamespace(ui_language=language))
    if enabled is not None:
        config.api_config = ApiConfig(stage_director_enabled=enabled)
    return SimpleNamespace(config=config)


def _ask(config: Any, messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    context = BeforeChatContext(messages=messages, tools=None, generation_kwargs={}, stream=False)
    SpokenWordsTurnContextProvider(config=config).before_chat(context)
    return context.messages


@pytest.mark.parametrize("language", ["zh_CN", "en", "ja"])
def test_the_rule_follows_a_saved_system_prompt(language: str) -> None:
    saved = {"role": "system", "content": "prompt saved with an old chat"}

    messages = _ask(_config(True, language), [saved, {"role": "user", "content": "hi"}])

    assert messages[0] == saved
    rule = PROMPT_CATALOG.translate("session.spoken_words_rule", locale=language)
    assert messages[-1] == {"role": "system", "content": f"{SPOKEN_WORDS_CONTEXT_MARKER} {rule}"}


def test_the_rule_is_there_once_however_many_requests_a_turn_makes() -> None:
    messages = _ask(_config(True), _ask(_config(True), []))

    assert len(messages) == 1


@pytest.mark.parametrize("enabled", [False, None])
def test_with_the_director_off_the_reply_writes_as_before(enabled: bool | None) -> None:
    stale = _ask(_config(True), [])

    assert _ask(_config(enabled), stale) == []


def test_the_default_session_has_the_rule() -> None:
    capability = next(
        c for c in build_default_session_capabilities().capabilities() if isinstance(c, SpokenWordsSessionCapability)
    )
    assert tuple(capability.turn_context_providers()) == ()

    capability.on_llm_ready(SimpleNamespace(config=_config(True)))

    (provider,) = capability.turn_context_providers()
    assert provider.capability_id == "spoken_words"
