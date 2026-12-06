"""Tests for the unified live + replay character TTS synthesis planner."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

from application.chat.dialog_media import (
    DefaultTtsGenerationStrategy,
    ResolvedSpriteAsset,
    TtsGenerationRequest,
    plan_character_tts_synthesis,
)
from application.chat.history.replay import ChatReplayService
from application.chat.history.replay_store import ReplayStore
from config.models import Character, VoiceReference
from sdk.messages import LLMDialogMessage


def _make_character(tmp_path: Path, *, with_voice_refs: bool) -> tuple[Character, Path, Path]:
    default_wav = tmp_path / "default.wav"
    happy_wav = tmp_path / "happy.wav"
    default_wav.write_bytes(b"RIFF-default")
    happy_wav.write_bytes(b"RIFF-happy")
    refs = (
        [
            VoiceReference(
                id="v_happy",
                path=str(happy_wav),
                emotion="happy",
                trigger_tag="happy",
                text="Yay!",
                lang="en",
            )
        ]
        if with_voice_refs
        else []
    )
    character = Character(
        id="c1",
        name="Mika",
        color="#66ccff",
        sprite_prefix="mika",
        refer_audio_path=str(default_wav),
        prompt_text="Default line.",
        prompt_lang="en",
        speech_speed=1.15,
        voice_references=refs,
    )
    return character, default_wav, happy_wav


def test_plan_character_tts_synthesis_plain_parentheses_and_split(tmp_path: Path) -> None:
    character, default_wav, _ = _make_character(tmp_path, with_voice_refs=False)

    empty_plan = plan_character_tts_synthesis(
        character=character,
        character_name="Mika",
        speech_text="{happy}(sighs softly)",
        path_resolver=lambda value: str(value or ""),
        is_remote=False,
        remove_parentheses=lambda text: "" if text.strip().startswith("(") else text,
    )
    assert empty_plan.segments == ()

    split_plan = plan_character_tts_synthesis(
        character=character,
        character_name="Mika",
        speech_text="{happy}First sentence! Second sentence.",
        path_resolver=lambda value: str(value or ""),
        is_remote=False,
        voice_instruct="warm gentle tone",
        split_sentences=lambda text: ["First sentence!", "Second sentence."],
    )
    assert split_plan.voice_instruct == "warm gentle tone"
    assert split_plan.speed_factor == 1.15
    assert [(seg.text, Path(seg.ref_audio_path).name) for seg in split_plan.segments] == [
        ("First sentence!", default_wav.name),
        ("Second sentence.", default_wav.name),
    ]


def test_plan_character_tts_synthesis_routes_tags_and_fallback_leading_tag(
    tmp_path: Path,
) -> None:
    character, default_wav, happy_wav = _make_character(tmp_path, with_voice_refs=True)

    plan = plan_character_tts_synthesis(
        character=character,
        character_name="Mika",
        speech_text="Plain translated line",
        path_resolver=lambda value: str(value or ""),
        is_remote=False,
        fallback_leading_tag="happy",
    )
    assert [(seg.text, Path(seg.ref_audio_path).name, seg.prompt_text, seg.prompt_lang) for seg in plan.segments] == [
        ("Plain translated line", happy_wav.name, "Yay!", "en")
    ]

    mixed_plan = plan_character_tts_synthesis(
        character=character,
        character_name="Mika",
        speech_text="{happy}Hi! {}Bye.",
        path_resolver=lambda value: str(value or ""),
        is_remote=False,
    )
    assert [(seg.text, Path(seg.ref_audio_path).name) for seg in mixed_plan.segments] == [
        ("Hi!", happy_wav.name),
        ("Bye.", default_wav.name),
    ]


def test_live_strategy_and_replay_service_share_injected_synthesis_plan(
    tmp_path: Path,
) -> None:
    character, default_wav, happy_wav = _make_character(tmp_path, with_voice_refs=True)
    speech = "{happy}Great news! {}Let's go."
    voice_instruct = "cheerful bright"

    live_calls: list[dict[str, object]] = []
    replay_calls: list[dict[str, object]] = []

    class _RecordingManager:
        def __init__(self, sink: list[dict[str, object]], prefix: str) -> None:
            self.sink = sink
            self.prefix = prefix
            self.tts_adapter = None
            self.counter = 0

        def set_tts_adapter(self, adapter) -> None:
            self.tts_adapter = adapter

        def set_language(self, _lang: str) -> None:
            return None

        def switch_model(self, _payload: dict[str, str]) -> None:
            return None

        def generate_tts(self, text: str, **kwargs):
            self.counter += 1
            self.sink.append(
                {
                    "text": text,
                    "ref": Path(str(kwargs["ref_audio_path"])).name,
                    "prompt_text": kwargs["prompt_text"],
                    "prompt_lang": kwargs["prompt_lang"],
                    "speed_factor": kwargs["speed_factor"],
                    "voice_instruct": kwargs.get("voice_instruct", ""),
                }
            )
            out = tmp_path / f"{self.prefix}_{self.counter}.wav"
            out.write_bytes(b"RIFF-audio")
            return str(out)

        def shutdown(self, **_kw) -> None:
            return None

    cfg = SimpleNamespace(
        config=SimpleNamespace(
            api_config=SimpleNamespace(
                tts_provider="gpt-sovits",
                gpt_sovits_url="http://127.0.0.1:9880",
                tts_split_enabled=False,
                tts_max_sentence_length=15,
            ),
            system_config=SimpleNamespace(voice_language="en"),
            characters=[character],
        ),
        get_gpt_sovits_config=lambda: ("http://127.0.0.1:9880", "", "gpt-sovits"),
        merged_tts_factory_kwargs=lambda _p, base: base,
        get_character_by_name=lambda n: character if n == "Mika" else None,
    )

    live_mgr = _RecordingManager(live_calls, "live")
    live_rt = SimpleNamespace(
        config=cfg,
        tts_manager=live_mgr,
        text_processor=SimpleNamespace(remove_parentheses=lambda text: text, replace_names=lambda text: text),
    )
    live_paths = list(
        DefaultTtsGenerationStrategy().generate(
            TtsGenerationRequest(
                runtime=live_rt,
                character=character,
                character_name="Mika",
                message=LLMDialogMessage(
                    name="Mika",
                    text=speech,
                    voice_instruct=voice_instruct,
                    asset_id="1",
                ),
                sprite=ResolvedSpriteAsset(asset_id="1"),
            )
        )
    )
    assert len(live_paths) == 2

    class _FakeFactory:
        @staticmethod
        def create_adapter(_provider, **_kw):
            return SimpleNamespace(wait_until_ready=lambda **_w: None, owns_server_process=False)

    history_dir = tmp_path / "chat_history"
    history_dir.mkdir()
    state = SimpleNamespace(
        project_root_dir=str(tmp_path),
        config_manager=cfg,
        chat_session={"historyPath": str(history_dir), "sessionId": "s-1"},
    )
    service = ChatReplayService(
        state,
        tts_adapter_factory=_FakeFactory,
        tts_manager_factory=lambda **_kw: _RecordingManager(replay_calls, "replay"),
    )
    store = ReplayStore(history_dir)
    key = "c" * 64
    plan = {
        "id": "plan-unified",
        "settings": {"provider": "gpt-sovits", "kwargs": {}, "url": "http://127.0.0.1:9880"},
        "store": store,
        "range": {key},
        "generate": True,
        "cancelled": False,
        "entries": [
            {
                "key": key,
                "speaker": "Mika",
                "canGenerate": True,
                "voiceLabel": "Mika · gpt-sovits",
                "voiceUrls": [],
                "voiceSource": "",
            }
        ],
        "private": {
            key: {
                "character": character,
                "paths": [],
                "speech": speech,
                "voice_instruct": voice_instruct,
                "message": None,
            }
        },
    }
    service._plan = lambda _pid, **_kw: plan
    replay_result = service.generate("plan-unified", key)

    assert len(replay_result["voiceUrls"]) == 2
    assert live_calls == replay_calls == [
        {
            "text": "Great news!",
            "ref": happy_wav.name,
            "prompt_text": "Yay!",
            "prompt_lang": "en",
            "speed_factor": 1.15,
            "voice_instruct": "cheerful bright",
        },
        {
            "text": "Let's go.",
            "ref": default_wav.name,
            "prompt_text": "Default line.",
            "prompt_lang": "en",
            "speed_factor": 1.15,
            "voice_instruct": "cheerful bright",
        },
    ]
