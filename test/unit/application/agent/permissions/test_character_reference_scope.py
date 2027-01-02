"""File references a character save stores respect the assistant's authorized folders.

Regression: ``characters.save`` stored any ``refer_audio_path`` (and model or
avatar paths) the assistant chose, with only the "change app data" card. Text
to speech later reads the reference audio and may send it to a remote voice
service, so the assistant could make the app read a file outside its folders.
References are now decided like the executor's reads: files in the character
library or the authorized folders are saved as before, others are asked about
first, and a reference that cannot be checked is refused.
"""

from __future__ import annotations

import pytest

from application.agent.permissions.check_host_tool_paths import AgentAppFolders
from application.agent.management import AgentProfile, AgentService
from frontend_bridge_core.transport.agent_http_tools import build_bridge_http_tools
from sdk.agent import AgentBackendConfig
from test.unit.application.agent.gate_support import Folders, terminal
from test.unit.application.agent.test_bridge_http_tools import bridge  # noqa: F401  (fixture)
from test.unit.application.agent.permissions.test_host_tool_path_scope import (
    READ_OUTSIDE,
    asked,
    link_folder,
    questions,
    real,
    reply,
    run,
    sent,
)

WRITE = "shinsekai.bridge.write"
HOST_WRITE = "agent.confirm.hostWrite"


@pytest.fixture
def folders(tmp_path):
    value = Folders(tmp_path)
    value.app = tmp_path / "app"
    value.speech = value.app / "data" / "speech"
    (value.speech / "Mika").mkdir(parents=True)
    (value.speech / "Mika" / "ref.wav").write_bytes(b"library")
    (value.authorized / "mine.wav").write_bytes(b"inside")
    (value.private / "secret.wav").write_bytes(b"secret")
    return value


def make_owner(tmp_path, folders, bridge, *, app=True) -> AgentService:
    server, _, _ = bridge
    tools = build_bridge_http_tools(*server.server_address, "private-bridge-token")
    library = tuple(str(folders.app / "data" / name) for name in ("sprite", "speech", "models"))
    return AgentService(
        tmp_path / "agent.sqlite",
        backend=AgentBackendConfig(
            backend_id="mock", backend_version="1", state_ref=str(folders.state)
        ),
        tools=tools,
        profiles=(AgentProfile(tool_names=tuple(t.definition.name for t in tools), tool_gate=True),),
        authorized_roots=lambda: list(folders.roots),
        app_folders=AgentAppFolders(str(folders.app), library) if app else None,
    )


@pytest.fixture
def owner(tmp_path, folders, bridge):
    service = make_owner(tmp_path, folders, bridge)
    service.start()
    yield service
    service.close()


def save(character, call_id="s1", **body) -> dict:
    arguments = {"operation": "characters.save", "body": {"character": character, **body}}
    return {"callId": call_id, "name": WRITE, "arguments": arguments}


def mika(**fields) -> dict:
    return {"name": "Mika", "color": "#d07d7d", "sprite_prefix": "mika", **fields}


def test_reference_audio_outside_the_folders_is_asked_and_a_refusal_saves_nothing(
    owner, folders, bridge
):
    folders.roots.clear()  # No authorized folder: as before, the user is asked.
    client, task_id = run(owner, save(mika(refer_audio_path=str(folders.private / "secret.wav"))))
    request = asked(client, task_id, READ_OUTSIDE)
    assert request["messageParams"]["path"] == real(folders.private / "secret.wav")
    assert request["messageParams"]["operation"] == "characters.save"
    reply(client, task_id, request, False)
    task = terminal(client, task_id)
    assert task.error.code == "TOOL_DENIED"
    assert [effect.state for effect in task.result.effects] == ["not_applied"]
    assert questions(client, task_id) == 1  # The save's own card is not reached.
    assert sent(bridge) == []


def test_an_approved_reference_outside_is_saved_as_given(owner, folders, bridge):
    character = mika(refer_audio_path=str(folders.private / "secret.wav"))
    client, task_id = run(owner, save(character, "s1"), save(character, "s2"))
    reply(client, task_id, asked(client, task_id, READ_OUTSIDE), True)
    for _ in range(2):
        reply(client, task_id, asked(client, task_id, HOST_WRITE), True)
    task = terminal(client, task_id)
    assert task.status == "succeeded", task.error
    assert questions(client, task_id) == 3  # The yes is remembered for the task.
    assert sent(bridge) == [("/api/characters", {"character": character})] * 2


