"""Task reports after a restart, a failure or a host outage, and when the poller stops."""

from __future__ import annotations

import logging

import pytest

from application.chat.capabilities.contracts import TurnAdmissionRequest
from application.chat.delegation.report_poller import POLL_INTERVAL_SEC
from core.chat_history.agent_report_store import (
    ATTEMPT_COMPLETED,
    ATTEMPT_FAILED,
    ATTEMPT_INTERRUPTED,
    ATTEMPT_VOID,
    NewReport,
    REPORT_DROPPED,
    REPORT_HEARD,
)
from core.chat_history.identity import CHAT_TURN_ID
from core.chat_history.playback_marks import PLAYBACK_PENDING
from sdk.messages import PLUGIN_PROMPT_SOURCE
from test.unit.application.chat.agent_delegation_fakes import FakeHost, result_delivery, task
from test.unit.application.chat.agent_report_stage import ReportStage

pytestmark = pytest.mark.unit


@pytest.fixture
def db(tmp_path):
    return tmp_path / "history.db"


def _attempts(stage: ReportStage, delivery_id: str) -> list[tuple[str, str, str]]:
    return [(a.attempt_id, a.mode, a.state) for a in stage.store.attempts(delivery_id)]


def _two_results(host: FakeHost) -> None:
    for number in (1, 2):
        host.set_task(task(f"at-{number}", status="succeeded"))
        host.deliver(result_delivery(f"ad_{number}", task_id=f"at-{number}"))


def _crash_while_telling_the_first(db, host: FakeHost) -> str:
    """ad_1's first line is shown when the process dies; ad_2 still waits. Returns ad_1's reply ID."""
    stage = ReportStage(db, host)
    stage.cycle()
    turn = stage.take_turn()
    assert stage.service.admit_presentation(turn)  # first line claimed: handed -> started
    reply_id = stage.history_turn_ids[turn.id]
    stage.crash()
    return reply_id


def test_after_a_restart_a_waiting_report_is_told_and_a_heard_one_is_not_repeated(db):
    host = FakeHost()
    _two_results(host)
    reply_id = _crash_while_telling_the_first(db, host)

    stage = ReportStage(db, host)
    stage.reporter.recover([
        {"role": "user", "content": "report", "source": "agent_report"},
        {"role": "assistant", "content": "All done!", CHAT_TURN_ID: reply_id},  # stored as heard
    ])
    stage.cycle()

    assert _attempts(stage, "ad_1") == [("ad_1#1", "auto", ATTEMPT_COMPLETED)]
    assert stage.store.report("ad_1").status == REPORT_HEARD
    assert _attempts(stage, "ad_2") == [("ad_2#1", "auto", ATTEMPT_VOID), ("ad_2#2", "auto", "pending")]
    assert stage.store.attempt("ad_2#1").reason == "restart"
    assert stage.keys() == ["ad_2#2"]
    assert host.acked == ["ad_1"]
    stage.close()


def test_after_a_restart_a_report_whose_reply_was_not_confirmed_heard_is_told_again(db):
    host = FakeHost()
    _two_results(host)
    reply_id = _crash_while_telling_the_first(db, host)

    stage = ReportStage(db, host)
    stage.reporter.recover([{"role": "assistant", "content": "All", CHAT_TURN_ID: reply_id, PLAYBACK_PENDING: True}])
    stage.cycle()

    assert _attempts(stage, "ad_1")[0] == ("ad_1#1", "auto", ATTEMPT_INTERRUPTED)
    assert stage.store.attempt("ad_1#1").reason == "unheard"
    assert stage.keys() == ["ad_1#2"]  # it came first, so it is told first
    assert stage.store.attempt("ad_1#2").mode == "replay"
    stage.close()


def test_a_report_that_said_nothing_is_tried_once_more_then_dropped_and_acknowledged(db):
    host = FakeHost()
    host.set_task(task("at-1", status="succeeded"))
    host.deliver(result_delivery("ad_1"))
    stage = ReportStage(db, host)
    stage.cycle()
    stage.tell(failed=True)  # every clip fails: nothing was heard
    stage.cycle()
    assert stage.keys() == ["ad_1#2"]
    stage.tell(failed=True)

    stage.cycle()
    stage.cycle()

    assert _attempts(stage, "ad_1") == [("ad_1#1", "auto", ATTEMPT_FAILED), ("ad_1#2", "retry", ATTEMPT_FAILED)]
    assert (stage.store.report("ad_1").status, stage.store.report("ad_1").reason) == (REPORT_DROPPED, "failed")
    assert stage.delivered == [] and host.acked == ["ad_1"]
    stage.close()


