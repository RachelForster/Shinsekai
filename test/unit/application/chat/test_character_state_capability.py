"""The character state capability: injection into the main reply, wiring and the session's cast."""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from application.chat.capabilities import build_default_session_capabilities
from application.chat.capabilities.character_state import CharacterStateSessionCapability, SessionCast
from sdk.hooks import BeforeChatContext
from sdk.messages import LLMDialogMessage
from test.unit.application.chat.character_state_stage import STATE_MARKER, Stage, block_moods
from test.unit.application.test_turn_schedule_workers import _isolate_app_runtime  # noqa: F401 - autouse

pytestmark = pytest.mark.unit


@pytest.fixture
def stage(tmp_path):
    session = Stage(tmp_path)
    try:
        yield session
    finally:
        session.close()


def _sad(stage: Stage) -> None:
    turn = stage.begin()
    stage.direct(turn, "d1", "sad")
    stage.present(turn, "d1", "a.wav")
    stage.complete(turn)


def test_the_capability_is_part_of_every_chat_session() -> None:
    capabilities = build_default_session_capabilities()
    assert any(isinstance(c, CharacterStateSessionCapability) for c in capabilities.capabilities())


def test_the_main_reply_gets_one_state_block_and_the_director_the_same_line(stage: Stage) -> None:
    _sad(stage)
    turn = stage.begin()
    messages = [{"role": "system", "content": f"{STATE_MARKER} stale block"}, {"role": "user", "content": "hi"}]

    stage.provider.before_chat(BeforeChatContext(messages=messages, tools=None, generation_kwargs={}, stream=False))
    stage.provider.before_chat(BeforeChatContext(messages=messages, tools=None, generation_kwargs={}, stream=False))

    blocks = [m["content"] for m in messages if m["role"] == "system"]
    assert len(blocks) == 1 and blocks[0] == turn.block
    assert block_moods(blocks[0]) == {"Alice": ("sad", 0.35)}
    line = stage.runtime.character_state.director_state("Alice")
    assert line and line in blocks[0].splitlines()


def test_no_block_while_every_character_is_calm(stage: Stage) -> None:
    assert stage.begin().block == ""


def test_a_session_without_history_keeps_no_state() -> None:
    capability = CharacterStateSessionCapability()
    capability.on_llm_ready(SimpleNamespace(args=SimpleNamespace(history=""), config=None, character_names=()))

    assert capability.keeper is None and capability.turn_context_providers() == ()


def test_after_shutdown_a_settlement_changes_nothing(stage: Stage) -> None:
    turn = stage.begin()
    stage.direct(turn, "d1", "sad")
    stage.present(turn, "d1", "a.wav")
    stage.capability.on_shutdown()

    stage.complete(turn)

    assert stage.stored() == {}


def test_the_cast_names_characters_by_id_and_hides_those_not_in_it() -> None:
    characters = [SimpleNamespace(id="a", name="Alice"), SimpleNamespace(id="b", name="Bob")]
    config = SimpleNamespace(
        config=SimpleNamespace(characters=characters),
        get_character_by_name=lambda name: next((c for c in characters if c.name == name), None),
    )

    cast = SessionCast(config, ["Alice"])
    assert (cast.name_of("a"), cast.name_of("b"), cast.name_of("gone")) == ("Alice", None, None)
    assert SessionCast(config).name_of("b") == "Bob"  # no cast given: every configured character
    assert SessionCast(None, ["Alice"]).name_of("a") == ""  # no catalog: keep the stored name


def test_the_director_reads_the_last_line_the_playback_ledger_heard(stage: Stage) -> None:
    turn = stage.begin()
    keeper = stage.runtime.character_state
    line = LLMDialogMessage(name="Alice", text="One.", motion="nod", dialog_id="d1", turn_id=turn.handle.id)
    keeper.note_performance(line, "Alice")
    assert keeper.previous_performance("Alice") == ""

    stage.present(turn, "d1", "a.wav")
    assert json.loads(keeper.previous_performance("Alice"))["motion"] == "nod"
    stage.complete(turn)
    assert json.loads(keeper.previous_performance("Alice"))["motion"] == "nod"

    stage.restart()
    assert stage.runtime.character_state.previous_performance("Alice") == ""  # kept in memory only
