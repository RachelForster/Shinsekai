"""The stage's task cards list only the tasks the current role chat delegated."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from application.agent.delegation.list_chat_tasks import (
    ChatTaskScope,
    current_chat_scope,
    list_chat_tasks,
)
from core.chat_history.storage import session_id_for_history_path
from sdk.agent import AgentDelegationRequest
from test.unit.application.agent.gate_support import (
    USER,
    Folders,
    make_service,
    start,
)

REFS = {"quick": "quick-model", "deep": "deep-model"}


@pytest.fixture
def service(tmp_path):
    owner = make_service(tmp_path, Folders(tmp_path))
    owner.start()
    yield owner
    owner.close()


def delegate(service, conversation, branch, text):
    return service.delegate_task(
        conversation,
        branch,
        AgentDelegationRequest(task=text, effort="light"),
        backend_id="mock",
        model_refs=REFS,
    ).task_id


def test_only_the_scope_roleplay_tasks_are_listed_newest_first(service):
    first = delegate(service, "chat-a", "main", "First job.")
    second = delegate(service, "chat-a", "main", "Second job.")
    delegate(service, "chat-a", "side", "Another branch.")
    delegate(service, "chat-b", "main", "Another chat.")
    start(service, "basic", {"native": []}, request_id="drawer")
    viewer = service.bind(USER, administrator=True)

    listed = list_chat_tasks(viewer, ChatTaskScope("chat-a", "main"))

    assert [task.task_id for task in listed] == [second, first]
    assert all(task.origin.kind == "roleplay" for task in listed)
    assert {task.origin.conversation_id for task in listed} == {"chat-a"}
    assert list_chat_tasks(viewer, None) == []
    assert list_chat_tasks(viewer, ChatTaskScope("chat-c", "main")) == []


def test_every_page_is_read_and_equal_times_keep_creation_order():
    def task(task_id, created_at, conversation="chat-a"):
        origin = SimpleNamespace(
            kind="roleplay", conversation_id=conversation, branch_id="main"
        )
        return SimpleNamespace(task_id=task_id, created_at=created_at, origin=origin)

    pages = {
        None: SimpleNamespace(tasks=[task("t1", 1), task("t2", 2)], next_cursor="t2"),
        "t2": SimpleNamespace(
            tasks=[task("t3", 2), task("tx", 3, "chat-b")], next_cursor=None
        ),
    }
    client = SimpleNamespace(list_tasks=lambda *, cursor, limit: pages[cursor])

    listed = list_chat_tasks(client, ChatTaskScope("chat-a", "main"))

    assert [item.task_id for item in listed] == ["t3", "t2", "t1"]
    assert [
        item.task_id
        for item in list_chat_tasks(client, ChatTaskScope("chat-a", "main"), limit=1)
    ] == ["t3"]


def test_listing_never_creates_a_binding(service):
    viewer = service.bind(USER, administrator=True)
    list_chat_tasks(viewer, ChatTaskScope("chat-new", "main"))
    assert service._binding("chat-new", "main") is None


def test_scope_follows_the_bridge_history_path_like_the_chat_process(tmp_path):
    history = tmp_path / "history" / "session-1"
    state = SimpleNamespace(
        project_root_dir=str(tmp_path), chat_session={"historyPath": history.as_posix()}
    )

    scope = current_chat_scope(state)

    assert scope == ChatTaskScope(session_id_for_history_path(history), "main")
    assert scope.to_wire() == {
        "conversationId": session_id_for_history_path(history),
        "branchId": "main",
    }


def test_the_running_chat_keeps_the_branch_it_was_launched_on(tmp_path):
    history = tmp_path / "history" / "session-1"
    conversation = session_id_for_history_path(history)
    state = SimpleNamespace(
        project_root_dir=str(tmp_path),
        chat_session={"historyPath": history.as_posix()},
        chat_task_scope=ChatTaskScope(conversation, "branch-2"),
    )
    assert current_chat_scope(state) == ChatTaskScope(conversation, "branch-2")

    state.chat_task_scope = ChatTaskScope("another-chat", "branch-2")  # left by an earlier launch
    assert current_chat_scope(state) == ChatTaskScope(conversation, "main")


@pytest.mark.parametrize("chat_session", [None, {}, {"historyPath": "  "}, "broken"])
def test_no_running_chat_has_no_scope(tmp_path, chat_session):
    state = SimpleNamespace(project_root_dir=str(tmp_path), chat_session=chat_session)
    assert current_chat_scope(state) is None


def test_a_rejected_history_path_has_no_scope(tmp_path):
    unrelated = tmp_path / "not-a-history"
    unrelated.mkdir()
    (unrelated / "notes.txt").write_text("x", encoding="utf-8")
    state = SimpleNamespace(
        project_root_dir=str(tmp_path), chat_session={"historyPath": unrelated.as_posix()}
    )
    assert current_chat_scope(state) is None
