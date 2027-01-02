"""Delegated-task reports reach the user once, at a good moment, and only while they still hold."""

from __future__ import annotations

import pytest

from core.chat_history.agent_report_store import (
    ATTEMPT_COMPLETED,
    ATTEMPT_INTERRUPTED,
    ATTEMPT_VOID,
    REPORT_DROPPED,
    REPORT_HEARD,
    REPORT_OPEN,
)
from application.chat.delegation.reporter import LOST_AFTER_SEC
from sdk.agent import AgentDelegationRequest, AgentRequestError
from sdk.messages import AGENT_QUESTION_SOURCE, AGENT_REPORT_SOURCE
from test.unit.application.chat.agent_delegation_fakes import (
    FakeHost,
    question_delivery,
    result_delivery,
    task,
)
from test.unit.application.chat.agent_report_stage import ReportStage

pytestmark = pytest.mark.unit


@pytest.fixture
def db(tmp_path):
    return tmp_path / "history.db"


def _attempts(stage: ReportStage, delivery_id: str) -> list[tuple[str, str, str]]:
    return [(a.attempt_id, a.mode, a.state) for a in stage.store.attempts(delivery_id)]


def test_a_result_is_told_once_even_when_the_host_sends_it_again_after_a_restart(db):
    host = FakeHost()
    host.set_task(task("at-1", status="succeeded", summary="Renamed 3 files."))
    host.deliver(result_delivery("ad_1", summary="Renamed 3 files."))
    stage = ReportStage(db, host)

    stage.cycle()
    assert stage.keys() == ["ad_1#1"]
    assert stage.delivered[0][1]["source"] == AGENT_REPORT_SOURCE
    turn = stage.tell()
    assert "Renamed 3 files." in stage.texts[turn.id]
    assert stage.store.report("ad_1").status == REPORT_HEARD
    host.fail = {"ack_delivery"}  # the acknowledgement is lost, then the chat process dies
    stage.cycle()
    assert host.acked == []
    stage.close()

    host.fail = set()
    stage = ReportStage(db, host)  # restarted on the same session; the host still holds ad_1
    stage.reporter.recover([])
    stage.cycle()
    assert (stage.delivered, host.acked) == ([], ["ad_1"])
    stage.close()

    host.deliver(result_delivery("ad_1", summary="Renamed 3 files."))  # the host lost the ack
    stage = ReportStage(db, host)
    stage.reporter.recover([])
    stage.cycle()

    assert stage.delivered == []
    assert host.acked == ["ad_1", "ad_1"]
    assert _attempts(stage, "ad_1") == [("ad_1#1", "auto", ATTEMPT_COMPLETED)]
    stage.close()


def test_two_questions_of_one_task_are_asked_and_answered_by_their_own_ids(db):
    host = FakeHost()
    host.set_task(task("at-1", status="waiting_input"), question_id="q-1")
    host.deliver(question_delivery("ad_q1", question_id="q-1", question="Which folder?"))
    stage = ReportStage(db, host)

    stage.cycle()
    assert stage.delivered[0][1]["source"] == AGENT_QUESTION_SOURCE
    first = stage.tell()
    assert '"questionId": "q-1"' in stage.texts[first.id] and "Which folder?" in stage.texts[first.id]
    stage.requester.answer_agent_question("at-1", "q-1", "The notes folder")

    host.set_task(task("at-1", status="waiting_input"), question_id="q-2")
    host.deliver(question_delivery("ad_q2", question_id="q-2", question="Keep the old names?"))
    stage.cycle()
    second = stage.tell()

    assert '"questionId": "q-2"' in stage.texts[second.id] and "q-1" not in stage.texts[second.id]
    with pytest.raises(AgentRequestError):  # an answer meant for the first cannot land on the second
        stage.requester.answer_agent_question("at-1", "q-1", "Yes")
    stage.requester.answer_agent_question("at-1", "q-2", "Yes, keep them")
    assert host.answers == [("at-1", "q-1", "The notes folder"), ("at-1", "q-2", "Yes, keep them")]
    assert {r.delivery_id: r.status for r in stage.store.reports()} == {
        "ad_q1": REPORT_HEARD, "ad_q2": REPORT_HEARD,
    }
    stage.cycle()
    assert sorted(host.acked) == ["ad_q1", "ad_q2"]
    stage.close()


def test_a_question_the_task_moved_past_while_the_chat_was_busy_is_never_asked(db):
    host = FakeHost()
    host.set_task(task("at-1", status="waiting_input"), question_id="q-1")
    host.deliver(question_delivery("ad_q1", question_id="q-1"))
    stage = ReportStage(db, host)
    user_turn = stage.service.begin_turn()  # the user and the role are talking
    stage.cycle()
    assert stage.delivered == []  # waits for an idle pipeline

    # The user answered on the task card; the task asks something else.
    host.pending.clear()
    host.set_task(task("at-1", status="waiting_input"), question_id="q-2")
    host.deliver(question_delivery("ad_q2", question_id="q-2", question="Keep the old names?"))
    stage.cycle()
    stage.end_generation(user_turn)

    assert stage.keys() == ["ad_q1#1"]
    assert stage.take_turn() is None  # the turn already scheduled for q-1 is refused
    assert stage.keys() == ["ad_q2#1"]
    turn = stage.tell()
    assert '"questionId": "q-2"' in stage.texts[turn.id]
    assert (stage.store.report("ad_q1").status, stage.store.report("ad_q1").reason) == (REPORT_DROPPED, "stale")
    stage.cycle()
    assert sorted(host.acked) == ["ad_q1", "ad_q2"]
    stage.close()


