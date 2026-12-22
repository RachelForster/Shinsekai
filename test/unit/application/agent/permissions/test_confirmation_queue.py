"""Confirmations needed at the same time are asked one after another.

Regression: ``_confirm_with_user`` allowed one card at a time and refused a
confirmation asked meanwhile, and a call arriving while a card was shown was
refused as if its task had stopped. So a parallel call failed without the user
ever seeing it. Now it waits its turn: each card is shown once, in the order
asked, after the one before is answered or has expired, and each answer
applies to its own call. Each card keeps the profile's time limit once shown.
"""

from __future__ import annotations

import threading

from application.agent.permissions import check_native_tool
from sdk.agent import AgentHostToolCall
from test.unit.application.agent.gate_support import pending_request
from test.unit.application.agent.test_bridge_http_tools import bridge  # noqa: F401  (fixture)
from test.unit.application.agent.permissions.test_host_tool_confirmation import (
    confirmation,
    reply,
    service_for,
)
from test.unit.application.agent.test_management import (
    client_session,
    submit,
    terminal,
    wait_for,
)

WRITE_CARD = "agent.confirm.hostWrite"


def save(call_id: str, name: str) -> AgentHostToolCall:
    arguments = {"operation": "characters.save", "body": {"character": {"name": name}}}
    return AgentHostToolCall(call_id=call_id, name="shinsekai.bridge.write", arguments=arguments)


def in_thread(function, *args) -> tuple[threading.Thread, dict]:
    """Run in its own thread, as parallel worker calls do."""
    result: dict = {}
    thread = threading.Thread(target=lambda: result.update(value=function(*args)), daemon=True)
    thread.start()
    return thread, result


def running_task(owner):
    client, session = client_session(owner)
    task_id = submit(client, session, plan={"delayMs": 30000}).task_id
    wait_for(lambda: client.get_task(task_id).status == "running")
    return client, task_id


def still_waiting(thread: threading.Thread, result: dict) -> None:
    thread.join(0.5)
    assert thread.is_alive(), f"refused instead of waiting for its turn: {result}"


def next_card(client, task_id, after: dict) -> dict:
    return wait_for(
        lambda: (card := pending_request(client, task_id))
        and card["inputRequestId"] != after["inputRequestId"]
        and card
    )


def cards(client, task_id) -> list[str]:
    events = client.read_events(task_id, limit=1000).events
    return [event.payload.input_request_id for event in events if event.type == "input.requested"]


def saved(bridge) -> list[str]:
    return [body["character"]["name"] for _, _, _, body in bridge[1]]


def finish(client, task_id) -> None:
    assert client.get_task(task_id).status == "running"  # Not stuck in waiting_input.
    client.cancel_task(task_id)
    terminal(client, task_id)


def test_two_parallel_calls_are_asked_in_turn_and_each_answer_applies(tmp_path, bridge):
    with service_for(tmp_path, bridge) as owner:
        client, task_id = running_task(owner)
        first, first_result = in_thread(owner._invoke_tool, task_id, save("first", "Mika"))
        first_card = confirmation(client, task_id)
        assert first_card["messageParams"]["detail"] == "character.name=Mika"
        second, second_result = in_thread(owner._invoke_tool, task_id, save("second", "Rin"))
        still_waiting(second, second_result)
        assert pending_request(client, task_id)["inputRequestId"] == first_card["inputRequestId"]

        reply(client, task_id, first_card, True)
        second_card = next_card(client, task_id, first_card)
        assert second_card["messageParams"]["detail"] == "character.name=Rin"
        first.join(10)
        assert first_result["value"].ok, first_result["value"].error

        reply(client, task_id, second_card, False)
        second.join(10)
        assert second_result["value"].error.code == "TOOL_DENIED"
        # Each card was shown once, in order; nothing is asked again.
        assert cards(client, task_id) == [
            first_card["inputRequestId"],
            second_card["inputRequestId"],
        ]
        finish(client, task_id)
    assert saved(bridge) == ["Mika"]  # Only the approved save reached the bridge.


