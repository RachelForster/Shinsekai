"""App operations that name local paths respect the assistant's authorized folders.

Regression: ``files.browse`` (``shinsekai.bridge.read``) listed any folder. It
was declared a plain read, so it ran without the folder check the executor's
own read tools apply. Paths named by app operations are now resolved and
decided like those reads: inside the folders the call goes on (a write still
asks for its effect), outside them the user is asked, and a path that cannot
be checked is refused. The bridge gets the exact real path that was checked.
"""

from __future__ import annotations

import os
import threading
from dataclasses import replace

import pytest

from application.agent.management import AgentProfile, AgentService
from application.agent.execution.task_profiles import DEEP_PROFILE, QUICK_PROFILE
from frontend_bridge_core.transport.agent_http_tools import build_bridge_http_tools
from sdk.agent import AgentBackendConfig, AgentHostToolCall, AgentInputAnswer
from test.unit.application.agent.gate_support import (
    Folders,
    pending_request,
    terminal,
    wait_for,
)
from test.unit.application.agent.test_bridge_http_tools import bridge  # noqa: F401  (fixture)
from test.unit.application.agent.test_management import ORIGIN, client_session, submit

READ, WRITE = "shinsekai.bridge.read", "shinsekai.bridge.write"
READ_OUTSIDE = "agent.confirm.readOutside"


def make_owner(tmp_path, folders, bridge) -> AgentService:
    server, _, _ = bridge
    tools = build_bridge_http_tools(*server.server_address, "private-bridge-token")
    names = tuple(tool.definition.name for tool in tools)
    return AgentService(
        tmp_path / "agent.sqlite",
        backend=AgentBackendConfig(
            backend_id="mock", backend_version="1", state_ref=str(folders.state)
        ),
        tools=tools,
        profiles=(
            AgentProfile(tool_names=names, tool_gate=True),
            replace(QUICK_PROFILE, tool_names=(READ,)),
            replace(DEEP_PROFILE, tool_names=names),
        ),
        authorized_roots=lambda: list(folders.roots),
    )


@pytest.fixture
def folders(tmp_path):
    value = Folders(tmp_path)
    (value.authorized / "a.png").write_bytes(b"inside")
    (value.private / "secret.png").write_bytes(b"secret")
    return value


@pytest.fixture
def owner(tmp_path, folders, bridge):
    service = make_owner(tmp_path, folders, bridge)
    service.start()
    yield service
    service.close()


def call(name, operation, body, call_id="c1") -> dict:
    return {"callId": call_id, "name": name, "arguments": {"operation": operation, "body": body}}


def browse(path, call_id="b1") -> dict:
    return call(READ, "files.browse", {"path": str(path)}, call_id)


def run(owner, *calls, profile="basic"):
    client, session = client_session(owner, profile=profile)
    return client, submit(client, session, plan={"tools": list(calls)}).task_id


def asked(client, task_id, key) -> dict:
    """The card the task waits on; fails fast when the call ran without one."""
    seen = wait_for(
        lambda: pending_request(client, task_id)
        or client.get_task(task_id).status.is_terminal
    )
    assert isinstance(seen, dict), "the operation ran without asking the user"
    assert seen["messageKey"] == key
    return seen


def reply(client, task_id, request, value) -> None:
    client.respond_input(
        task_id, AgentInputAnswer(input_request_id=request["inputRequestId"], value=value)
    )


def questions(client, task_id) -> int:
    events = client.read_events(task_id, limit=1000).events
    return sum(event.type == "input.requested" for event in events)


def sent(bridge) -> list[tuple[str, object]]:
    """The requests that reached the bridge, as (path, body)."""
    return [(path, body) for _, path, _, body in bridge[1]]


def real(path) -> str:
    return os.path.realpath(path)


def link_folder(link, target) -> None:
    if os.name == "nt":
        import _winapi

        _winapi.CreateJunction(str(target), str(link))
    else:
        link.symlink_to(target, target_is_directory=True)


# ----- files.browse ----------------------------------------------------------


def test_empty_folders_ask_before_listing_and_a_refusal_sends_nothing(owner, folders, bridge):
    folders.roots.clear()
    client, task_id = run(owner, browse(folders.authorized))
    request = asked(client, task_id, READ_OUTSIDE)
    assert request["messageParams"]["path"] == real(folders.authorized)
    reply(client, task_id, request, False)
    task = terminal(client, task_id)
    assert task.error.code == "TOOL_DENIED"
    assert [effect.state for effect in task.result.effects] == ["not_applied"]
    assert sent(bridge) == []


