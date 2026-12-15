"""The line director: per-line skips, what it reads around a line and which expressions it offers."""

from __future__ import annotations

import threading
from types import SimpleNamespace
from typing import Any

import pytest

from ai.llm.text_processor import TextProcessor
from application.chat.dialog_media import ResolvedSpriteAsset
from application.chat.dialog_media.direct_line import (
    LineDirector,
    note_performance,
    read_previous_performance,
    showable_sprite,
    sprite_choices_of,
)
from application.chat.dialog_media.lookup import AssetCandidate
from application.chat.dialog_media.stage_cues import StageCuesPass
from config.models import ApiConfig
from sdk.messages import LLMDialogMessage

pytestmark = pytest.mark.unit

CHOICES = (("1", "smile"), ("2", "teary eyes"))


class _FakeLlm:
    def __init__(self, answer: Any = '{"motion": "nod", "sprite": "2"}') -> None:
        self.answer = answer
        self.requests: list[list[dict[str, str]]] = []
        self.finished = threading.Event()

    def chat(self, messages: list[dict[str, str]], stream: bool = False, **_kwargs: Any) -> Any:
        self.requests.append(messages)
        try:
            return self.answer() if callable(self.answer) else self.answer
        finally:
            self.finished.set()

    def cancel(self) -> None:
        pass


def _runtime(adapter: Any = None, *, enabled: bool = True, history: Any = ()) -> SimpleNamespace:
    config = SimpleNamespace(
        config=SimpleNamespace(
            api_config=ApiConfig(stage_director_enabled=enabled), system_config=SimpleNamespace(ui_language="en")
        )
    )
    return SimpleNamespace(
        tts_manager=SimpleNamespace(tts_adapter=SimpleNamespace() if adapter is None else adapter),
        text_processor=TextProcessor(),
        config=config,
        ui_update_manager=SimpleNamespace(chat_history=list(history)),
    )


def _director(llm: _FakeLlm, *, timeout: float = 2.0, **seams: Any) -> LineDirector:
    return LineDirector(StageCuesPass(adapter_factory=lambda _config: llm, timeout=timeout), **seams)


def _line(text: str = "(sighs) Late again.", **fields: Any) -> LLMDialogMessage:
    return LLMDialogMessage(name="Ruri", text=text, asset_id=fields.pop("asset_id", "1"), **fields)


def _skips(caplog) -> list[str]:
    return [record.reason for record in caplog.records if getattr(record, "event", "") == "stage_cues.skipped"]


@pytest.mark.parametrize(
    ("message", "runtime_kwargs", "flags", "reason"),
    [
        (_line().as_scripted(), {}, {}, "novel_script"),
        (_line(), {}, {"voiced": False}, "text_only"),
        (_line(), {"no_tts": True}, {}, "text_only"),
        (_line(), {}, {"player_line": True}, "player_line"),
        (_line(), {}, {"fixed_recording": True}, "preset_voice"),
    ],
)
def test_each_line_level_skip_is_logged_with_its_reason(caplog, message, runtime_kwargs, flags, reason) -> None:
    caplog.set_level("INFO")
    llm = _FakeLlm()
    runtime = _runtime()
    if runtime_kwargs.get("no_tts"):
        runtime.tts_manager = None

    result = _director(llm).direct(runtime, message, character_name="Ruri", sprite_choices=CHOICES, **flags)

    assert result is message and llm.requests == []
    assert _skips(caplog) == [reason]


@pytest.mark.parametrize(
    ("text", "history"),
    [
        ("Hi!", ()),  # the session's first line
        ("Mm.", ('<b style="color:#fff">你</b>：are you there?',)),  # one short answer
        ("By the way, it's raining.", ()),  # a turn the character starts with no user message
    ],
)
def test_first_short_and_proactive_lines_all_go_to_the_director(caplog, text, history) -> None:
    caplog.set_level("INFO")
    llm = _FakeLlm('{"motion": "nod"}')

    result = _director(llm).direct(_runtime(history=history), _line(text), character_name="Ruri")

    assert len(llm.requests) == 1 and _skips(caplog) == []
    assert result.motion == "nod"