def test_after_the_first_card_expires_the_second_call_is_still_asked(tmp_path, bridge):
    with service_for(tmp_path, bridge, input_timeout_ms=3000) as owner:
        client, task_id = running_task(owner)
        first, first_result = in_thread(owner._invoke_tool, task_id, save("first", "Mika"))
        first_card = confirmation(client, task_id)
        second, second_result = in_thread(owner._invoke_tool, task_id, save("second", "Rin"))
        still_waiting(second, second_result)

        # Nobody answers the first: it expires, then the second gets its own card.
        second_card = next_card(client, task_id, first_card)
        first.join(10)
        assert first_result["value"].error.code == "TOOL_DENIED"
        events = client.read_events(task_id, limit=1000).events
        expired = [event.payload.input_request_id for event in events if event.type == "input.expired"]
        assert expired == [first_card["inputRequestId"]]

        reply(client, task_id, second_card, True)
        second.join(10)
        assert second_result["value"].ok, second_result["value"].error
        assert len(cards(client, task_id)) == 2
        finish(client, task_id)
    assert saved(bridge) == ["Rin"]


def test_two_confirmations_at_once_wait_in_line_for_their_cards(tmp_path, bridge):
    with service_for(tmp_path, bridge, input_timeout_ms=3000) as owner:
        client, task_id = running_task(owner)

        def ask(name):
            return owner._confirm_with_user(task_id, WRITE_CARD, {"detail": name}, name)

        first, first_answer = in_thread(ask, "first")
        first_card = confirmation(client, task_id)
        second, second_answer = in_thread(ask, "second")
        third, third_answer = in_thread(ask, "third")
        wait_for(lambda: len(owner._confirm_queue) == 3)
        still_waiting(second, second_answer)

        reply(client, task_id, first_card, False)
        second_card = next_card(client, task_id, first_card)
        assert second_card["messageParams"]["detail"] == "second"
        first.join(10)
        assert first_answer["value"] is False
        # Nobody answers the second: it expires, and the third is still asked.
        third_card = next_card(client, task_id, second_card)
        assert third_card["messageParams"]["detail"] == "third"
        second.join(10)
        assert second_answer["value"] is None
        reply(client, task_id, third_card, True)
        third.join(10)
        assert third_answer["value"] is True
        assert cards(client, task_id) == [
            card["inputRequestId"] for card in (first_card, second_card, third_card)
        ]
        assert len(owner._confirm_queue) == 0
        finish(client, task_id)


def test_a_call_does_not_wait_past_the_workers_patience(tmp_path, bridge, monkeypatch):
    monkeypatch.setattr(check_native_tool, "_QUEUE_WAIT_S", 1)
    with service_for(tmp_path, bridge) as owner:
        client, task_id = running_task(owner)
        first, first_result = in_thread(owner._invoke_tool, task_id, save("first", "Mika"))
        first_card = confirmation(client, task_id)
        second, second_result = in_thread(owner._invoke_tool, task_id, save("second", "Rin"))
        second.join(10)
        assert second_result["value"].error.code == "TOOL_DENIED"  # Never decided late.
        reply(client, task_id, first_card, True)
        first.join(10)
        assert first_result["value"].ok, first_result["value"].error
        assert len(cards(client, task_id)) == 1
        finish(client, task_id)
    assert saved(bridge) == ["Mika"]


def test_waiting_calls_give_up_when_their_task_stops(tmp_path, bridge):
    with service_for(tmp_path, bridge) as owner:
        client, task_id = running_task(owner)
        first, first_result = in_thread(owner._invoke_tool, task_id, save("first", "Mika"))
        confirmation(client, task_id)
        second, second_result = in_thread(owner._invoke_tool, task_id, save("second", "Rin"))
        queued, queued_answer = in_thread(
            owner._confirm_with_user, task_id, WRITE_CARD, {"detail": "x"}, "x"
        )
        still_waiting(second, second_result)
        wait_for(lambda: len(owner._confirm_queue) == 2)
        client.cancel_task(task_id)
        for thread in (first, second, queued):
            thread.join(10)
            assert not thread.is_alive()
        assert first_result["value"].error.code == "TOOL_DENIED"
        assert second_result["value"].error.code == "TOOL_DENIED"
        assert queued_answer["value"] is None
        assert len(cards(client, task_id)) == 1  # Nothing else is shown.
        assert len(owner._confirm_queue) == 0
        terminal(client, task_id)
    assert saved(bridge) == []
