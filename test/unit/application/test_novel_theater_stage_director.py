"""Novel Theater lines skip the per-line stage director; their adaptation writes the voice cues."""

from __future__ import annotations

from queue import Queue
from types import SimpleNamespace
import threading
from typing import Any
from unittest.mock import MagicMock

import pytest

from ai.llm.text_processor import TextProcessor
from ai.tts.adapters.doubao_tts import DoubaoTtsAdapter
from application.chat.dialog_media import ResolvedSpriteAsset
from application.chat.dialog_media.direct_line import LineDirector
from application.chat.dialog_media.stage_cues import StageCuesPass, plan_stage_cues
from application.chat.presentation.handlers.dialog_media import CharacterMediaHandler
from application.novel_theater.bootstrap import voice_style_provider
from application.novel_theater.turn_delivery import deliver_dialogs_to_stage
from application.novel_theater.turn_runner import NovelTheaterTurnRunner
from application.session_behavior.prefetch import SpeculativePrefetchCoordinator
from config.models import ApiConfig
from core.document import ChapterEntry, DocumentChunk
from core.messaging.chat_turn_service import ChatTurnService
from sdk.messages import LLMDialogMessage

pytestmark = pytest.mark.unit

BEAT = '<say char="Lin" sprite="01">Fog again.</say>'


class _CapturingAdapter:
    def __init__(self) -> None:
        self.calls: list[list[dict[str, Any]]] = []

    def chat(self, messages: list[dict[str, Any]], stream: bool = False, **_kwargs: Any) -> str:
        self.calls.append([dict(message) for message in messages])
        return BEAT


def test_delivered_novel_lines_are_marked_scripted_and_the_mark_is_never_saved() -> None:
    queue: Queue[LLMDialogMessage] = Queue()

    deliver_dialogs_to_stage(
        [{"character_name": "Lin", "speech": "Fog again.", "sprite": "1"}],
        dialog_queue=queue,
        presentation_queue=None,
        ui_updates=None,
        chat_turn_service=ChatTurnService(),
        history_turn_id="beat-1",
    )

    line = queue.get_nowait()
    assert line.scripted is True
    assert "scripted" not in line.model_dump() and "scripted" not in repr(line)
    # Copies keep the mark; nothing a reply or a saved item contains can set it.
    assert line.model_copy(update={"motion": "nod"}).scripted is True
    for forged in ({"scripted": True}, {"_scripted": True}):
        assert LLMDialogMessage(name="Lin", text="Hi", **forged).scripted is False
        assert LLMDialogMessage.model_validate({"name": "Lin", "text": "Hi", **forged}).scripted is False


def test_a_novel_line_never_calls_the_director_and_is_voiced_as_written(mock_app_runtime, caplog) -> None:
    caplog.set_level("INFO")
    built: list[Any] = []
    mock_app_runtime.tts_manager = SimpleNamespace(tts_adapter=DoubaoTtsAdapter(api_key="k"))
    mock_app_runtime.text_processor = TextProcessor()
    resolver = MagicMock()
    resolver.candidates.return_value = ()
    resolver.resolve.return_value = ResolvedSpriteAsset(asset_id="1")
    generation = MagicMock()
    generation.generate.return_value = ["only.wav"]
    line = LLMDialogMessage(name="TestChar", text="[sighs] Fog again.", asset_id="1").as_scripted()

    CharacterMediaHandler(
        MagicMock(), generation, resolver, stage_cues=StageCuesPass(adapter_factory=lambda c: built.append(c))
    ).handle(line)

    assert built == []
    spoken = generation.generate.call_args.args[0].message
    assert spoken.text == "[sighs] Fog again." and spoken.voice_text == "" and spoken.motion == ""
    skipped = [r.reason for r in caplog.records if getattr(r, "event", "") == "stage_cues.skipped"]
    assert skipped == ["novel_script"]


def _runner(adapter: _CapturingAdapter, voice_style: Any) -> tuple[NovelTheaterTurnRunner, SpeculativePrefetchCoordinator]:
    chunk = DocumentChunk(chunk_id="c1", index=0, chapter_index=0, text="Body", lookahead="", char_start=0, char_end=4)
    prefetch = SpeculativePrefetchCoordinator(create_prefetch_adapter=lambda: adapter, locale_provider=lambda: "en")
    runner = NovelTheaterTurnRunner(
        chunks=[chunk],
        chapters=[ChapterEntry(index=0, title="Ch 1", char_start=0, char_end=4)],
        toc_entries=[],
        prefetch=prefetch,
        create_adapter=lambda: adapter,
        llm_manager=SimpleNamespace(
            output_format="xml_v1", generation_config={}, get_messages=lambda: [{"role": "system", "content": "sys"}]
        ),
        dialog_queue=None,
        locale_provider=lambda: "en",
        voice_style_provider=voice_style,
    )
    return runner, prefetch


