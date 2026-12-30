"""A role chat launched with a delegation client offers the tools and tells the user how jobs went."""

from __future__ import annotations

import time
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from application.chat.capabilities import (
    build_default_session_capabilities,
    build_default_turn_context_pipeline,
)
from application.chat.capabilities.agent_delegation import AgentDelegationSessionCapability
from application.chat.capabilities.pipeline import SessionCapabilitySet
from application.chat.runtime.history_edit_guard import HistoryEditGuards
from core.chat_history.agent_report_store import ATTEMPT_HANDED, REPORT_DROPPED
from core.chat_history.storage import close_session_store, open_session_store, session_id_for_history_path
from sdk.agent import AgentDelegationRequest, NullAgentRequester
from sdk.hooks import BeforeChatContext
from sdk.host.llm_runtime import get_llm_host_runtime
from sdk.messages import AGENT_REPORT_SOURCE
from test.unit.application.chat.agent_delegation_fakes import FakeHost, result_delivery, task
from test.unit.application.test_turn_schedule_workers import (  # noqa: F401 - autouse fixture
    LINE,
    Clock,
    _isolate_app_runtime,
    _run_llm_worker,
    _runtime,
)

pytestmark = pytest.mark.unit

TASKS_MARKER = "[Shinsekai:tasks]"
SKILLS_MARKER = "[Shinsekai:skills]"
AGENT_TOOLS = {"request_agent", "cancel_agent_task", "answer_agent_question", "read_skill"}


class Tools:
    def __init__(self) -> None:
        self.registered: dict[str, object] = {}

    def register_function(self, function, *, name, **_kwargs) -> None:
        self.registered[name] = function

    def unregister_function(self, name: str) -> None:
        self.registered.pop(name, None)


class Session:
    """The parts of a chat session the capability is wired into."""

    def __init__(self, tmp_path, host: FakeHost | None, *, behavior=None) -> None:
        self.history = str(tmp_path / "chat_session")
        (tmp_path / "chat_session").mkdir(exist_ok=True)
        open_session_store(self.history)
        self.host = host
        self.runtime = _runtime(Clock(0.0))
        self.runtime.turn_context_pipeline = build_default_turn_context_pipeline()
        self.runtime.llm_manager.chat.return_value = LINE
        self.messages: list[dict] = []
        self.tools = Tools()
        self.llm_manager = SimpleNamespace(tools_manager=self.tools, get_messages=lambda: self.messages,
                                           hook_dispatcher=None)
        self.listeners: list = []
        self.capability = AgentDelegationSessionCapability(behavior=behavior)
        self.capabilities = SessionCapabilitySet((self.capability,))
        args = SimpleNamespace(history=self.history, player_character="Kai")
        config = SimpleNamespace(config=SimpleNamespace(system_config=SimpleNamespace(ui_language="en")))
        self.capabilities.on_llm_ready(SimpleNamespace(llm_manager=self.llm_manager, args=args, config=config))
        self.capabilities.configure_session_runtime(SimpleNamespace(
            args=args, config=config, startup=SimpleNamespace(llm_manager=self.llm_manager),
            transport=SimpleNamespace(agent_delegation=host), chat_turn_service=self.runtime.chat_turn_service,
            app_runtime=self.runtime,
        ))
        self.guards = HistoryEditGuards()
        dispatcher = SimpleNamespace(add_history_mutated_listener=self.listeners.append,
                                     history_edit_guards=self.guards)
        self.capabilities.bind_streaming_session(SimpleNamespace(
            bindings=SimpleNamespace(command_dispatcher=dispatcher), app_runtime=self.runtime))

    def edit_history(self, reason: str, edit=lambda: None) -> None:
        """What the command dispatcher does: hold, edit, tell the listeners, let go."""
        with self.guards.hold(reason):
            edit()
            for listener in self.listeners:
                listener(reason)

    def request(self, **kwargs):
        return self.llm_manager.hook_dispatcher, BeforeChatContext(
            messages=kwargs.get("messages", [{"role": "user", "content": "hi"}]),
            tools=kwargs.get("tools"), generation_kwargs={}, stream=False,
        )

    def queued(self) -> list:
        items = []
        while not self.runtime.user_input_queue.empty():
            items.append(self.runtime.user_input_queue.get_nowait())
        return items

    def close(self) -> None:
        self.capabilities.on_shutdown()
        close_session_store(self.history)