@pytest.mark.parametrize("authorized", [True, False], ids=["folders", "no-folders"])
def test_a_library_reference_saves_with_only_the_save_card(owner, folders, bridge, authorized):
    if not authorized:
        folders.roots.clear()
    character = mika(
        refer_audio_path="data/speech/Mika/ref.wav",
        gpt_model_path=str(folders.app / "data" / "models" / "mika" / "gpt.ckpt"),
        avatars={"l2d": {"model_path": str(folders.app / "data" / "sprite" / "mika" / "m.json")}},
    )
    client, task_id = run(owner, save(character, originalName="Mika"))
    reply(client, task_id, asked(client, task_id, HOST_WRITE), True)
    task = terminal(client, task_id)
    assert task.status == "succeeded", task.error
    assert questions(client, task_id) == 1
    # Stored as given: relative references keep their spelling.
    assert sent(bridge) == [("/api/characters", {"character": character, "originalName": "Mika"})]


def test_a_reference_inside_the_folders_saves_with_only_the_save_card(owner, folders, bridge):
    client, task_id = run(owner, save(mika(refer_audio_path=str(folders.authorized / "mine.wav"))))
    reply(client, task_id, asked(client, task_id, HOST_WRITE), True)
    assert terminal(client, task_id).status == "succeeded"
    assert questions(client, task_id) == 1


STATE = "data/sprite/mika/avatars/l2d/state.json"  # In the library (not there yet).


@pytest.mark.parametrize(
    "body",
    [
        lambda f: {"character": mika(sovits_model_path="../private/secret.wav")},
        lambda f: {"character": mika(avatars={"vrm": {"model_path": str(f.private / "secret.wav")}})},
        lambda f: {
            "character": mika(
                avatars={"l2d": {"sprites": [{"path": STATE, "voice_path": str(f.private)}]}}
            )
        },
        # Without ``character`` the bridge saves the body itself.
        lambda f: {"name": "Mika", "refer_audio_path": str(f.private / "secret.wav")},
    ],
    ids=["relative-to-the-app", "avatar-model", "avatar-state-voice", "body-is-the-character"],
)
def test_every_stored_reference_is_checked(owner, folders, bridge, body):
    call = {
        "callId": "s1",
        "name": WRITE,
        "arguments": {"operation": "characters.save", "body": body(folders)},
    }
    client, task_id = run(owner, call)
    request = asked(client, task_id, READ_OUTSIDE)
    assert request["messageParams"]["path"].startswith(real(folders.private))
    assert "\n" not in request["messageParams"]["path"]  # Only the reference outside.
    reply(client, task_id, request, False)
    assert terminal(client, task_id).error.code == "TOOL_DENIED"
    assert sent(bridge) == []


def test_a_library_link_to_a_file_outside_is_asked(owner, folders, bridge):
    link_folder(folders.speech / "door", folders.private)
    client, task_id = run(owner, save(mika(refer_audio_path="data/speech/door/secret.wav")))
    request = asked(client, task_id, READ_OUTSIDE)
    assert request["messageParams"]["path"] == real(folders.private / "secret.wav")
    reply(client, task_id, request, False)
    assert terminal(client, task_id).error.code == "TOOL_DENIED"
    assert sent(bridge) == []


@pytest.mark.parametrize(
    "fields",
    [{"refer_audio_path": "bad\x01name.wav"}, {"refer_audio_path": 7}, {"avatars": ["x"]}],
    ids=["control-character", "not-text", "avatars-not-a-map"],
)
def test_a_reference_that_cannot_be_checked_is_refused_without_asking(owner, bridge, fields):
    client, task_id = run(owner, save(mika(**fields)))
    task = terminal(client, task_id)
    assert task.error.code == "TOOL_DENIED"
    assert questions(client, task_id) == 0
    assert sent(bridge) == []


def test_without_app_folders_a_relative_reference_is_refused(tmp_path, folders, bridge):
    with make_owner(tmp_path, folders, bridge, app=False) as owner:
        client, task_id = run(owner, save(mika(refer_audio_path="data/speech/Mika/ref.wav")))
        task = terminal(client, task_id)
        assert task.error.code == "TOOL_DENIED"
        assert questions(client, task_id) == 0
    assert sent(bridge) == []
