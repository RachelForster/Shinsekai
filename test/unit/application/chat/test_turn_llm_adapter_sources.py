"""Which turn sources switch the main chat model to the ``proactive`` secondary model."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from application.chat.runtime.feature_llm_adapters import (
    PROACTIVE_ADAPTER_ATTR,
    PROACTIVE_TURN_SOURCES,
    turn_llm_adapter,
)
from core.chat_history.models import PERCEPTION_SOURCE
from sdk.adapters.usage import current_usage_feature
from sdk.messages import PLUGIN_PROMPT_SOURCE, USER_INPUT_SOURCE

pytestmark = pytest.mark.unit


def _manager() -> tuple[SimpleNamespace, SimpleNamespace, SimpleNamespace]:
    main_adapter = SimpleNamespace(user_template="T")
    templates: list[str] = []
    proactive = SimpleNamespace(set_user_template=templates.append, templates=templates)
    manager = SimpleNamespace(llm_adapter=main_adapter, **{PROACTIVE_ADAPTER_ATTR: proactive})
    return manager, main_adapter, proactive


def test_only_plugin_prompts_are_proactive_turn_sources() -> None:
    assert PROACTIVE_TURN_SOURCES == frozenset({PLUGIN_PROMPT_SOURCE})


def test_plugin_prompt_turns_still_use_the_proactive_model_and_label() -> None:
    manager, main_adapter, proactive = _manager()

    with turn_llm_adapter(manager, PLUGIN_PROMPT_SOURCE):
        assert manager.llm_adapter is proactive
        assert current_usage_feature() == "proactive"

    assert manager.llm_adapter is main_adapter
    assert proactive.templates == ["T"]


@pytest.mark.parametrize("source", [PERCEPTION_SOURCE, USER_INPUT_SOURCE, ""])
def test_perception_and_user_turns_keep_the_main_chat_model(source: str) -> None:
    manager, main_adapter, proactive = _manager()

    with turn_llm_adapter(manager, source):
        assert manager.llm_adapter is main_adapter
        # Usage falls through to the main chat's own label ("chat"), not "proactive".
        assert current_usage_feature() == "other"

    assert manager.llm_adapter is main_adapter
    assert proactive.templates == []
