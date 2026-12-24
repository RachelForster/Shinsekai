"""A proactive turn the model chose to leave silent ends cleanly (no error, no empty bubble)."""

from __future__ import annotations

from queue import Queue
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from application.runtime.context import AppRuntime, set_app_runtime
from application.runtime.workers import LLMWorker
from core.chat_history.models import PERCEPTION_SOURCE
from sdk.messages import AGENT_REPORT_SOURCE, PLUGIN_PROMPT_SOURCE, UserInputMessage

pytestmark = pytest.mark.unit


@pytest.fixture(autouse=True)
def _isolate_app_runtime():
    from application.runtime import context as runtime_context

    saved = getattr(runtime_context, "_runtime", None)
    runtime_context._runtime = None
    yield
    runtime_context._runtime = saved


def _run(source: str, reply: str) -> AppRuntime:
    runtime = AppRuntime(
        config=MagicMock(),
        ui_update_manager=MagicMock(chat_history=[]),
        llm_manager=MagicMock(),
        tts_manager=None,
        t2i_manager=None,
        bgm_list=[],
        user_input_queue=Queue(),
        dialog_queue=Queue(),
        presentation_queue=Queue(),
        text_processor=MagicMock(),
        opencc=SimpleNamespace(convert=lambda value: value),
    )
    runtime.config.config.api_config.is_streaming = False
    runtime.llm_manager.output_format = "json_v1"
    runtime.llm_manager.chat.return_value = reply
    set_app_runtime(runtime)
    inputs: Queue = Queue()
    inputs.put(UserInputMessage(text="say something if you like", source=source))
    inputs.put(None)
    LLMWorker(inputs, runtime.dialog_queue).run()
    return runtime


def _error_shown(runtime: AppRuntime) -> bool:
    return any(
        call.kwargs.get("kind") == "error" for call in runtime.ui_update_manager.post_busy_bar.call_args_list
    )


@pytest.mark.parametrize("source", [PERCEPTION_SOURCE, PLUGIN_PROMPT_SOURCE])
@pytest.mark.parametrize("reply", ["", '{"dialog": []}'])
def test_optional_turn_may_end_in_silence(source, reply) -> None:
    runtime = _run(source, reply)

    assert runtime.llm_manager.chat.call_args.kwargs["dialog_silence_allowed"] is True
    assert runtime.dialog_queue.empty()
    assert runtime.presentation_queue.empty()
    assert not _error_shown(runtime)
    assert runtime.chat_turn_service.current_turn().generation_complete.is_set()


def test_task_report_must_speak_and_an_empty_reply_is_still_an_error() -> None:
    runtime = _run(AGENT_REPORT_SOURCE, "")

    assert "dialog_silence_allowed" not in runtime.llm_manager.chat.call_args.kwargs
    assert _error_shown(runtime)
    assert runtime.presentation_queue.get_nowait().is_system_message is True


def test_optional_turn_with_broken_output_is_still_an_error() -> None:
    runtime = _run(PLUGIN_PROMPT_SOURCE, "not a dialog at all")

    assert _error_shown(runtime)
