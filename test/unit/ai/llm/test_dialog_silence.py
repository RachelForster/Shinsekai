"""Optional host-initiated turns may answer with nothing instead of being repaired."""

from __future__ import annotations

import pytest

from ai.llm.llm_manager import LLMManager
from test.mocks import MockLLMAdapter

pytestmark = pytest.mark.unit

VALID_DIALOG = '{"dialog":[{"character_name":"Alice","sprite":"0","speech":"Hi"}]}'


def _chat(manager: LLMManager, *, stream: bool, **kwargs):
    result = manager.chat(
        "anything worth saying?",
        stream=stream,
        include_local_time=False,
        dialog_output_required=True,
        **kwargs,
    )
    return "".join(part for part in result if isinstance(part, str)) if stream else result


@pytest.mark.parametrize("stream", [False, True])
@pytest.mark.parametrize("silent", ["", '{"dialog": []}'])
def test_silence_allowed_turn_is_neither_repaired_nor_kept(stream, silent) -> None:
    adapter = MockLLMAdapter(responses=[silent, VALID_DIALOG])
    manager = LLMManager(adapter=adapter, user_template="S")

    result = _chat(manager, stream=stream, dialog_silence_allowed=True)

    assert result == silent
    assert len(adapter.call_history) == 1
    assert not {"dialog_silence_allowed", "_dialog_silence_allowed"} & set(adapter.call_history[0]["kwargs"])
    assert [message["role"] for message in manager.messages if message["role"] != "system"] == ["user"]


@pytest.mark.parametrize("stream", [False, True])
def test_other_turns_still_repair_an_empty_reply(stream) -> None:
    adapter = MockLLMAdapter(responses=['{"dialog": []}', VALID_DIALOG])
    manager = LLMManager(adapter=adapter, user_template="S")

    _chat(manager, stream=stream)

    assert len(adapter.call_history) == 2
    assert manager.messages[-1]["content"] == VALID_DIALOG


def test_silence_allowed_turn_that_speaks_is_handled_as_usual() -> None:
    adapter = MockLLMAdapter(responses=[VALID_DIALOG])
    manager = LLMManager(adapter=adapter, user_template="S")

    assert _chat(manager, stream=False, dialog_silence_allowed=True) == VALID_DIALOG
    assert manager.messages[-1]["content"] == VALID_DIALOG