def test_without_a_stage_a_report_is_judged_by_how_its_turn_ended(db):
    host = FakeHost()
    host.set_task(task("at-1", status="succeeded"))
    host.deliver(result_delivery("ad_1"))
    stage = ReportStage(db, host, settlement_bound=False)
    stage.cycle()
    stage.tell(lines=2, heard=1)  # interrupted: nothing is known to be heard
    stage.cycle()
    stage.tell()

    assert _attempts(stage, "ad_1") == [
        ("ad_1#1", "auto", ATTEMPT_INTERRUPTED), ("ad_1#2", "replay", ATTEMPT_COMPLETED),
    ]
    stage.close()


def test_the_last_task_report_is_not_missed_and_polling_stops_once_all_is_told(db):
    host = FakeHost()
    host.set_task(task("at-1", status="running"))
    stage = ReportStage(db, host)
    assert stage.cycle() == POLL_INTERVAL_SEC  # a task is running: poll every second

    def finish() -> None:  # the task ends between the two calls of one round
        host.set_task(task("at-1", status="succeeded"))
        host.deliver(result_delivery("ad_1"))

    host.before["read_deliveries"] = [finish]
    calls = len(host.calls)
    assert stage.cycle() == POLL_INTERVAL_SEC
    assert host.calls[calls:] == ["list_agent_tasks", "read_deliveries"]  # tasks first, then reports
    assert stage.keys() == ["ad_1#1"]
    stage.tell()
    stage.cycle()
    assert host.acked == ["ad_1"]

    assert stage.cycle() is None  # nothing running, open or unacknowledged: sleep until woken
    calls = len(host.calls)
    assert stage.cycle() is None and len(host.calls) == calls
    stage.close()


def test_a_host_outage_backs_off_and_the_report_still_arrives(db):
    host = FakeHost()
    host.set_task(task("at-1", status="succeeded"))
    host.deliver(result_delivery("ad_1"))
    host.fail = {"list_agent_tasks"}
    stage = ReportStage(db, host)

    assert [stage.cycle() for _ in range(3)] == [2.0, 4.0, 8.0]
    host.fail = set()
    assert stage.cycle() == POLL_INTERVAL_SEC
    assert stage.keys() == ["ad_1#1"]
    stage.close()


def test_a_context_invalidation_is_sent_once_even_when_it_fails(db, caplog):
    host = FakeHost()
    host.fail = {"invalidate_origin"}
    stage = ReportStage(db, host)
    stage.poller.invalidate_origin("clear")

    with caplog.at_level(logging.WARNING):
        stage.cycle()
        stage.cycle()

    assert host.calls.count("invalidate_origin") == 1
    assert "invalidation failed" in caplog.text
    stage.close()


def test_a_stored_report_this_version_cannot_read_is_dropped(db):
    host = FakeHost()
    stage = ReportStage(db, host)
    stage.store.receive(
        NewReport(delivery_id="ad_9", task_id="at-9", kind="result", branch_id="main", delivery_json="{oops"),
        now_ms=1,
    )

    stage.reporter.pump()

    assert (stage.store.report("ad_9").status, stage.store.report("ad_9").reason) == (REPORT_DROPPED, "unreadable")
    assert stage.delivered == []
    stage.close()


def test_turns_the_reporter_does_not_own_are_left_alone_or_refused(db):
    host = FakeHost()
    stage = ReportStage(db, host)

    chatter = TurnAdmissionRequest(history_turn_id="h", source=PLUGIN_PROMPT_SOURCE, turn_id=1, turn_key="x")
    unkeyed = TurnAdmissionRequest(history_turn_id="h", source="agent_report", turn_id=2)
    unknown = TurnAdmissionRequest(history_turn_id="h", source="agent_report", turn_id=3, turn_key="ad_0#1")

    assert stage.reporter.admit(chatter) is None
    assert stage.reporter.admit(unkeyed) is None
    assert stage.reporter.admit(unknown).admitted is False  # an attempt of a cleared history
    stage.close()