@pytest.mark.parametrize("profile", ["basic", "quick"])
def test_listing_inside_the_folders_runs_on_the_checked_path(owner, folders, bridge, profile):
    client, task_id = run(owner, browse(folders.authorized / "sub" / ".."), profile=profile)
    task = terminal(client, task_id)
    assert task.status == "succeeded", task.error
    assert questions(client, task_id) == 0
    assert sent(bridge) == [("/api/files/browse", {"path": real(folders.authorized)})]


def test_removing_the_folder_makes_the_next_listing_ask(owner, folders, bridge):
    client, session = client_session(owner)
    task_id = submit(client, session, plan={"delayMs": 30000}).task_id
    wait_for(lambda: client.get_task(task_id).status == "running")

    def listing(call_id):
        return owner._invoke_tool(
            task_id, AgentHostToolCall.model_validate(browse(folders.authorized, call_id))
        )

    first = listing("b1")
    assert first.ok, first.error
    folders.roots.clear()  # The user removes the folder while the task runs.
    results = []
    worker = threading.Thread(target=lambda: results.append(listing("b2")), daemon=True)
    worker.start()
    seen = wait_for(lambda: pending_request(client, task_id) or not worker.is_alive())
    assert isinstance(seen, dict), "the listing ran without asking the user"
    assert seen["messageKey"] == READ_OUTSIDE
    reply(client, task_id, seen, False)
    worker.join(10)
    assert results[0].error.code == "TOOL_DENIED"
    assert len(sent(bridge)) == 1  # Only the listing made before the removal.
    client.cancel_task(task_id)
    terminal(client, task_id)


def test_a_link_to_a_folder_outside_is_asked(owner, folders, bridge):
    door = folders.authorized / "door"
    link_folder(door, folders.private)
    client, task_id = run(owner, browse(door))
    request = asked(client, task_id, READ_OUTSIDE)
    assert request["messageParams"]["path"] == real(folders.private)
    reply(client, task_id, request, False)
    assert terminal(client, task_id).error.code == "TOOL_DENIED"
    assert sent(bridge) == []


def test_an_approved_folder_outside_is_listed_and_remembered(owner, folders, bridge):
    client, task_id = run(owner, browse(folders.private, "b1"), browse(folders.private, "b2"))
    reply(client, task_id, asked(client, task_id, READ_OUTSIDE), True)
    task = terminal(client, task_id)
    assert task.status == "succeeded", task.error
    assert questions(client, task_id) == 1  # The task remembers the yes.
    assert sent(bridge) == [("/api/files/browse", {"path": real(folders.private)})] * 2


def test_a_card_answered_after_a_removal_is_asked_again(owner, folders, bridge, tmp_path):
    other = tmp_path / "other"
    other.mkdir()
    folders.roots.append(str(other))
    client, task_id = run(owner, browse(folders.private))
    first = asked(client, task_id, READ_OUTSIDE)
    folders.roots.remove(str(other))  # Removed while the card waits.
    reply(client, task_id, first, True)
    second = wait_for(
        lambda: (request := pending_request(client, task_id))
        and request["inputRequestId"] != first["inputRequestId"]
        and request
    )
    assert second["messageKey"] == READ_OUTSIDE  # The yes was void.
    reply(client, task_id, second, False)
    assert terminal(client, task_id).error.code == "TOOL_DENIED"
    assert sent(bridge) == []


@pytest.mark.parametrize("name", ["missing", "bad\x01name"])
def test_a_path_that_cannot_be_checked_is_refused_without_asking(owner, folders, bridge, name):
    client, task_id = run(owner, browse(folders.authorized / name))
    task = terminal(client, task_id)
    assert task.error.code == "TOOL_DENIED"
    assert questions(client, task_id) == 0
    assert sent(bridge) == []


def test_a_listing_without_a_path_shows_the_task_workspace(owner, folders, bridge):
    client, session = client_session(owner)
    workspace = folders.state / session.session_id / "workspace"
    workspace.mkdir(parents=True)
    plan = {"tools": [call(READ, "files.browse", {})]}
    task = terminal(client, submit(client, session, plan=plan).task_id)
    assert task.status == "succeeded", task.error
    assert sent(bridge) == [("/api/files/browse", {"path": real(workspace)})]


