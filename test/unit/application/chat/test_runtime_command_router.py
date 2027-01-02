"""Command extensions substitute small handlers without editing dispatch policy."""

from types import SimpleNamespace

import pytest

from application.chat.host.commands import ChatCommandRouter, voice_archive_command
from sdk.exception import AppError
from test.unit.application.chat.runtime_process_fakes import RecordingStream


@pytest.fixture
def state():
    return SimpleNamespace(
        chat_session={"sessionId": "session-1"}, chat_stream=RecordingStream()
    )


def test_registered_extension_uses_existing_transport_and_snapshot_contract(state):
    router = ChatCommandRouter(
        lambda _state, status, _message="", **kwargs: {
            "status": status,
            **(kwargs.get("extra") or {}),
        }
    )
    router.register(
        "extension",
        lambda context: context.forward("idle", snapshot_patch={"extensionResult": 42}),
    )
    assert router.handle(state, {"type": "extension", "cmdId": "stable"}) == {
        "status": "idle",
        "extensionResult": 42,
    }
    assert state.chat_stream.commands == [
        ("session-1", {"type": "extension", "cmdId": "stable"})
    ]


def test_local_handler_cannot_forward_an_unregistered_runtime_command(state):
    router = ChatCommandRouter(lambda *_args, **_kwargs: {})
    router.register("local", lambda context: context.forward("idle"), runtime=False)
    with pytest.raises(AppError) as exc_info:
        router.handle(state, {"type": "local"})
    assert exc_info.value.error_code == "chat_unknown_runtime_command"
    assert exc_info.value.error_params == {"command": "local"}
    assert not state.chat_stream.commands


@pytest.mark.parametrize("command,handler", [("", lambda _: {}), ("missing", None)])
def test_registration_requires_name_and_callable(command, handler):
    with pytest.raises(ValueError):
        ChatCommandRouter(lambda _: {}).register(command, handler)


def test_duplicate_registration_cannot_silently_replace_a_command(state):
    router = ChatCommandRouter(lambda _: {})
    router.register("first", lambda _: {"original": True})
    with pytest.raises(ValueError, match="already registered"):
        router.register("first", lambda _: {})
    assert router.handle(state, {"type": "first"}) == {"original": True}
    with pytest.raises(AppError) as exc_info:
        router.handle(state, {"type": "unknown"})
    assert exc_info.value.error_code == "chat_unknown_command"
    assert exc_info.value.error_params == {"command": "unknown"}


@pytest.mark.parametrize(
    "command,payload,invalid,expected_code",
    [
        ("set-voice-archive", True, "yes", "chat_voice_archive_setting_invalid"),
        ("save-history-voice", "a" * 32, 1, "chat_voice_record_invalid"),
    ],
)
def test_voice_archive_commands_validate_before_forwarding(
    state, command, payload, invalid, expected_code
):
    router = ChatCommandRouter(lambda _state, status, *_args, **_kwargs: {"status": status})
    router.register(command, voice_archive_command)

    assert router.handle(state, {"type": command, "payload": payload}) == {"status": "idle"}
    with pytest.raises(AppError) as exc_info:
        router.handle(state, {"type": command, "payload": invalid})
    assert exc_info.value.error_code == expected_code
