"""A scheduled turn handed to the input queue is checked again, as a whole, when it is claimed."""

from __future__ import annotations

import pytest

from core.chat_history.models import PERCEPTION_SOURCE
from sdk.messages import AGENT_QUESTION_SOURCE, AGENT_REPORT_SOURCE, PLUGIN_PROMPT_SOURCE
from test.unit.application.test_turn_schedule_workers import (  # noqa: F401 - autouse isolation
    LINE,
    Clock,
    _isolate_app_runtime,
    _run_llm_worker,
    _runtime,
)

pytestmark = pytest.mark.unit


def _queued(runtime) -> list:
    items = []
    while not runtime.user_input_queue.empty():
        items.append(runtime.user_input_queue.get_nowait())
    return items


def _asked(runtime) -> list[str]:
    return [call.args[0] for call in runtime.llm_manager.chat.call_args_list]


def _finish_current(runtime) -> None:
    service = runtime.chat_turn_service
    service.mark_idle(service.current_turn())


def test_user_inputs_overtake_a_proactive_prompt_still_in_the_queue():
    """Idle: a plugin prompt is handed over, then two user messages arrive before it is taken."""
    runtime = _runtime(Clock(0.0))
    runtime.llm_manager.chat.return_value = LINE
    service = runtime.chat_turn_service
    service.schedule_turn("say something", source=PLUGIN_PROMPT_SOURCE)
    service.submit("user 1")
    service.submit("user 2")

    _run_llm_worker(runtime, *_queued(runtime))

    assert _asked(runtime) == ["user 1", "user 2"]  # each message its own turn, in order
    assert service.current_turn().id == 2


def test_do_not_disturb_that_opened_and_closed_in_the_queue_still_drops_chatter():
    """Handed over at 0 s, 5 s of do-not-disturb, taken at 6 s within its lifetime."""
    clock = Clock(0.0)
    runtime = _runtime(clock)
    runtime.llm_manager.chat.return_value = LINE
    service = runtime.chat_turn_service
    service.schedule_turn("say something", source=PLUGIN_PROMPT_SOURCE)
    service.set_quiet_for(5)

    clock.now = 6.0
    assert service.quiet_remaining() == 0.0
    _run_llm_worker(runtime, *_queued(runtime))

    runtime.llm_manager.chat.assert_not_called()
    assert service.current_turn().id == 0


def test_a_task_report_overtaken_by_user_input_waits_for_the_next_idle_pipeline():
    runtime = _runtime(Clock(0.0))
    runtime.llm_manager.chat.return_value = LINE
    service = runtime.chat_turn_service
    service.schedule_turn("task done", source=AGENT_REPORT_SOURCE)
    service.submit("hello")

    _run_llm_worker(runtime, *_queued(runtime))
    assert _asked(runtime) == ["hello"]
    _finish_current(runtime)
    _run_llm_worker(runtime, *_queued(runtime))

    assert _asked(runtime) == ["hello", "task done"]


def test_a_higher_priority_turn_that_arrived_meanwhile_goes_first():
    runtime = _runtime(Clock(0.0))
    runtime.llm_manager.chat.return_value = LINE
    service = runtime.chat_turn_service
    service.schedule_turn("look", source=PERCEPTION_SOURCE)
    service.schedule_turn("which folder?", source=AGENT_QUESTION_SOURCE)  # waits: the comment is handed over

    _run_llm_worker(runtime, *_queued(runtime))
    assert _asked(runtime) == []
    service.poll()
    _run_llm_worker(runtime, *_queued(runtime))
    _finish_current(runtime)
    _run_llm_worker(runtime, *_queued(runtime))

    assert _asked(runtime) == ["which folder?", "look"]


