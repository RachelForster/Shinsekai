"""A tool confirmation still on screen ends as a refusal when its turn is interrupted or closed (R05)."""

from __future__ import annotations

import threading
import time
from unittest.mock import Mock

import pytest

from application.runtime.context import _ApplicationLLMHostRuntime

pytestmark = pytest.mark.unit


def _ask(results: list) -> threading.Thread:
    thread = threading.Thread(
        target=lambda: results.append(_ApplicationLLMHostRuntime().confirm_risky_tool("fake_act", "high", "{}")),
        daemon=True,
    )
    thread.start()
    return thread


@pytest.mark.parametrize("ending", ["interrupt", "close"])
def test_ending_the_turn_refuses_the_pending_tool_at_once(mock_app_runtime, ending):
    ui = Mock()
    mock_app_runtime.ui_update_manager = ui
    service = mock_app_runtime.chat_turn_service
    service.begin_turn()
    results: list = []
    thread = _ask(results)
    deadline = time.monotonic() + 5
    while not ui.post_tool_confirmation.called and time.monotonic() < deadline:
        time.sleep(0.01)

    started = time.monotonic()
    service.interrupt() if ending == "interrupt" else service.close()
    thread.join(5)

    assert results == [False]
    assert time.monotonic() - started < 5  # not the confirmation timeout
    ui.clear_tool_confirmation.assert_called_once()
    ui.post_notification.assert_not_called()  # no "timed out" notice


def test_an_answer_before_the_turn_ends_still_counts(mock_app_runtime):
    from application.runtime.context import get_tool_confirmation_controller

    ui = Mock()
    mock_app_runtime.ui_update_manager = ui
    mock_app_runtime.chat_turn_service.begin_turn()
    results: list = []
    thread = _ask(results)
    deadline = time.monotonic() + 5
    while not ui.post_tool_confirmation.called and time.monotonic() < deadline:
        time.sleep(0.01)

    confirmation_id = ui.post_tool_confirmation.call_args.kwargs["confirmation_id"]
    assert get_tool_confirmation_controller().resolve(confirmation_id, "confirm")
    thread.join(5)

    assert results == [True]
