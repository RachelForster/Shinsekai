from __future__ import annotations

from queue import Queue
from types import SimpleNamespace
from unittest.mock import MagicMock

from application.chat.runtime.turn_wiring import create_chat_turn_service
from core.messaging.queue import ClearableQueue


def make_config(*, interrupt_enabled: bool, batch_enabled: bool = False) -> object:
    return SimpleNamespace(
        config=SimpleNamespace(
            api_config=SimpleNamespace(
                interrupt_enabled=interrupt_enabled,
                is_batch_input_enabled=batch_enabled,
                batch_input_timeout=5.0,
                batch_input_separator="\n---\n",
            )
        )
    )


def test_wiring_honors_disabled_interrupt_option() -> None:
    input_queue = Queue()
    llm_manager = MagicMock()
    service = create_chat_turn_service(
        config=make_config(interrupt_enabled=False),
        user_input_queue=input_queue,
        dialog_queue=ClearableQueue(),
        presentation_queue=ClearableQueue(),
        llm_manager=llm_manager,
        ui_worker=MagicMock(),
        ui_updates=MagicMock(),
    )
    turn = service.begin_turn()

    service.submit("next")

    assert not turn.is_cancelled()
    llm_manager.cancel_current_chat.assert_not_called()
    assert input_queue.get_nowait().text == "next"


def test_wiring_preserves_attachment_payloads() -> None:
    input_queue = Queue()
    service = create_chat_turn_service(
        config=make_config(interrupt_enabled=False),
        user_input_queue=input_queue,
        dialog_queue=ClearableQueue(),
        presentation_queue=ClearableQueue(),
        llm_manager=MagicMock(),
        ui_worker=MagicMock(),
        ui_updates=MagicMock(),
    )
    attachments = [{"kind": "file", "name": "notes.txt", "path": "C:/notes.txt"}]

    service.submit("read", attachments=attachments)

    message = input_queue.get_nowait()
    assert message.text == "read"
    assert message.attachments == attachments


def test_wiring_clears_downstream_ports_on_interrupt() -> None:
    input_queue = Queue()
    dialog_queue = ClearableQueue()
    presentation_queue = ClearableQueue()
    llm_manager = MagicMock()
    ui_worker = MagicMock()
    ui_updates = MagicMock()
    dialog_queue.put("pending tts")
    presentation_queue.put("pending audio")
    service = create_chat_turn_service(
        config=make_config(interrupt_enabled=True),
        user_input_queue=input_queue,
        dialog_queue=dialog_queue,
        presentation_queue=presentation_queue,
        llm_manager=llm_manager,
        ui_worker=ui_worker,
        ui_updates=ui_updates,
    )
    old_turn = service.begin_turn()

    service.submit("next")

    assert old_turn.is_cancelled()
    assert dialog_queue.empty()
    assert presentation_queue.empty()
    llm_manager.cancel_current_chat.assert_called_once_with()
    ui_worker.skip_speech.assert_called_once_with()
    ui_updates.hide_busy_bar.assert_called_once_with()
    assert input_queue.get_nowait().text == "next"


def test_wiring_clears_flushed_batch_delivery_when_batch_is_cancelled() -> None:
    input_queue = ClearableQueue()
    service = create_chat_turn_service(
        config=make_config(interrupt_enabled=False, batch_enabled=True),
        user_input_queue=input_queue,
        dialog_queue=ClearableQueue(),
        presentation_queue=ClearableQueue(),
        llm_manager=MagicMock(),
        ui_worker=MagicMock(),
        ui_updates=MagicMock(),
    )
    service.submit("stale branch input")
    service.flush()
    assert not input_queue.empty()

    service.cancel_pending_batch()

    assert input_queue.empty()


def test_wiring_holds_host_turns_until_the_input_worker_finished_its_turn(monkeypatch) -> None:
    from application.chat.runtime import busy_gate
    from application.perception.user_busy import NullUserBusyProbe
    from sdk.messages import AGENT_REPORT_SOURCE, PLUGIN_PROMPT_SOURCE

    monkeypatch.setattr(busy_gate, "create_user_busy_probe", NullUserBusyProbe)

    input_queue = ClearableQueue()
    service = create_chat_turn_service(
        config=make_config(interrupt_enabled=True),
        user_input_queue=input_queue,
        dialog_queue=ClearableQueue(),
        presentation_queue=ClearableQueue(),
        llm_manager=MagicMock(),
        ui_worker=MagicMock(),
        ui_updates=MagicMock(),
    )
    service.submit("hello")
    assert input_queue.get_nowait().text == "hello"  # taken, but not finished
    service.submit("report", source=AGENT_REPORT_SOURCE)
    service.poll()
    assert input_queue.empty()

    input_queue.task_done()
    service.poll()

    report = input_queue.get_nowait()
    assert (report.text, report.source, report.expires_at) == ("report", AGENT_REPORT_SOURCE, None)
    input_queue.task_done()
    service.submit("nudge", source=PLUGIN_PROMPT_SOURCE)
    nudge = input_queue.get_nowait()
    assert nudge.source == PLUGIN_PROMPT_SOURCE and nudge.expires_at is not None
    assert "expires_at" not in nudge.model_dump()
    # Each scheduled turn carries its own claim ticket; like the deadline it stays out of dumps.
    assert (report.ticket_id, nudge.ticket_id) == (1, 2)
    assert "ticket_id" not in nudge.model_dump()


def test_wiring_hands_a_task_turn_key_to_the_worker_and_asks_the_session_reporter() -> None:
    from application.runtime import context as runtime_context
    from sdk.messages import AGENT_REPORT_SOURCE

    input_queue = ClearableQueue()
    service = create_chat_turn_service(
        config=make_config(interrupt_enabled=True),
        user_input_queue=input_queue,
        dialog_queue=ClearableQueue(),
        presentation_queue=ClearableQueue(),
        llm_manager=MagicMock(),
        ui_worker=MagicMock(),
        ui_updates=MagicMock(),
    )
    service.schedule_turn("report", source=AGENT_REPORT_SOURCE, dedupe_key="ad_1#1")
    message = input_queue.get_nowait()
    assert message.turn_key == "ad_1#1" and "turn_key" not in message.model_dump()
    assert service.admit_dequeued(source=message.source, ticket_id=message.ticket_id)
    turn = service.begin_turn(source=message.source)

    asked: list[tuple[int, bool, bool]] = []
    reporter = SimpleNamespace(
        first_output_gate=lambda t, *, quiet, claim: asked.append((t.id, quiet, claim)) or False
    )
    previous = runtime_context._runtime
    runtime_context.set_app_runtime(SimpleNamespace(agent_reports=reporter))
    try:
        assert not service.admit_presentation(turn)
    finally:
        runtime_context.set_app_runtime(previous)
    assert asked == [(turn.id, False, True)] and turn.is_cancelled()
