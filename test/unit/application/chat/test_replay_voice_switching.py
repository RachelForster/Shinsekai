"""Regression tests for multi-tone ``{tag}`` routing and caching during chat replay."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

from application.chat.history.replay import ChatReplayService, _replay_speech_key
from application.chat.history.replay_store import ReplayStore
from application.chat.history.replay_voice import cached_replay_voice_paths
from config.models import Character, VoiceReference


def _run_multi_tone_replay_case(
    tmp_path: Path,
    monkeypatch,
    *,
    plan_id: str,
    voice_language: str,
    default_prompt_text: str,
    default_prompt_lang: str,
    happy_text: str,
    happy_lang: str,
    sad_text: str,
    sad_lang: str,
    speech: str,
    key_char: str,
) -> tuple[list[tuple[str, str, str | None, str | None]], dict, ChatReplayService, ReplayStore, str]:
    happy_wav = tmp_path / f"happy_{plan_id}.wav"
    sad_wav = tmp_path / f"sad_{plan_id}.wav"
    default_wav = tmp_path / f"default_{plan_id}.wav"
    for path in (happy_wav, sad_wav, default_wav):
        path.write_bytes(b"RIFF-ref")

    mika = Character(
        id="c1",
        name="Mika",
        color="#66ccff",
        sprite_prefix="mika",
        refer_audio_path=str(default_wav),
        prompt_text=default_prompt_text,
        prompt_lang=default_prompt_lang,
        voice_references=[
            VoiceReference(
                id="v1",
                path=str(happy_wav),
                emotion="happy",
                trigger_tag="happy",
                text=happy_text,
                lang=happy_lang,
            ),
            VoiceReference(
                id="v2",
                path=str(sad_wav),
                emotion="sad",
                trigger_tag="sad",
                text=sad_text,
                lang=sad_lang,
            ),
        ],
    )
    cfg = SimpleNamespace(
        config=SimpleNamespace(system_config=SimpleNamespace(voice_language=voice_language)),
        get_gpt_sovits_config=lambda: ("http://127.0.0.1:9880", "", "gpt-sovits"),
        merged_tts_factory_kwargs=lambda _p, base: base,
        get_character_by_name=lambda n: mika if n == "Mika" else None,
    )
    history_dir = tmp_path / f"chat_{plan_id}"
    history_dir.mkdir()
    calls: list[tuple[str, str, str | None, str | None]] = []

    class _FakeFactory:
        @staticmethod
        def create_adapter(_provider, **_kw):
            return SimpleNamespace(wait_until_ready=lambda **_w: None, owns_server_process=False)

    class _FakeMgr:
        def __init__(self, **_kw):
            self.tts_adapter = None
            self.counter = 0

        def set_tts_adapter(self, adapter):
            self.tts_adapter = adapter

        def set_language(self, _lang):
            pass

        def switch_model(self, _payload):
            pass

        def generate_tts(self, text, *, ref_audio_path="", prompt_text=None, prompt_lang=None, **_kw):
            self.counter += 1
            calls.append((text, Path(ref_audio_path).name, prompt_text, prompt_lang))
            out = tmp_path / f"{plan_id}_seg_{self.counter}.wav"
            out.write_bytes(f"RIFF-SEG-{self.counter}".encode())
            return str(out)

        def shutdown(self, **_kw):
            pass

    monkeypatch.setattr("ai.tts.tts_manager.TTSAdapterFactory", _FakeFactory)
    monkeypatch.setattr("ai.tts.tts_manager.TTSManager", _FakeMgr)

    state = SimpleNamespace(
        project_root_dir=str(tmp_path),
        config_manager=cfg,
        chat_session={"historyPath": str(history_dir), "sessionId": f"s-{plan_id}"},
    )
    service = ChatReplayService(state)
    store = ReplayStore(history_dir)
    key = key_char * 64
    plan = {
        "id": plan_id,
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
        "private": {key: {"character": mika, "paths": [], "speech": speech, "voice_instruct": "", "message": None}},
    }
    service._plan = lambda _pid, **_kw: plan
    result = service.generate(plan_id, key)
    return calls, result, service, store, key


def test_replay_service_routes_and_caches_multi_tone_segments(tmp_path: Path, monkeypatch) -> None:
    speech = "{happy}Great news! {sad}Wait no. {}Okay."
    calls, result, service, store, key = _run_multi_tone_replay_case(
        tmp_path,
        monkeypatch,
        plan_id="plan-1",
        voice_language="ja",
        default_prompt_text="Default hi.",
        default_prompt_lang="en",
        happy_text="Yay!",
        happy_lang="en",
        sad_text="Sigh.",
        sad_lang="zh",
        speech=speech,
        key_char="a",
    )
    assert calls == [
        ("Great news!", "happy_plan-1.wav", "Yay!", "en"),
        ("Wait no.", "sad_plan-1.wav", "Sigh.", "zh"),
        ("Okay.", "default_plan-1.wav", "Default hi.", "en"),
    ]
    assert len(result["voiceUrls"]) == 3
    assert [service.audio_source("plan-1", key, i).read_bytes() for i in range(3)] == [
        b"RIFF-SEG-1",
        b"RIFF-SEG-2",
        b"RIFF-SEG-3",
    ]
    saved = store.read(key, "voice.json")
    assert saved is not None and len(saved["fileKeys"]) == 3
    assert len(cached_replay_voice_paths(store, saved, expected_speech_key=_replay_speech_key(speech, ""))) == 3


def test_replay_service_routes_and_caches_chinese_multi_tone_segments(tmp_path: Path, monkeypatch) -> None:
    speech = "{happy}你好，{sad}再见"
    calls, result, service, store, key = _run_multi_tone_replay_case(
        tmp_path,
        monkeypatch,
        plan_id="plan-zh",
        voice_language="zh",
        default_prompt_text="默认语音。",
        default_prompt_lang="zh",
        happy_text="好开心！",
        happy_lang="zh",
        sad_text="真遗憾。",
        sad_lang="zh",
        speech=speech,
        key_char="b",
    )
    assert calls == [
        ("你好，", "happy_plan-zh.wav", "好开心！", "zh"),
        ("再见", "sad_plan-zh.wav", "真遗憾。", "zh"),
    ]
    assert len(result["voiceUrls"]) == 2
    assert [service.audio_source("plan-zh", key, i).read_bytes() for i in range(2)] == [
        b"RIFF-SEG-1",
        b"RIFF-SEG-2",
    ]
    saved = store.read(key, "voice.json")
    assert saved is not None and len(saved["fileKeys"]) == 2
    persisted = cached_replay_voice_paths(store, saved, expected_speech_key=_replay_speech_key(speech, ""))
    assert len(persisted) == 2
    assert [path.read_bytes() for path in persisted] == [b"RIFF-SEG-1", b"RIFF-SEG-2"]