def test_an_old_drawer_session_still_asks_before_listing_outside(tmp_path, folders, bridge):
    owner = make_owner(tmp_path, folders, bridge)
    client, session = client_session(owner)
    stored = owner._store.get("session", session.session_id)
    profile = {key: value for key, value in stored["profile"].items() if key != "permissionSchema"}
    with owner._store.transaction():
        owner._store.put(
            "session", session.session_id, {**stored, "profile": {**profile, "toolGate": False}}
        )
    owner.close()
    with make_owner(tmp_path, folders, bridge) as owner:  # Loading upgrades the snapshot.
        client = owner.bind(ORIGIN)
        plan = {"tools": [browse(folders.authorized, "b1"), browse(folders.private, "b2")]}
        task_id = submit(client, session, plan=plan).task_id
        reply(client, task_id, asked(client, task_id, READ_OUTSIDE), False)
        assert terminal(client, task_id).error.code == "TOOL_DENIED"
        assert owner._session_record(session.session_id)["profile"]["sideEffects"] == "blocked"
    assert sent(bridge) == [("/api/files/browse", {"path": real(folders.authorized)})]


# ----- app operations that read local files --------------------------------


def test_files_outside_are_asked_before_the_operation_itself(owner, folders, bridge):
    inside, outside = folders.authorized / "a.png", folders.private / "secret.png"
    body = {"name": "Mika", "paths": [str(inside), str(outside)]}
    client, task_id = run(owner, call(WRITE, "characters.sprites.import", body))
    request = asked(client, task_id, READ_OUTSIDE)
    assert request["messageParams"]["path"] == real(outside)  # Only the file outside.
    reply(client, task_id, request, True)
    reply(client, task_id, asked(client, task_id, "agent.confirm.hostWrite"), True)
    task = terminal(client, task_id)
    assert task.status == "succeeded", task.error
    assert sent(bridge) == [
        ("/api/characters/sprites/upload", {"name": "Mika", "paths": [real(inside), real(outside)]})
    ]


def test_refusing_a_file_outside_stops_the_operation(owner, folders, bridge):
    body = {"name": "Mika", "prompt": "smile", "referenceImage": str(folders.private / "secret.png")}
    client, task_id = run(owner, call(WRITE, "characters.sprites.render", body))
    reply(client, task_id, asked(client, task_id, READ_OUTSIDE), False)
    task = terminal(client, task_id)
    assert task.error.code == "TOOL_DENIED"
    assert [effect.state for effect in task.result.effects] == ["not_applied"]
    assert questions(client, task_id) == 1  # The operation's own card is not reached.
    assert sent(bridge) == []


def test_files_inside_only_need_the_operation_card(owner, folders, bridge):
    reference = folders.authorized / "sub" / ".." / "a.png"
    body = {"name": "Mika", "prompt": "smile", "referenceImage": str(reference)}
    client, task_id = run(owner, call(WRITE, "characters.sprites.render", body))
    reply(client, task_id, asked(client, task_id, "agent.confirm.hostCost"), True)
    task = terminal(client, task_id)
    assert task.status == "succeeded", task.error
    assert questions(client, task_id) == 1
    pinned = {**body, "referenceImage": real(folders.authorized / "a.png")}
    assert sent(bridge) == [("/api/characters/sprites/render", pinned)]


def test_voice_sources_check_local_files_but_not_links_or_searches(owner, folders, bridge):
    sources = ["https://example.com/voice.ogg", "bilisearch1:Mika voice", str(folders.private)]
    client, task_id = run(
        owner, call(WRITE, "characters.voice.prepare", {"name": "Mika", "sources": sources})
    )
    request = asked(client, task_id, READ_OUTSIDE)
    assert request["messageParams"]["path"] == real(folders.private)
    reply(client, task_id, request, True)
    reply(client, task_id, asked(client, task_id, "agent.confirm.hostCost"), True)
    assert terminal(client, task_id).status == "succeeded"
    pinned = [*sources[:2], real(folders.private)]
    assert sent(bridge) == [("/api/characters/voice/prepare", {"name": "Mika", "sources": pinned})]


def test_a_voice_folder_with_a_link_outside_is_asked(owner, folders, bridge):
    voices = folders.authorized / "voices"
    voices.mkdir()
    link_folder(voices / "door", folders.private)
    body = {"name": "Mika", "sources": [str(voices)]}
    client, task_id = run(owner, call(WRITE, "characters.voice.prepare", body))
    request = asked(client, task_id, READ_OUTSIDE)
    assert request["messageParams"]["path"] == real(voices)
    reply(client, task_id, request, False)
    assert terminal(client, task_id).error.code == "TOOL_DENIED"
    assert sent(bridge) == []