def test_a_report_cut_off_midway_is_told_again_at_the_next_idle_moment(db):
    host = FakeHost()
    host.set_task(task("at-1", status="succeeded"))
    host.deliver(result_delivery("ad_1"))
    stage = ReportStage(db, host)
    stage.cycle()

    stage.tell(lines=3, heard=1)  # the user cuts in during the second line

    assert _attempts(stage, "ad_1") == [("ad_1#1", "auto", ATTEMPT_INTERRUPTED)]
    assert stage.store.attempt("ad_1#1").reason == "partial"
    assert stage.store.report("ad_1").status == REPORT_OPEN
    stage.cycle()
    assert host.acked == []  # not heard yet: the host keeps it
    assert stage.keys() == ["ad_1#2"]
    stage.tell()
    stage.cycle()
    assert _attempts(stage, "ad_1") == [
        ("ad_1#1", "auto", ATTEMPT_INTERRUPTED), ("ad_1#2", "replay", ATTEMPT_COMPLETED),
    ]
    assert host.acked == ["ad_1"]
    stage.close()


def test_a_report_cut_off_three_times_is_given_up(db):
    host = FakeHost()
    host.set_task(task("at-1", status="succeeded"))
    host.deliver(result_delivery("ad_1"))
    stage = ReportStage(db, host)
    for _ in range(3):
        stage.cycle()
        stage.tell(lines=2, heard=1)

    stage.cycle()  # gives up instead of a fourth try ...
    stage.cycle()  # ... and acknowledges it

    assert stage.delivered == []
    assert (stage.store.report("ad_1").status, stage.store.report("ad_1").reason) == (REPORT_HEARD, "interrupted")
    assert host.acked == ["ad_1"]
    stage.close()


def test_after_a_revert_reports_of_earlier_tasks_are_never_told(db):
    host = FakeHost()
    host.set_task(task("at-1", status="running"))
    host.set_task(task("at-2", status="succeeded"))
    host.deliver(result_delivery("ad_2", task_id="at-2"))
    stage = ReportStage(db, host)
    stage.cycle()
    assert stage.keys() == ["ad_2#1"]

    assert stage.reporter.invalidate(reason="revert") == ("ad_2",)
    stage.poller.invalidate_origin("revert")
    assert stage.take_turn() is None  # already in the input queue: refused at admission
    # The running task still finishes (the host heard of the revert too late).
    host.set_task(task("at-1", status="succeeded"))
    host.deliver(result_delivery("ad_1", task_id="at-1"))
    stage.cycle()

    assert host.invalidations == [("chat-01", "main", "revert")]
    assert stage.delivered == []
    assert (stage.store.report("ad_1").status, stage.store.report("ad_1").reason) == (REPORT_DROPPED, "void")
    assert sorted(host.acked) == ["ad_1", "ad_2"]
    assert stage.reporter.board() == ()

    receipt = stage.requester.request_agent(AgentDelegationRequest(task="Sort the photos", request_id="rq_3"))
    host.set_task(task(receipt.task_id, status="succeeded"))
    host.deliver(result_delivery("ad_3", task_id=receipt.task_id))
    stage.cycle()
    assert stage.keys() == ["ad_3#1"]  # a job handed over after the revert is told as usual
    stage.close()


def test_do_not_disturb_holds_reports_until_it_ends(db):
    host = FakeHost()
    host.set_task(task("at-1", status="succeeded"))
    stage = ReportStage(db, host)
    stage.service.set_quiet_for(60)
    host.deliver(result_delivery("ad_1"))

    stage.cycle()
    assert stage.delivered == []
    stage.clock.now += 30
    stage.cycle()
    assert stage.delivered == []

    stage.clock.now += 31
    stage.cycle()
    assert stage.keys() == ["ad_1#1"]
    stage.tell()
    assert stage.store.report("ad_1").status == REPORT_HEARD
    stage.close()