def test_a_report_that_yielded_to_a_question_goes_right_after_it_without_an_outside_poll():
    """No presentation worker ticks here: the input worker itself hands out what waits."""
    runtime = _runtime(Clock(0.0))
    runtime.llm_manager.chat.return_value = LINE
    service = runtime.chat_turn_service
    service.schedule_turn("task done", source=AGENT_REPORT_SOURCE, dedupe_key="ad_1#1")
    service.schedule_turn("which folder?", source=AGENT_QUESTION_SOURCE, dedupe_key="ad_2#1")

    _run_llm_worker(runtime, *_queued(runtime))  # the report yields: the question outranks it
    question = _queued(runtime)
    assert [(item.text, item.turn_key) for item in question] == [("which folder?", "ad_2#1")]
    _run_llm_worker(runtime, *question)
    _finish_current(runtime)  # the question's turn ends: the report is handed out again at once
    _run_llm_worker(runtime, *_queued(runtime))

    assert _asked(runtime) == ["which folder?", "task done"]


def test_a_report_that_yielded_to_user_input_waits_for_that_turn_to_end():
    runtime = _runtime(Clock(0.0), has_queued_input=lambda: not runtime.user_input_queue.empty())
    runtime.llm_manager.chat.return_value = LINE
    service = runtime.chat_turn_service
    service.schedule_turn("task done", source=AGENT_REPORT_SOURCE)
    service.submit("hello")

    report, user = runtime.user_input_queue.get_nowait(), runtime.user_input_queue.get_nowait()
    runtime.user_input_queue.put(user)  # the worker took the report; the user's line still waits
    _run_llm_worker(runtime, report)
    assert _queued(runtime) == [user]  # nothing handed out ahead of the user's turn

    _run_llm_worker(runtime, user)
    _finish_current(runtime)
    _run_llm_worker(runtime, *_queued(runtime))
    assert _asked(runtime) == ["hello", "task done"]


@pytest.mark.parametrize("ending", ["cancel_batch", "close"])
def test_a_revoked_ticket_never_runs(ending):
    runtime = _runtime(Clock(0.0))
    runtime.llm_manager.chat.return_value = LINE
    service = runtime.chat_turn_service
    service.schedule_turn("task done", source=AGENT_REPORT_SOURCE)
    taken = _queued(runtime)  # the worker already took it off the queue

    getattr(service, "cancel_pending_batch" if ending == "cancel_batch" else "close")()
    _run_llm_worker(runtime, *taken)

    runtime.llm_manager.chat.assert_not_called()


def test_a_requeued_report_does_not_displace_a_newer_one_with_its_key():
    runtime = _runtime(Clock(0.0))
    runtime.llm_manager.chat.return_value = LINE
    service = runtime.chat_turn_service
    service.schedule_turn("attempt 7: half done", source=AGENT_REPORT_SOURCE, dedupe_key="attempt-7")
    service.schedule_turn("attempt 7: done", source=AGENT_REPORT_SOURCE, dedupe_key="attempt-7")
    service.submit("hello")

    _run_llm_worker(runtime, *_queued(runtime))
    _finish_current(runtime)
    _run_llm_worker(runtime, *_queued(runtime))

    assert _asked(runtime) == ["hello", "attempt 7: done"]


def test_turn_admission_hears_the_attempt_key_a_task_report_was_scheduled_with():
    from application.chat.capabilities.pipeline import TurnContextPipeline

    class Spy:
        capability_id = "spy"

        def __init__(self) -> None:
            self.requests = []

        def admit_turn(self, request):
            self.requests.append(request)
            return None

        def contribute_user_prompt(self, _request):
            return None

    runtime = _runtime(Clock(0.0))
    runtime.llm_manager.chat.return_value = LINE
    spy = Spy()
    runtime.turn_context_pipeline = TurnContextPipeline((spy,))
    service = runtime.chat_turn_service
    service.schedule_turn("task done", source=AGENT_REPORT_SOURCE, dedupe_key="ad_1#1")

    _run_llm_worker(runtime, *_queued(runtime))
    _finish_current(runtime)
    service.submit("hello")
    _run_llm_worker(runtime, *_queued(runtime))

    assert [(r.source, r.turn_key, r.turn_id) for r in spy.requests] == [
        (AGENT_REPORT_SOURCE, "ad_1#1", 1),
        ("user", None, 2),
    ]