@pytest.mark.parametrize(("style", "cue"), [("inline_tags", "[sighs]"), ("voice_instruction", 'voice_instruct="..."')])
def test_with_a_two_step_engine_the_beat_prompt_carries_the_voice_style_section(style: str, cue: str) -> None:
    config = SimpleNamespace(
        config=SimpleNamespace(api_config=ApiConfig(), system_config=SimpleNamespace(ui_language="en"))
    )
    runtime = SimpleNamespace(tts_manager=SimpleNamespace(tts_adapter=DoubaoTtsAdapter(api_key="k", emotion_cue_style=style)))
    adapter = _CapturingAdapter()
    runner, prefetch = _runner(adapter, voice_style_provider(config, None, runtime))
    try:
        result, committed, _turn = runner._generate_beat(
            branch_id="main",
            prefetch_ver=0,
            chunk_index=0,
            state_snapshot={"phase": "playing"},
            use_prefetch=False,
            cancel_event=threading.Event(),
            generation=0,
        )
        runner.ensure_prefetched(branch_id="main", chunk_index=0, state_version=0, state_snapshot={"phase": "playing"})
        assert runner.try_consume_prefetched(branch_id="main", chunk_index=0, state_version=0, wait_timeout=5.0)
    finally:
        runner.shutdown()
        prefetch.shutdown()

    assert result is not None and result.error is None
    assert len(adapter.calls) == 2  # the direct beat and the prefetched one
    for sent in adapter.calls:
        assert sent[-1]["role"] == "user"
        assert sent[-2]["role"] == "system" and cue in sent[-2]["content"]
    # The section is sent with the beat only; history keeps the chunk feed and the reply.
    assert all(cue not in str(message.get("content")) for message in committed)


def test_without_a_voice_engine_the_beat_prompt_is_unchanged() -> None:
    adapter = _CapturingAdapter()
    runner, prefetch = _runner(adapter, voice_style_provider(None, SimpleNamespace(tts_manager=None)))
    try:
        runner._generate_beat(
            branch_id="main",
            prefetch_ver=0,
            chunk_index=0,
            state_snapshot={"phase": "playing"},
            use_prefetch=False,
            cancel_event=threading.Event(),
            generation=0,
        )
    finally:
        runner.shutdown()
        prefetch.shutdown()

    [sent] = adapter.calls
    assert [message["role"] for message in sent] == ["system", "user"]


class _DirectorLlm:
    def __init__(self, answer: str) -> None:
        self.answer = answer
        self.requests: list[list[dict[str, str]]] = []

    def chat(self, messages: list[dict[str, str]], stream: bool = False, **_kwargs: Any) -> str:
        self.requests.append(messages)
        return self.answer

    def cancel(self) -> None:
        pass


def _tone_span_engine() -> SimpleNamespace:
    """A stand-in for a Doubao clone 2.0 voice: its tone goes only in tone spans."""
    return SimpleNamespace(
        two_step_emotion_cues=True,
        supports_tone_segments=True,
        format_tone_segments=lambda spans: "".join(f"<{tone}>{text}" for tone, text in spans),
    )


def _tone_runtime(adapter: Any) -> SimpleNamespace:
    config = SimpleNamespace(
        config=SimpleNamespace(api_config=ApiConfig(), system_config=SimpleNamespace(ui_language="en"))
    )
    return SimpleNamespace(tts_manager=SimpleNamespace(tts_adapter=adapter), text_processor=TextProcessor(), config=config)


def test_a_novel_line_on_a_tone_span_voice_gets_only_its_tone_from_the_director(caplog) -> None:
    caplog.set_level("INFO")
    llm = _DirectorLlm('{"segments": [{"tone": "sad", "text": "Fog again."}], "motion": "nod", "sprite": "2"}')
    director = LineDirector(StageCuesPass(adapter_factory=lambda _config: llm, timeout=2.0))
    line = LLMDialogMessage(name="Lin", text="Fog again.", asset_id="1").as_scripted()

    directed = director.direct(
        _tone_runtime(_tone_span_engine()),
        line,
        character_name="Lin",
        sprite_choices=(("1", "smile"), ("2", "teary eyes")),
    )

    assert len(llm.requests) == 1
    assert directed.voice_text == "<sad>Fog again."
    # The adaptation's performance stays: no motion or expression from the director.
    assert directed.motion == "" and directed.asset_id == "1"
    assert directed.scripted is True
    assert not [r for r in caplog.records if getattr(r, "event", "") == "stage_cues.skipped"]


def test_tone_span_planning_for_a_novel_line_asks_for_the_voice_cue_alone() -> None:
    line = LLMDialogMessage(name="Lin", text="Fog again.", asset_id="1")
    choices = (("1", "smile"), ("2", "teary eyes"))

    plan = plan_stage_cues(_tone_span_engine(), line, director_enabled=True, sprite_choices=choices, voice_cue_only=True)

    assert plan is not None and plan.cue_style == "tone_segments"
    assert plan.include_motion is False and plan.include_expression is False and plan.sprite_choices == ()
    assert plan_stage_cues(SimpleNamespace(), line, director_enabled=True, sprite_choices=choices, voice_cue_only=True) is None


def test_a_novel_line_on_a_tone_span_voice_with_a_fixed_recording_is_left_alone(caplog) -> None:
    caplog.set_level("INFO")
    llm = _DirectorLlm('{"segments": [{"tone": "sad", "text": "Fog again."}]}')
    director = LineDirector(StageCuesPass(adapter_factory=lambda _config: llm, timeout=2.0))
    line = LLMDialogMessage(name="Lin", text="Fog again.", asset_id="1").as_scripted()

    kept = director.direct(_tone_runtime(_tone_span_engine()), line, character_name="Lin", fixed_recording=True)

    assert kept is line and llm.requests == []
    assert [r.reason for r in caplog.records if getattr(r, "event", "") == "stage_cues.skipped"] == ["novel_script"]
