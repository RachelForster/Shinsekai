"""The stage's confirm option shows a tool call's arguments as one short line."""

from __future__ import annotations

import json
import threading
import time
from unittest.mock import Mock

import pytest

from application.runtime.summarize_tool_arguments import (
    PER_VALUE_LIMIT,
    TOTAL_LIMIT,
    summarize_tool_arguments,
)

pytestmark = pytest.mark.unit

_BRIEF = (
    "Only create and verify `D:\\Gemini\\gomoku.html`.\nRequirements:\n1. Pure single-file HTML/CSS/JavaScript. "
    + "2. Clean, warm, refined UI with a wood-grain board. " * 20
)


def test_a_delegated_brief_is_cut_to_one_short_line():
    line = summarize_tool_arguments(json.dumps({"task": _BRIEF, "effort": "heavy"}))

    assert "\n" not in line
    assert len(line) <= TOTAL_LIMIT
    task_part = line.split(" · ")[0]
    assert task_part.startswith("task=Only create and verify D:")
    assert len(task_part) <= len("task=") + PER_VALUE_LIMIT
    assert task_part.endswith("…")
    assert line.endswith("effort=heavy")


def test_a_hand_off_shows_only_the_job():
    args = json.dumps({"task": "做一个五子棋网页", "effort": "heavy"}, ensure_ascii=False)

    assert summarize_tool_arguments(args, tool_name="request_agent") == "做一个五子棋网页"
    assert len(summarize_tool_arguments({"task": _BRIEF}, tool_name="request_agent")) == TOTAL_LIMIT


def test_short_arguments_are_shown_whole():
    assert summarize_tool_arguments('{"path": "a.txt", "count": 3}') == "path=a.txt · count=3"


def test_every_value_is_cut_not_only_content():
    line = summarize_tool_arguments({"note": "x" * 200})

    assert line == "note=" + "x" * (PER_VALUE_LIMIT - 1) + "…"


def test_the_whole_line_is_capped():
    args = {f"k{i}": "y" * 50 for i in range(6)}

    line = summarize_tool_arguments(args)

    assert len(line) == TOTAL_LIMIT
    assert line.endswith("…")


def test_text_that_is_not_json_is_shortened_too():
    line = summarize_tool_arguments("not json\n" * 50)

    assert "\n" not in line
    assert len(line) <= TOTAL_LIMIT


@pytest.mark.parametrize("args", ["", "{}", "null"])
def test_no_arguments_give_no_detail(args):
    assert summarize_tool_arguments(args) == ""


def test_the_confirm_option_carries_the_short_line(mock_app_runtime):
    from application.runtime.context import _ApplicationLLMHostRuntime, get_tool_confirmation_controller

    ui = Mock()
    mock_app_runtime.ui_update_manager = ui
    mock_app_runtime.chat_turn_service.begin_turn()
    results: list = []
    args = json.dumps({"task": _BRIEF, "effort": "heavy"})
    thread = threading.Thread(
        target=lambda: results.append(_ApplicationLLMHostRuntime().confirm_risky_tool("request_agent", "high", args)),
        daemon=True,
    )
    thread.start()
    deadline = time.monotonic() + 5
    while not ui.post_tool_confirmation.called and time.monotonic() < deadline:
        time.sleep(0.01)

    kwargs = ui.post_tool_confirmation.call_args.kwargs
    get_tool_confirmation_controller().resolve(kwargs["confirmation_id"], "cancel")
    thread.join(5)

    assert kwargs["detail"] == summarize_tool_arguments(args, tool_name="request_agent")
    assert len(kwargs["detail"]) <= TOTAL_LIMIT
    assert results == [False]
