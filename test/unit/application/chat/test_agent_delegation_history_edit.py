"""Reverting or clearing the history holds the task-report poller still; a session behaviour holds reports."""

from __future__ import annotations

import threading
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace

import pytest

from application.chat.capabilities import build_default_session_capabilities
from application.chat.delegation.reporter import ReportStoreUnavailable
from application.chat.runtime.history_edit_guard import HistoryEditGuards
from core.chat_history import storage
from core.chat_history.storage import (
    chat_history_db_path,
    peek_open_session_store,
    remove_chat_history_storage,
    session_id_for_history_path,
)
from test.unit.application.chat.agent_delegation_fakes import FakeHost, result_delivery, task
from test.unit.application.chat.test_agent_delegation_capability import Session
from test.unit.application.chat.test_commands import _execute, command_runtime  # noqa: F401 - fixture
from test.unit.application.test_turn_schedule_workers import (  # noqa: F401 - autouse fixture
    _isolate_app_runtime,
    _run_llm_worker,
)

pytestmark = pytest.mark.unit


@pytest.fixture
def host() -> FakeHost:
    return FakeHost()


def _race(action) -> dict:
    """Run ``action`` on another thread, as the poller or a worker would, and wait for it."""
    seen: dict = {}

    def run() -> None:
        try:
            seen["result"] = action()
        except ReportStoreUnavailable:
            seen["result"] = "unavailable"

    thread = threading.Thread(target=run)
    thread.start()
    thread.join(5)
    assert not thread.is_alive(), "the other thread must never wait for the edit"
    return seen


def test_clearing_never_lets_another_thread_reopen_the_database_between_close_and_delete(
    tmp_path, host, monkeypatch
):
    chat = Session(tmp_path, host)
    host.set_task(task("at-1", status="running"))
    chat.capability.poller.step()
    db_file = chat_history_db_path(chat.history)
    assert db_file.is_file()
    in_window: dict = {}
    real_close = storage.close_session_store

    def close_then_race(path) -> None:  # the window: closed, not deleted yet
        real_close(path)
        in_window["poll"] = _race(chat.capability.poller.step)["result"]
        in_window["pump"] = _race(chat.capability.reporter.pump)["result"]
        in_window["reopened"] = peek_open_session_store(chat.history) is not None
        in_window["file"] = db_file.is_file()

    monkeypatch.setattr(storage, "close_session_store", close_then_race)
    calls = len(host.calls)

    chat.edit_history("clear", lambda: remove_chat_history_storage(chat.history))

    assert in_window == {"poll": None, "pump": "unavailable", "reopened": False, "file": True}
    assert host.calls[calls:] == []  # paused: no host round during the edit
    # The poller resumes on the new database.
    host.set_task(task("at-1", status="succeeded"))
    host.deliver(result_delivery("ad_1"))
    host.set_task(task("at-9", status="succeeded"))
    host.deliver(result_delivery("ad_9", task_id="at-9"))
    chat.capability.poller.step()

    assert host.invalidations == [(session_id_for_history_path(chat.history), "main", "clear")]
    store = chat.capability.reporter._store
    assert store.report("ad_1").reason == "void"  # an earlier task stays taken back
    assert [message.turn_key for message in chat.queued()] == ["ad_9#1"]
    assert Path(store._pool.db_path) == db_file and db_file.is_file()  # a fresh file, opened after the delete
    chat.close()


def test_a_report_turn_meeting_the_clear_is_refused_not_spoken(tmp_path, host, monkeypatch):
    chat = Session(tmp_path, host)
    host.set_task(task("at-1", status="succeeded"))
    host.deliver(result_delivery("ad_1"))
    chat.capability.poller.step()
    (message,) = chat.queued()
    real_close = storage.close_session_store

    def close_then_admit(path) -> None:
        real_close(path)
        _race(lambda: _run_llm_worker(chat.runtime, message))

    monkeypatch.setattr(storage, "close_session_store", close_then_admit)
    chat.edit_history("clear", lambda: remove_chat_history_storage(chat.history))

    chat.runtime.llm_manager.chat.assert_not_called()
    chat.close()


def test_a_revert_pauses_polling_and_resumes_with_a_host_round(tmp_path, host):
    chat = Session(tmp_path, host)
    chat.capability.poller.step()
    during: dict = {}

    def revert() -> None:
        calls = len(host.calls)
        during["poll"] = _race(chat.capability.poller.step)["result"]
        during["host_calls"] = host.calls[calls:]

    chat.edit_history("revert", revert)
    calls = len(host.calls)
    chat.capability.poller.step()

    assert during == {"poll": None, "host_calls": []}
    assert host.calls[calls:] == ["invalidate_origin", "list_agent_tasks", "read_deliveries"]
    chat.close()


def test_the_dispatcher_holds_every_guard_around_clear_and_revert(monkeypatch, command_runtime):  # noqa: F811
    runtime = command_runtime
    events: list[str] = []

    @contextmanager
    def guard(reason: str):
        events.append(f"enter:{reason}")
        yield
        events.append(f"exit:{reason}")

    runtime.dispatcher.history_edit_guards.add(guard)
    runtime.dispatcher.add_history_mutated_listener(lambda reason: events.append(f"notify:{reason}"))
    runtime.dispatcher.history_argument = "session.json"
    monkeypatch.setattr("application.chat.runtime.commands.remove_chat_history_storage",
                        lambda value: events.append("remove"))
    monkeypatch.setattr("application.chat.runtime.commands.clear_chat_history", lambda *args: None)
    monkeypatch.setattr("application.chat.runtime.commands.revert_chat_history",
                        lambda *args, **kwargs: events.append("revert"))

    assert _execute(runtime, "clear-history").ok
    assert _execute(runtime, "revert-history", "1").ok

    assert events == [
        "enter:clear", "remove", "notify:clear", "exit:clear",
        "enter:revert", "revert", "notify:revert", "exit:revert",
    ]


def test_a_guard_that_fails_to_enter_never_blocks_the_edit():
    guards = HistoryEditGuards()
    ran: list[str] = []

    def broken(_reason: str):
        raise RuntimeError("boom")

    guards.add(broken)
    with guards.hold("clear"):
        ran.append("edit")

    assert ran == ["edit"]


def test_while_a_session_behaviour_runs_the_chat_holds_reports_then_tells_them_once(tmp_path, host):
    theater = SimpleNamespace(behavior=object())  # Novel Theater attached
    chat = Session(tmp_path, host, behavior=theater)
    host.set_task(task("at-1", status="succeeded"))
    host.deliver(result_delivery("ad_1"))

    chat.capability.poller.step()
    chat.capability.poller.step()
    assert chat.queued() == []
    assert chat.capability.poller.step() is not None  # keeps ticking locally until it can tell

    theater.behavior = None  # the play ended
    chat.capability.poller.step()
    (message,) = chat.queued()
    chat.capability.poller.step()

    assert message.turn_key == "ad_1#1"  # nothing was tried while the play ran
    assert chat.queued() == []  # and it is scheduled once
    assert host.acked == []  # kept until it is heard (see test_agent_reporter)
    chat.close()


def test_every_chat_checks_its_own_session_behaviour():
    capabilities = build_default_session_capabilities()

    delegation = capabilities.get("agent_delegation")

    assert delegation._behavior is capabilities.get("session_behavior")
    assert delegation.behaviour_running() is False
