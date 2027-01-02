"""The setup page follows its latest options; only a launch decides what "continue" opens."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from application.chat.history import session_store
from application.chat.history.session_store import (
    load_template_session,
    load_template_setup_draft,
    save_template_session,
)
from application.chat.templates import (
    _load_template_session_payload,
    _load_template_setup_payload,
    _rename_template_session_character,
    _save_template_session_payload,
    _save_template_setup_draft_payload,
)
from core.chat_history.sqlite_session_store import borrow_session_store_for_dir


class _Generator:
    def __init__(self) -> None:
        self.calls: list[list[str]] = []

    def generate_chat_template(self, names, *_args, **_kwargs):
        self.calls.append(list(names))
        return f"system for {'+'.join(names)}", None


@pytest.fixture
def state(tmp_path):
    characters = {
        name.casefold(): SimpleNamespace(id=name, name=name, sprites=[])
        for name in ("Alice", "Bob", "Carol")
    }
    return SimpleNamespace(
        project_root=tmp_path,
        history_dir=str(tmp_path / "data" / "chat_history"),
        template_dir_path=str(tmp_path / "data" / "character_templates"),
        template_generator=_Generator(),
        config_manager=SimpleNamespace(
            config=SimpleNamespace(characters=list(characters.values())),
            get_character_by_name=lambda name: characters.get(str(name).casefold()),
        ),
    )


def _options(**changes):
    return {
        "selectedCharacters": ["Alice"],
        "background": "room",
        "system": "system for Alice",
        "scenario": "scene",
        "useChoice": False,
        "voiceLanguage": "zh",
        "memoryMode": "shared",
        "historyPath": "",
        **changes,
    }


def test_setup_page_starts_empty_without_any_record(state):
    assert _load_template_setup_payload(state) is None


def test_unlaunched_options_come_back_and_leave_the_last_launch_alone(state):
    launched = "data/chat_history/chat-1/active.json"
    _save_template_session_payload(state, _options(historyPath=launched))

    saved = _save_template_setup_draft_payload(
        state,
        _options(
            selectedCharacters=["Bob"],
            system="system for Bob",
            background="park",
            useChoice=True,
            useCot=True,
            memoryMode="inherit_readonly",
        ),
    )
    shown = _load_template_setup_payload(state)

    assert shown == saved
    assert shown["selectedCharacters"] == ["Bob"]
    assert shown["background"] == "park"
    assert (shown["useChoice"], shown["useCot"]) == (True, True)
    assert shown["memoryMode"] == "inherit_readonly"
    assert shown["historyPath"] == launched

    resumed = _load_template_session_payload(state)
    assert resumed["selectedCharacters"] == ["Alice"]
    assert resumed["background"] == "room"
    assert resumed["historyPath"] == launched


def test_launching_becomes_the_latest_setup(state):
    _save_template_setup_draft_payload(state, _options(background="park"))
    _save_template_session_payload(state, _options(background="beach", memoryMode="isolated"))

    shown = _load_template_setup_payload(state)
    assert (shown["background"], shown["memoryMode"]) == ("beach", "isolated")


def test_a_launch_records_both_places_in_a_single_write(state, monkeypatch):
    _save_template_setup_draft_payload(state, _options(background="park"))
    written = []
    write = session_store._write_ui_state

    def record(path, ui_state):
        written.append(ui_state)
        write(path, ui_state)

    monkeypatch.setattr(session_store, "_write_ui_state", record)
    _save_template_session_payload(state, _options(background="beach"))

    # A crash or an autosave between two writes would leave the two places apart.
    assert [
        (item.template_last_launch["background"], item.template_setup_draft["background"])
        for item in written
    ] == [("beach", "beach")]


def test_launching_a_plugin_mode_does_not_replace_the_ordinary_setup(state):
    _save_template_setup_draft_payload(state, _options(background="park"))
    _save_template_session_payload(state, _options(background="court", behaviorId="werewolf"))

    assert _load_template_setup_payload(state)["background"] == "park"
    assert _load_template_session_payload(state)["background"] == "court"


def test_a_chat_started_elsewhere_leaves_the_setup_page_as_it_was(state):
    _save_template_setup_draft_payload(state, _options(background="park", scenario="hours of work"))
    launched = "data/chat_history/chat-2/active.json"
    saved = _save_template_session_payload(
        state, _options(background="", historyPath=launched, keepSetupDraft=True)
    )

    shown = _load_template_setup_payload(state)
    assert (shown["background"], shown["scenario"]) == ("park", "hours of work")
    assert shown["historyPath"] == launched
    assert saved["background"] == _load_template_session_payload(state)["background"] == ""


def test_options_saved_before_the_prompt_caught_up_get_a_matching_prompt(state):
    saved = _save_template_setup_draft_payload(
        state, _options(selectedCharacters=["Bob"], system="system for Alice", systemStale=True)
    )

    assert saved["system"] == "system for Bob"
    assert "system_stale" not in load_template_setup_draft(state.template_dir_path)
    assert _load_template_setup_payload(state)["system"] == "system for Bob"
    assert state.template_generator.calls == [["Bob"]]


def test_a_hand_written_prompt_is_never_regenerated(state):
    saved = _save_template_setup_draft_payload(
        state, _options(system="my rules", systemStale=True, systemManuallyEdited=True)
    )

    assert saved["system"] == "my rules"
    assert state.template_generator.calls == []


def test_renaming_a_character_reaches_both_records(state):
    _save_template_session_payload(state, _options(selectedCharacters=["Alice"], playerCharacter="Alice"))
    _save_template_setup_draft_payload(state, _options(selectedCharacters=["Alice", "Bob"]))

    _rename_template_session_character(state, "Alice", "Carol")

    directory = state.template_dir_path
    assert load_template_session(directory)["selected_characters"] == ["Carol"]
    assert load_template_session(directory)["player_character"] == "Carol"
    assert load_template_setup_draft(directory)["selected_characters"] == ["Carol", "Bob"]


def test_old_records_show_the_memory_mode_the_last_chat_really_uses(state, tmp_path):
    session_dir = tmp_path / "data" / "chat_history" / "chat-1"
    session_dir.mkdir(parents=True)
    with borrow_session_store_for_dir(session_dir, create_if_dir_exists=True) as store:
        store.set_memory_mode("shared")
    history = (session_dir / "active.json").as_posix()
    save_template_session(
        state.template_dir_path, {"selected_characters": ["Alice"], "history_file": history}
    )

    assert "memoryMode" not in _load_template_session_payload(state)
    assert _load_template_setup_payload(state)["memoryMode"] == "shared"


@pytest.mark.parametrize("value", ["", "nonsense", None, ["shared"]])
def test_unknown_memory_modes_are_not_recorded(state, value):
    saved = _save_template_setup_draft_payload(state, _options(memoryMode=value))

    assert "memoryMode" not in saved