def test_recent_dialogue_state_and_previous_performance_reach_the_director_only_when_sent() -> None:
    calls: list[str] = []

    def recent(_runtime: Any):
        calls.append("recent")
        return (("user", "Off you go, then."), ("Ruri", "Fine."))

    def state(_runtime: Any, character: str) -> str:
        calls.append(f"state:{character}")
        return "sulking"

    llm = _FakeLlm('{"motion": ""}')
    director = _director(llm, recent_dialogue=recent, character_state=state)
    director.direct(_runtime(), _line(), character_name="Ruri", player_line=True)
    assert calls == []

    director.direct(_runtime(), _line(), character_name="Ruri (shown)", character_id="Ruri")
    assert calls == ["recent", "state:Ruri"]
    user = llm.requests[-1][1]["content"]
    assert "Off you go, then." in user and "sulking" in user and "Ruri (shown)" in user


def test_a_line_with_a_vibe_keeps_the_semantic_lookup_and_is_offered_no_expressions() -> None:
    llm = _FakeLlm('{"motion": "nod", "sprite": "2"}')

    result = _director(llm).direct(_runtime(), _line(vibe="gentle smile"), character_name="Ruri", sprite_choices=CHOICES)

    assert result.asset_id == "1" and result.motion == "nod"
    assert "teary eyes" not in llm.requests[-1][1]["content"]


def test_only_described_sprites_without_a_fixed_recording_are_offered() -> None:
    candidates = (
        AssetCandidate(asset_id="1", index=0, value={"path": "a.png"}, path="a.png", tags="  smile,\n soft  "),
        AssetCandidate(asset_id="2", index=1, value={"path": "b.png"}, path="b.png", tags=""),
        AssetCandidate(
            asset_id="3",
            index=2,
            value={"path": "c.png", "voice_type": "preset", "voice_path": "hello.wav"},
            path="c.png",
            tags="greeting",
        ),
        AssetCandidate(asset_id="4", index=3, value={"path": "d.png"}, path="d.png", tags="x" * 90),
    )

    choices = sprite_choices_of(candidates)

    assert choices == (("1", "smile, soft"), ("4", "x" * 60))


def test_the_directed_sprite_is_shown_only_when_it_can_be() -> None:
    written = _line(asset_id="1")
    current = ResolvedSpriteAsset(asset_id="1", index=0, value={}, path="a.png")
    picked = ResolvedSpriteAsset(asset_id="2", index=1, value={}, path="b.png")
    preset = ResolvedSpriteAsset(asset_id="3", index=2, value={}, path="c.png", voice_type="preset", voice_path="hi.wav")

    same = written.model_copy(update={"motion": "nod"})
    assert showable_sprite(same, written, current, lambda _id: picked) == (same, current)
    moved = written.model_copy(update={"asset_id": "2"})
    assert showable_sprite(moved, written, current, lambda _id: picked) == (moved, picked)
    for unusable in (ResolvedSpriteAsset(asset_id=None), preset):
        line, sprite = showable_sprite(
            written.model_copy(update={"asset_id": "3"}), written, current, lambda _id, s=unusable: s
        )
        assert line.asset_id == "1" and sprite is current


def test_a_timed_out_line_keeps_its_base_voice_and_a_late_answer_changes_nothing() -> None:
    release = threading.Event()

    def late() -> str:
        release.wait(5)
        return '{"voice_instruct": "sobbing", "motion": "sink", "sprite": "2"}'

    llm = _FakeLlm(late)
    message = _line()

    result = _director(llm, timeout=0.05).direct(
        _runtime(SimpleNamespace(supports_voice_instruction=True)), message, character_name="Ruri", sprite_choices=CHOICES
    )
    release.set()
    assert llm.finished.wait(5)

    assert result is message
    assert (message.voice_instruct, message.motion, message.asset_id, message.voice_text) == ("", "", "1", "")


class _Keeper:
    """What the director reads of a session's character state, recorded per call."""

    def __init__(self) -> None:
        self.moods: list[tuple[str, Any, Any]] = []
        self.performed: list[tuple[str, LLMDialogMessage]] = []
        self.asked: list[str] = []

    def director_state(self, character_id: str) -> str:
        self.asked.append(f"state:{character_id}")
        return '{"character":"Ruri","mood":"sulky","intensity":0.6}'

    def previous_performance(self, character_id: str) -> str:
        self.asked.append(f"previous:{character_id}")
        return '{"line":"Hmph.","motion":"turn_away"}'

    def mood_question(self, character_id: str):
        self.asked.append(f"mood:{character_id}")
        return ("calm", "sulky", "sad"), lambda line, mood, intensity: self.moods.append((line.dialog_id, mood, intensity))

    def note_performance(self, line: LLMDialogMessage, character_id: str) -> None:
        self.performed.append((character_id, line))


