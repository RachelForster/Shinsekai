"""Task reports and task questions are host-written prompts, not the user's words."""

from __future__ import annotations

import pytest

from core.chat_history.models import (
    SYNTHETIC_INTERNAL_SOURCES,
    is_real_user_turn_message,
    is_synthetic_internal_source,
    render_messages_to_ui_history,
    without_synthetic_internal_messages,
)
from sdk.messages import AGENT_QUESTION_SOURCE, AGENT_REPORT_SOURCE

pytestmark = pytest.mark.unit


@pytest.mark.parametrize("source", [AGENT_REPORT_SOURCE, AGENT_QUESTION_SOURCE])
def test_agent_sources_are_synthetic_internal_turns(source: str) -> None:
    prompt = {"role": "user", "source": source, "content": "Tell the user the task finished."}
    reply = {"role": "assistant", "content": '{"dialog":[{"character_name":"Alice","speech":"Done","sprite":"0"}]}'}

    assert source in SYNTHETIC_INTERNAL_SOURCES
    assert is_synthetic_internal_source(source)
    assert not is_real_user_turn_message(prompt)
    assert without_synthetic_internal_messages([prompt, reply]) == [reply]
    rows = render_messages_to_ui_history([prompt, reply])
    assert all("Tell the user" not in row for row in rows)
    assert any("Done" in row for row in rows)