@pytest.fixture
def host() -> FakeHost:
    return FakeHost()


@pytest.fixture
def session(tmp_path, host):
    chat = Session(tmp_path, host)
    try:
        yield chat
    finally:
        chat.close()


def test_every_chat_session_has_the_capability() -> None:
    capabilities = build_default_session_capabilities().capabilities()
    assert any(isinstance(c, AgentDelegationSessionCapability) for c in capabilities)


def test_without_a_delegation_client_the_tools_are_withdrawn_and_nothing_runs(tmp_path) -> None:
    chat = Session(tmp_path, None)
    chat.tools.registered["request_agent"] = object()  # left behind by an earlier chat

    try:
        chat.capabilities.configure_session_runtime(SimpleNamespace(
            args=SimpleNamespace(history=chat.history), config=None, startup=None,
            transport=SimpleNamespace(agent_delegation=None), chat_turn_service=chat.runtime.chat_turn_service,
            app_runtime=chat.runtime,
        ))

        assert chat.tools.registered == {}
        assert chat.capability.reporter is None and chat.capability.poller is None
        assert chat.runtime.agent_reports is None
        assert isinstance(chat.runtime.agent_requester, NullAgentRequester)
        assert chat.capabilities.capabilities()[0].turn_context_providers() == ()
    finally:
        chat.close()


def test_a_delegating_chat_offers_the_tools_and_wakes_the_poller_when_it_hands_a_job_over(session, host):
    assert set(session.tools.registered) == AGENT_TOOLS
    assert session.runtime.agent_reports is session.capability.reporter
    requester = get_llm_host_runtime().get_agent_requester()  # what the role's tools ask
    assert repr(requester) == "PollingRequester()"
    session.capability.poller.step()
    assert session.capability.poller.step() is None  # nothing under way: asleep

    receipt = requester.request_agent(AgentDelegationRequest(task="Sort the photos", request_id="rq_1"))
    host.set_task(task(receipt.task_id, status="running"))
    calls = len(host.calls)
    session.capability.poller.step()

    assert host.calls[calls:] == ["list_agent_tasks", "read_deliveries"]

    assert session.capability.reporter.active_tasks()
    assert session.llm_manager.hook_dispatcher is not None  # the tasks block needs one


def test_each_request_gets_one_fresh_tasks_block(session, host):
    host.set_task(task("at-1", status="running", text="Sort the photos"))
    session.capability.poller.step()
    stale = {"role": "system", "content": f"{TASKS_MARKER}\nold list"}
    dispatcher, context = session.request(messages=[stale, {"role": "user", "content": "hi"}])

    dispatcher.dispatch_before_chat(context)
    dispatcher.dispatch_before_chat(context)  # the tool loop asks again

    blocks = [m["content"] for m in context.messages if TASKS_MARKER in str(m.get("content"))]
    assert len(blocks) == 1 and "old list" not in blocks[0] and "Sort the photos" in blocks[0]
    assert session.messages == []  # request-only: nothing reaches the stored history


def test_each_request_lists_the_skills_once_and_only_while_they_can_be_read(session, host):
    offered = [{"type": "function", "function": {"name": "read_skill"}}]
    dispatcher, context = session.request(tools=offered)
    dispatcher.dispatch_before_chat(context)
    dispatcher.dispatch_before_chat(context)  # the tool loop asks again

    blocks = [m["content"] for m in context.messages if SKILLS_MARKER in str(m.get("content"))]
    assert len(blocks) == 1 and "handle_tasks" in blocks[0]

    context.tools = None  # the tool budget of this turn is used up
    dispatcher.dispatch_before_chat(context)
    assert not any(SKILLS_MARKER in str(m.get("content")) for m in context.messages)