def _asks_mood(request: list[dict[str, str]]) -> bool:
    """Whether the answer's shape has the mood keys (``"mood":"","intensity":0``)."""
    return '"mood":"","intensity":0' in request[0]["content"]


def test_the_director_reads_the_turns_state_and_last_heard_performance_and_answers_the_mood() -> None:
    llm = _FakeLlm('{"motion": "nod", "mood": "sad", "intensity": 0.7}')
    runtime = _runtime()
    runtime.character_state = keeper = _Keeper()

    result = _director(llm).direct(
        runtime, _line(dialog_id="d1", turn_id=1), character_name="Ruri (shown)", character_id="ruri-id"
    )

    assert keeper.asked == ["mood:ruri-id", "state:ruri-id", "previous:ruri-id"]
    system, user = llm.requests[-1][0]["content"], llm.requests[-1][1]["content"]
    assert _asks_mood(llm.requests[-1]) and "calm, sulky, sad" in system
    assert '{"character":"Ruri","mood":"sulky","intensity":0.6}' in user
    assert '{"line":"Hmph.","motion":"turn_away"}' in user
    assert keeper.moods == [("d1", "sad", 0.7)]
    assert keeper.performed == [("ruri-id", result)] and result.motion == "nod"


def test_a_novel_theater_line_is_not_asked_about_the_mood_nor_recorded() -> None:
    llm = _FakeLlm('{"segments": [{"tone": "", "text": "Late again."}], "mood": "sad"}')
    runtime = _runtime(SimpleNamespace(supports_tone_segments=True, format_tone_segments=lambda segments: "x"))
    runtime.character_state = keeper = _Keeper()

    _director(llm).direct(runtime, _line(dialog_id="d1", turn_id=1).as_scripted(), character_name="Ruri")

    assert llm.requests and not _asks_mood(llm.requests[-1])
    assert keeper.moods == [] and keeper.performed == []


def test_without_character_state_the_director_reads_and_asks_nothing_more() -> None:
    llm = _FakeLlm('{"motion": "nod", "mood": "sad"}')

    _director(llm).direct(_runtime(), _line(), character_name="Ruri")

    assert not _asks_mood(llm.requests[-1])


def test_the_previous_heard_line_reaches_the_next_lines_director() -> None:
    from application.chat.capabilities.character_mood import CharacterStateKeeper

    keeper = CharacterStateKeeper(store=lambda: None, name_of=lambda _character_id: "Ruri")
    keeper.admit(1, "h1")
    heard: set[str] = set()
    keeper.performances.bind(lambda _turn_id: heard)
    runtime = _runtime()
    runtime.character_state = keeper
    llm = _FakeLlm('{"motion": "nod", "mood": "shy", "intensity": 0.4}')
    director = _director(llm)

    director.direct(runtime, _line(dialog_id="d1", turn_id=1), character_name="Ruri", character_id="ruri-id")
    assert "nod" not in llm.requests[-1][1]["content"]
    heard.add("d1")  # the first line has been heard by the time the second is directed
    llm.answer = '{"motion": "tilt"}'
    director.direct(runtime, _line("Fine.", dialog_id="d2", turn_id=1), character_name="Ruri", character_id="ruri-id")

    first = '{"line":"(sighs) Late again.","motion":"nod","sprite":"1"}'
    assert first in llm.requests[-1][1]["content"]
    assert keeper.previous_performance("ruri-id") == first  # the second line is directed, not heard yet
    heard.add("d2")
    assert keeper.previous_performance("ruri-id") == '{"line":"Fine.","motion":"tilt","sprite":"1"}'


def test_the_seams_read_and_hand_over_nothing_without_a_session_keeper() -> None:
    runtime = SimpleNamespace()

    assert read_previous_performance(runtime, "ruri-id") == ""
    note_performance(runtime, "ruri-id", _line())  # nowhere to note it: nothing happens
