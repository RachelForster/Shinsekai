"""The user asks, on a task card, to hear its result again: told once, at a good moment."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from application.chat.capabilities.agent_delegation import AgentDelegationSessionCapability
from application.chat.delegation.report_replay import REPLAY_COMMAND, REPLAY_MODE, ReplayUnavailable
from application.chat.delegation.reporter import LOST_AFTER_SEC
from core.chat_history.agent_report_store import (
    ATTEMPT_COMPLETED,
    ATTEMPT_INTERRUPTED,
    ATTEMPT_VOID,
    REPORT_HEARD,
)
from sdk.messages import AGENT_REPORT_SOURCE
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


@pytest.fixture
def heard(db):
    """A chat whose task result ``ad_1`` (task ``at-1``) was told and heard."""
    host = FakeHost()
    host.set_task(task("at-1", status="succeeded", summary="Renamed 3 files."))
    host.deliver(result_delivery("ad_1", summary="Renamed 3 files."))
    stage = ReportStage(db, host)
    stage.cycle()
    stage.tell()
    stage.cycle()  # acknowledged to the host
    assert stage.store.report("ad_1").status == REPORT_HEARD
    try:
        yield stage
    finally:
        stage.close()


def _attempts(stage: ReportStage) -> list[tuple[str, str, str]]:
    return [(a.attempt_id, a.mode, a.state) for a in stage.store.attempts("ad_1")]


def _replay(stage: ReportStage, task_id: str = "at-1", root_task_id: str = "") -> None:
    stage.reporter.replays.request({"taskId": task_id, "rootTaskId": root_task_id})


def test_a_heard_result_is_told_again_once_however_often_it_is_asked(heard):
    _replay(heard)
    _replay(heard)  # a double click
    heard.cycle()
    _replay(heard)  # asked again while the turn waits in the input queue
    heard.cycle()

    assert heard.keys() == ["ad_1#2"]
    assert heard.delivered[0][1]["source"] == AGENT_REPORT_SOURCE
    turn = heard.take_turn()
    _replay(heard)  # and while it is being told
    heard.speak(turn)
    heard.cycle()

    assert "Renamed 3 files." in heard.texts[turn.id]
    assert _attempts(heard) == [("ad_1#1", "auto", ATTEMPT_COMPLETED), ("ad_1#2", REPLAY_MODE, ATTEMPT_COMPLETED)]
    assert heard.store.report("ad_1").status == REPORT_HEARD
    assert heard.host.acked == ["ad_1"]  # the host is not told twice
    assert heard.delivered == []

    _replay(heard)  # once told, the user may ask again
    heard.cycle()
    assert heard.keys() == ["ad_1#3"]


def test_do_not_disturb_holds_a_replay_until_it_ends(heard):
    heard.service.set_quiet_for(60)
    _replay(heard)
    for _ in range(2):
        heard.clock.now += 20
        assert heard.cycle() is not None  # the poller keeps an eye on it
    assert heard.delivered == []

    heard.clock.now += 21
    heard.cycle()
    heard.tell()
    assert _attempts(heard)[-1] == ("ad_1#2", REPLAY_MODE, ATTEMPT_COMPLETED)


def test_do_not_disturb_starting_after_the_replay_was_scheduled_defers_it_whole(heard):
    _replay(heard)
    heard.cycle()
    heard.service.set_quiet_for(60)  # while the turn waits in the input queue
    assert heard.take_turn() is None
    heard.cycle()
    heard.clock.now += 61
    heard.cycle()
    turn = heard.take_turn()  # the next try is admitted ...
    heard.service.set_quiet_for(60)
    assert not heard.speak(turn)  # ... and do-not-disturb begins before its first line
    heard.clock.now += 61
    heard.cycle()
    heard.tell()

    assert _attempts(heard)[1:] == [
        ("ad_1#2", REPLAY_MODE, ATTEMPT_VOID), ("ad_1#3", REPLAY_MODE, ATTEMPT_VOID),
        ("ad_1#4", REPLAY_MODE, ATTEMPT_COMPLETED),
    ]
    assert [heard.store.attempt(f"ad_1#{n}").reason for n in (2, 3)] == ["deferred", "deferred"]


def test_a_running_session_behaviour_holds_a_replay(heard):
    heard.behaviour = True
    _replay(heard)
    heard.cycle()
    assert heard.delivered == []
    heard.behaviour = False
    heard.cycle()
    heard.tell()
    assert _attempts(heard)[-1] == ("ad_1#2", REPLAY_MODE, ATTEMPT_COMPLETED)


def test_a_replay_cut_off_is_not_told_again_on_its_own(heard):
    _replay(heard)
    heard.cycle()
    heard.tell(lines=2, heard=1)
    for _ in range(2):
        heard.clock.now += LOST_AFTER_SEC + 1
        heard.cycle()

    assert heard.delivered == []
    assert _attempts(heard)[-1] == ("ad_1#2", REPLAY_MODE, ATTEMPT_INTERRUPTED)
    assert heard.store.report("ad_1").status == REPORT_HEARD


def test_a_revert_ends_a_waiting_replay_and_refuses_new_ones(heard):
    _replay(heard)
    heard.cycle()
    heard.reporter.invalidate(reason="revert")

    assert heard.take_turn() is None  # already in the input queue: refused at admission
    assert _attempts(heard)[-1] == ("ad_1#2", REPLAY_MODE, ATTEMPT_VOID)
    with pytest.raises(ReplayUnavailable) as raised:
        _replay(heard)
    assert (raised.value.error_code, raised.value.http_status) == ("agent_report_replay_unavailable", 409)
    heard.cycle()
    assert heard.delivered == []


def test_a_waiting_replay_does_not_outlive_a_restart(heard, db):
    _replay(heard)
    heard.close()
    stage = ReportStage(db, heard.host)
    stage.reporter.recover([])
    stage.cycle()
    assert stage.delivered == []
    assert [(a.mode, a.state, a.reason) for a in stage.store.attempts("ad_1")][-1] == (REPLAY_MODE, ATTEMPT_VOID, "restart")
    stage.close()


def test_a_later_attempt_of_the_same_task_is_found_by_its_root(db):
    host = FakeHost()
    host.set_task(task("at-2", status="succeeded"))
    delivery = result_delivery("ad_2", task_id="at-2", summary="Second try worked.")
    host.deliver(delivery.model_copy(update={"root_task_id": "at-1"}))
    stage = ReportStage(db, host)
    stage.cycle()
    stage.tell()

    _replay(stage, task_id="at-3", root_task_id="at-1")  # the card's newest attempt sent nothing yet
    stage.cycle()
    turn = stage.tell()
    assert "Second try worked." in stage.texts[turn.id]
    stage.close()


def test_only_a_stored_result_can_be_told_again(db):
    host = FakeHost()
    host.set_task(task("at-1", status="waiting_input"), question_id="q-1")
    host.deliver(question_delivery("ad_q1", question_id="q-1"))
    stage = ReportStage(db, host)
    stage.cycle()
    stage.tell()

    for task_id in ("at-1", "at-unknown"):  # a question is not a result; nothing for an unknown task
        with pytest.raises(ReplayUnavailable):
            _replay(stage, task_id=task_id)
    with pytest.raises(ValueError):
        stage.reporter.replays.request({"rootTaskId": "at-1"})
    stage.close()


def test_a_result_not_told_yet_is_told_as_usual_and_only_once(db):
    host = FakeHost()
    host.set_task(task("at-1", status="succeeded"))
    host.deliver(result_delivery("ad_1"))
    stage = ReportStage(db, host)
    stage.cycle()
    _replay(stage)
    stage.cycle()
    assert stage.keys() == ["ad_1#1"]
    stage.tell()
    stage.cycle()
    assert [(a.mode, a.state) for a in stage.store.attempts("ad_1")] == [("auto", ATTEMPT_COMPLETED)]
    stage.close()


def test_the_chat_takes_the_command_only_with_delegation():
    capability = AgentDelegationSessionCapability()
    handler = capability.command_handlers()[REPLAY_COMMAND]
    with pytest.raises(ReplayUnavailable):
        handler({"taskId": "at-1"})

    requests: list = []
    capability.reporter = SimpleNamespace(replays=SimpleNamespace(request=requests.append))
    handler({"taskId": "at-1"})
    assert requests == [{"taskId": "at-1"}]
    capability.on_shutdown()
    with pytest.raises(ReplayUnavailable):
        handler({"taskId": "at-1"})