def test_do_not_disturb_starting_after_a_report_was_scheduled_defers_it_whole(db):
    host = FakeHost()
    host.set_task(task("at-1", status="succeeded"))
    host.deliver(result_delivery("ad_1"))
    stage = ReportStage(db, host)
    stage.cycle()

    stage.service.set_quiet_for(60)  # while the turn waits in the input queue
    assert stage.take_turn() is None
    stage.cycle()
    assert stage.delivered == []
    stage.clock.now += 61
    stage.cycle()
    turn = stage.take_turn()  # the second try is admitted ...
    stage.service.set_quiet_for(60)
    assert not stage.speak(turn)  # ... and do-not-disturb begins before its first line
    stage.clock.now += 61
    stage.cycle()
    stage.tell()

    assert _attempts(stage, "ad_1") == [
        ("ad_1#1", "auto", ATTEMPT_VOID), ("ad_1#2", "auto", ATTEMPT_VOID), ("ad_1#3", "auto", ATTEMPT_COMPLETED),
    ]
    assert [stage.store.attempt(f"ad_1#{n}").reason for n in (1, 2)] == ["deferred", "deferred"]
    assert stage.store.report("ad_1").status == REPORT_HEARD
    stage.close()


def test_a_report_that_yielded_to_a_question_is_told_right_after_it(db):
    host = FakeHost()
    host.set_task(task("at-1", status="succeeded"))
    host.set_task(task("at-2", status="waiting_input"), question_id="q-1")
    host.deliver(result_delivery("ad_1"))
    stage = ReportStage(db, host)
    stage.cycle()
    host.deliver(question_delivery("ad_q1", task_id="at-2", question_id="q-1"))
    stage.cycle()  # the question waits behind the report already in the input queue

    assert stage.take_turn() is None  # the question outranks the report: it yields at the claim
    assert stage.keys() == ["ad_q1#1"]
    stage.tell()  # the question is asked; the clock never moves past LOST_AFTER_SEC
    assert stage.keys() == ["ad_1#1"]  # the report is handed out as soon as that turn ends
    stage.tell()

    assert {r.delivery_id: r.status for r in stage.store.reports()} == {"ad_1": REPORT_HEARD, "ad_q1": REPORT_HEARD}
    assert _attempts(stage, "ad_1") == [("ad_1#1", "auto", ATTEMPT_COMPLETED)]  # one attempt, not a re-send
    stage.close()


def _drain(stage: ReportStage, *, until_told: int, rounds: int = 8) -> list[str]:
    """Run the chat the way the poller ticks: tell what arrives, else let a second pass."""
    told: list[str] = []
    for _ in range(rounds):
        if len(told) >= until_told:
            break
        turn = stage.tell() if stage.delivered else None
        if turn is not None:
            told.append(stage.texts[turn.id])
        else:
            stage.clock.now += LOST_AFTER_SEC + 1  # a turn that yielded is scheduled again
        stage.cycle()
    return told


def test_a_running_session_behaviour_holds_reports_and_questions_until_it_ends(db):
    host = FakeHost()
    host.set_task(task("at-1", status="succeeded"))
    host.set_task(task("at-2", status="waiting_input"), question_id="q-1")
    host.deliver(result_delivery("ad_1"))
    stage = ReportStage(db, host)
    stage.cycle()
    assert stage.keys() == ["ad_1#1"]  # scheduled before the play began

    stage.behaviour = True  # Novel Theater starts
    assert stage.take_turn() is None  # refused at admission
    host.deliver(question_delivery("ad_q1", task_id="at-2", question_id="q-1"))
    for _ in range(3):
        stage.clock.now += 30
        stage.cycle()
    assert stage.delivered == []

    stage.behaviour = False  # the play ended
    stage.cycle()
    told = _drain(stage, until_told=1)
    stage.behaviour = True  # the next play starts before the rest is told
    for _ in range(3):
        stage.clock.now += LOST_AFTER_SEC + 1
        stage.cycle()
        assert not stage.delivered or stage.take_turn() is None
    stage.behaviour = False
    stage.cycle()
    told += _drain(stage, until_told=1)
    stage.cycle()

    assert len(told) == 2 and any("Which folder?" in text for text in told)
    assert {r.delivery_id: r.status for r in stage.store.reports()} == {"ad_1": REPORT_HEARD, "ad_q1": REPORT_HEARD}
    assert sorted(host.acked) == ["ad_1", "ad_q1"]  # no loss, and each acknowledged once
    told_attempts = [a for d in ("ad_1", "ad_q1") for a in stage.store.attempts(d) if a.state == ATTEMPT_COMPLETED]
    assert len(told_attempts) == 2  # no duplicates
    assert stage.delivered == []
    stage.close()


def test_a_first_line_under_a_running_behaviour_is_refused_without_the_store(db):
    host = FakeHost()
    host.set_task(task("at-1", status="succeeded"))
    host.deliver(result_delivery("ad_1"))
    stage = ReportStage(db, host)
    stage.cycle()
    turn = stage.take_turn()
    stage.behaviour = True

    assert not stage.speak(turn)
    stage.behaviour = False
    stage.cycle()
    stage.tell()

    assert _attempts(stage, "ad_1") == [("ad_1#1", "auto", ATTEMPT_VOID), ("ad_1#2", "auto", ATTEMPT_COMPLETED)]
    assert stage.store.attempt("ad_1#1").reason == "deferred"
    stage.close()