def test_a_reported_result_runs_through_the_llm_worker_as_a_report_turn(session, host):
    host.set_task(task("at-1", status="succeeded"))
    host.deliver(result_delivery("ad_1", summary="Renamed 3 files."))
    session.capability.poller.step()
    (message,) = session.queued()
    assert (message.source, message.turn_key) == (AGENT_REPORT_SOURCE, "ad_1#1")

    _run_llm_worker(session.runtime, message)

    (call,) = session.runtime.llm_manager.chat.call_args_list
    assert "Renamed 3 files." in call.args[0]
    assert call.kwargs["user_source"] == AGENT_REPORT_SOURCE
    store = session.capability.reporter._store
    assert store.attempt("ad_1#1").state == ATTEMPT_HANDED


def test_a_revert_refuses_the_waiting_report_and_tells_the_host_once(session, host):
    host.set_task(task("at-1", status="succeeded"))
    host.deliver(result_delivery("ad_1"))
    session.capability.poller.step()
    (message,) = session.queued()

    session.edit_history("reroll")  # keeps the jobs
    assert host.invalidations == []
    session.edit_history("revert")
    _run_llm_worker(session.runtime, message)
    session.capability.poller.step()

    session.runtime.llm_manager.chat.assert_not_called()
    assert host.invalidations == [(session_id_for_history_path(session.history), "main", "revert")]
    assert session.capability.reporter._store.report("ad_1").status == REPORT_DROPPED


def test_after_clearing_the_history_reports_go_to_the_new_database(session, host):
    from core.chat_history.storage import remove_chat_history_storage

    host.set_task(task("at-1", status="running"))
    session.capability.poller.step()
    session.edit_history("clear", lambda: remove_chat_history_storage(session.history))
    host.set_task(task("at-1", status="succeeded"))
    host.deliver(result_delivery("ad_1"))
    session.capability.poller.step()

    assert session.queued() == []
    assert session.capability.reporter._store.report("ad_1").reason == "void"
    assert host.acked == ["ad_1"]


def test_the_session_starts_polling_when_ready_and_lets_go_on_shutdown(tmp_path, host):
    host.set_task(task("at-1", status="succeeded"))
    host.deliver(result_delivery("ad_1"))
    chat = Session(tmp_path, host)
    chat.capabilities.on_session_ready()
    deadline = time.monotonic() + 5
    while chat.runtime.user_input_queue.empty() and time.monotonic() < deadline:
        time.sleep(0.01)
    assert chat.runtime.user_input_queue.qsize() == 1

    chat.close()

    assert chat.capability.poller._thread is None
    assert chat.runtime.agent_reports is None
    assert isinstance(chat.runtime.agent_requester, NullAgentRequester)
    assert chat.tools.registered == {}
    chat.edit_history("revert")  # after shutdown: ignored
    assert host.invalidations == []


def test_the_reporter_keeps_its_hands_off_ordinary_turns(session):
    reporter = MagicMock(wraps=session.capability.reporter)
    session.capability._provider.reporter = reporter

    _run_llm_worker(session.runtime, *[_user("hello")])

    assert session.runtime.llm_manager.chat.call_count == 1
    assert reporter.admit.call_args.args[0].source == "user"


def _user(text: str):
    from sdk.messages import UserInputMessage

    return UserInputMessage(text=text)


def test_without_an_llm_ready_call_the_session_still_recovers_from_its_history(tmp_path, host):
    chat = Session(tmp_path, host)
    capability = AgentDelegationSessionCapability()  # wired straight from the session runtime
    capability.configure_session_runtime(SimpleNamespace(
        args=SimpleNamespace(history=chat.history), config=None,
        startup=SimpleNamespace(llm_manager=chat.llm_manager), transport=SimpleNamespace(agent_delegation=host),
        chat_turn_service=chat.runtime.chat_turn_service, app_runtime=chat.runtime,
    ))
    chat.messages.append({"role": "assistant", "content": "hi"})
    seen: list = []
    capability.reporter.recover = seen.append

    try:
        capability.on_session_ready()
        assert seen == [chat.messages]
    finally:
        capability.on_shutdown()
        chat.close()
