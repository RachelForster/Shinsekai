"""Agent task reports in the session database: one row per delivery, one live attempt, guarded moves."""

from __future__ import annotations

import threading

import pytest

from core.chat_history.agent_report_store import (
    ATTEMPT_COMPLETED,
    ATTEMPT_HANDED,
    ATTEMPT_INTERRUPTED,
    ATTEMPT_PENDING,
    ATTEMPT_STARTED,
    ATTEMPT_VOID,
    AgentReportStore,
    NewReport,
    REPORT_DROPPED,
    REPORT_HEARD,
    REPORT_OPEN,
)
from core.chat_history.in_memory import InMemorySessionStore
from core.chat_history.sqlite_session_store import SqliteSessionStore

pytestmark = pytest.mark.unit


def _new(delivery_id: str = "ad_1", *, task_id: str = "task_1", epoch: int = 0, kind: str = "result") -> NewReport:
    return NewReport(
        delivery_id=delivery_id, task_id=task_id, kind=kind, branch_id="main",
        delivery_json='{"deliveryId": "%s"}' % delivery_id, root_task_id=task_id, context_epoch=epoch,
    )


@pytest.fixture
def db_path(tmp_path):
    return tmp_path / "history.db"


def _open(path) -> tuple[SqliteSessionStore, AgentReportStore]:
    session = SqliteSessionStore(path)
    return session, AgentReportStore.for_session(session)


def test_a_delivery_received_again_after_a_restart_is_found_not_added(db_path):
    session, store = _open(db_path)
    stored, created = store.receive(_new(), now_ms=10)
    assert created and stored.status == REPORT_OPEN and not stored.acked
    attempt = store.add_attempt("ad_1", "auto", now_ms=11)
    assert store.move_attempt(attempt.attempt_id, ATTEMPT_HANDED, from_states=(ATTEMPT_PENDING,), now_ms=12)
    assert store.move_attempt(
        attempt.attempt_id, ATTEMPT_COMPLETED, from_states=(ATTEMPT_HANDED,), now_ms=13, history_turn_id="h1"
    )
    assert store.close_report("ad_1", REPORT_HEARD, now_ms=14)
    session.close()

    session, store = _open(db_path)  # the chat process started again
    again, created = store.receive(_new(), now_ms=20)

    assert not created
    assert (again.status, again.received_at_ms) == (REPORT_HEARD, 10)
    assert store.add_attempt("ad_1", "auto", now_ms=21) is None  # heard: never told again
    assert [(a.attempt_id, a.state, a.history_turn_id) for a in store.attempts("ad_1")] == [
        ("ad_1#1", ATTEMPT_COMPLETED, "h1")
    ]
    assert [r.delivery_id for r in store.unacked()] == ["ad_1"]
    assert store.mark_acked("ad_1") and not store.mark_acked("ad_1")
    assert store.unacked() == []
    session.close()


def test_a_report_has_one_live_attempt_and_numbered_retries(db_path):
    session, store = _open(db_path)
    store.receive(_new(), now_ms=1)
    first = store.add_attempt("ad_1", "auto", now_ms=2)

    assert first.attempt_id == "ad_1#1" and first.live
    assert store.add_attempt("ad_1", "retry", now_ms=3) is None
    assert store.move_attempt(first.attempt_id, ATTEMPT_INTERRUPTED, from_states=(ATTEMPT_PENDING,), now_ms=4)
    second = store.add_attempt("ad_1", "replay", now_ms=5)
    assert (second.attempt_id, second.ordinal, second.mode) == ("ad_1#2", 2, "replay")
    assert [a.attempt_id for a in store.attempts_in((ATTEMPT_PENDING,))] == ["ad_1#2"]
    assert store.add_attempt("missing", "auto", now_ms=6) is None
    session.close()


def test_moves_are_conditional_so_a_claim_succeeds_once(db_path):
    session, store = _open(db_path)
    store.receive(_new(), now_ms=1)
    attempt = store.add_attempt("ad_1", "auto", now_ms=2)
    results: list[bool] = []
    barrier = threading.Barrier(4)

    def claim() -> None:
        barrier.wait()
        results.append(
            store.move_attempt(attempt.attempt_id, ATTEMPT_HANDED, from_states=(ATTEMPT_PENDING,), now_ms=3)
        )

    threads = [threading.Thread(target=claim) for _ in range(4)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert sorted(results) == [False, False, False, True]
    assert not store.move_attempt(attempt.attempt_id, ATTEMPT_STARTED, from_states=(ATTEMPT_PENDING,), now_ms=4)
    assert store.move_attempt(attempt.attempt_id, ATTEMPT_STARTED, from_states=(ATTEMPT_HANDED,), now_ms=4)
    session.close()


def test_closing_a_report_voids_its_live_attempt_and_happens_once(db_path):
    session, store = _open(db_path)
    store.receive(_new(), now_ms=1)
    attempt = store.add_attempt("ad_1", "auto", now_ms=2)

    assert store.close_report("ad_1", REPORT_DROPPED, reason="stale", now_ms=3)
    assert not store.close_report("ad_1", REPORT_HEARD, now_ms=4)
    assert store.report("ad_1").reason == "stale"
    assert store.attempt(attempt.attempt_id).state == ATTEMPT_VOID
    with pytest.raises(ValueError):
        store.close_report("ad_1", REPORT_OPEN, now_ms=5)
    session.close()


def test_voiding_a_branch_drops_open_reports_and_remembers_its_tasks(db_path):
    session, store = _open(db_path)
    store.receive(_new("ad_1", task_id="task_1"), now_ms=1)
    store.receive(_new("ad_2", task_id="task_2"), now_ms=2)
    store.close_report("ad_2", REPORT_HEARD, now_ms=3)
    store.add_attempt("ad_1", "auto", now_ms=3)

    dropped = store.void_branch("main", task_ids=("task_1", "task_9", ""), reason="revert", now_ms=4)

    assert dropped == ("ad_1",)
    assert [(r.status, r.reason) for r in store.reports()] == [(REPORT_DROPPED, "revert"), (REPORT_HEARD, "")]
    assert store.attempts_in((ATTEMPT_PENDING,)) == []
    session.close()
    session, store = _open(db_path)
    assert store.voided_tasks("main") == frozenset({"task_1", "task_9"})
    assert store.voided_tasks("other") == frozenset()
    assert store.void_branch("main", task_ids=("task_1",), reason="clear", now_ms=5) == ()
    session.close()


def test_a_session_without_a_database_keeps_reports_in_memory():
    store = AgentReportStore.for_session(InMemorySessionStore())

    stored, created = store.receive(_new(), now_ms=1)

    assert created and store.reports(status=REPORT_OPEN, branch_id="main") == [stored]
