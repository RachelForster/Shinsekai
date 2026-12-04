"""Unit tests for runtime ``{tag}`` prompt injection, TTS tone switching, and UI/replay stripping."""

from __future__ import annotations

import json
from pathlib import Path
from queue import Queue
from types import SimpleNamespace

from application.chat.capabilities.voice_references import (
    VoiceReferenceSessionCapability,
    VoiceReferenceTurnContextProvider,
)
from application.chat.dialog_media.models import ResolvedSpriteAsset, TtsGenerationRequest
from application.chat.dialog_media.tts_generation import DefaultTtsGenerationStrategy
from application.chat.history.replay import ChatReplayService
from application.chat.presentation.handlers.character_media import (
    CharacterMediaHandler,
    PresentationMessage,
)
from config.models import Character, VoiceReference
from sdk.hooks import BeforeChatContext
from sdk.messages import LLMDialogMessage


def _fake_config_manager(characters: list[Character], *, tts_provider: str = "gpt-sovits", translate: bool = False):
    return SimpleNamespace(
        config=SimpleNamespace(
            api_config=SimpleNamespace(
                tts_provider=tts_provider,
                gpt_sovits_url="http://127.0.0.1:9880",
                tts_split_enabled=False,
                tts_max_sentence_length=15,
            ),
            system_config=SimpleNamespace(ui_language="zh_CN"),
            characters=characters,
        ),
        get_character_by_name=lambda name: next((c for c in characters if c.name == name), None),
        get_gpt_sovits_config=lambda: ("http://127.0.0.1:9880", "", tts_provider),
    )


def test_voice_reference_capability_injects_context_only_when_tts_and_tags_exist() -> None:
    tagged_char = Character(
        id="c1",
        name="Mika",
        color="#66ccff",
        sprite_prefix="mika",
        voice_references=[
            VoiceReference(
                id="v1",
                path="data/speech/mika/voice_refs/happy.wav",
                emotion="cheerful",
                trigger_tag="happy",
                text="Yay!",
                lang="en",
            )
        ],
    )
    plain_char = Character(id="c2", name="Rei", color="#ff6666", sprite_prefix="rei", voice_references=[])

    cfg = _fake_config_manager([tagged_char, plain_char])
    ctx = BeforeChatContext(messages=[{"role": "system", "content": "sys"}], tools=None, generation_kwargs={}, stream=False)

    # Without TTS adapter, nothing injected
    no_tts = VoiceReferenceTurnContextProvider(config=cfg, tts_adapter_getter=lambda: None, character_names=["Mika"])
    no_tts.before_chat(ctx)
    assert len(ctx.messages) == 1

    # With TTS adapter + empty character_names, nothing injected even when config has tagged chars
    no_chars = VoiceReferenceTurnContextProvider(config=cfg, tts_adapter_getter=lambda: object(), character_names=())
    no_chars.before_chat(ctx)
    assert len(ctx.messages) == 1

    # With TTS adapter + plain char only, nothing injected
    only_plain = VoiceReferenceTurnContextProvider(config=cfg, tts_adapter_getter=lambda: object(), character_names=["Rei"])
    only_plain.before_chat(ctx)
    assert len(ctx.messages) == 1

    # With TTS adapter + mixed session cast, injects Mika's tags AND forbids Rei from using tags
    with_tags = VoiceReferenceTurnContextProvider(
        config=cfg,
        tts_adapter_getter=lambda: object(),
        character_names=["Mika", "Rei"],
        use_llm_translation=True,
    )
    with_tags.before_chat(ctx)
    assert len(ctx.messages) == 2
    injected = ctx.messages[-1]["content"]
    assert "[Shinsekai:voice_refs]" in injected
    assert "{happy}" in injected
    assert "cheerful" in injected
    assert "Rei" in injected

    # Silent player character is placed on forbidden list even when it has voice_references
    with_silent_player = VoiceReferenceTurnContextProvider(
        config=cfg,
        tts_adapter_getter=lambda: object(),
        character_names=["Mika"],
        player_character="Mika",
        read_player_speech=False,
    )
    with_silent_player.before_chat(ctx)
    assert len(ctx.messages) == 1


def test_tts_generation_switches_ref_per_sentence_and_falls_back(tmp_path: Path) -> None:
    default_ref = tmp_path / "default.wav"
    sprite_ref = tmp_path / "sprite_ref.wav"
    happy_ref = tmp_path / "happy.wav"
    sad_ref = tmp_path / "sad.wav"
    out_audio = tmp_path / "out.wav"
    for p in (default_ref, sprite_ref, happy_ref, sad_ref, out_audio):
        p.write_bytes(b"RIFFdemo")

    char = Character(
        id="c1",
        name="Mika",
        color="#66ccff",
        sprite_prefix="mika",
        refer_audio_path=str(default_ref),
        prompt_text="default line",
        prompt_lang="zh",
        speech_speed=1.0,
        voice_references=[
            VoiceReference(id="v_happy", path=str(happy_ref), emotion="happy", trigger_tag="happy", text="Yay!", lang="en"),
            VoiceReference(id="v_sad", path=str(sad_ref), emotion="sad", trigger_tag="sad", text="Oh no.", lang="ja"),
        ],
    )
    tts_calls: list[dict[str, object]] = []

    class _FakeTtsManager:
        tts_adapter = None

        @staticmethod
        def switch_model(_payload):
            return None

        @staticmethod
        def generate_tts(text, **kwargs):
            tts_calls.append({"text": text, **kwargs})
            return str(out_audio)

    class _FakeTextProc:
        @staticmethod
        def remove_parentheses(val: str) -> str:
            return val

        @staticmethod
        def replace_names(val: str) -> str:
            return val

    cfg = _fake_config_manager([char])
    runtime = SimpleNamespace(config=cfg, tts_manager=_FakeTtsManager(), text_processor=_FakeTextProc())
    sprite = ResolvedSpriteAsset(
        asset_id="1",
        path="s.png",
        voice_path=str(sprite_ref),
        voice_text="sprite line",
        voice_type="reference",
    )

    msg = LLMDialogMessage(name="Mika", text="{happy}Great! {sad}Wait... {}Back to normal.", asset_id="1")
    strategy = DefaultTtsGenerationStrategy()
    paths = list(strategy.generate(TtsGenerationRequest(runtime=runtime, character=char, character_name="Mika", message=msg, sprite=sprite)))

    assert len(paths) == 3
    assert [(c["text"], c["ref_audio_path"], c["prompt_text"], c["prompt_lang"]) for c in tts_calls] == [
        ("Great!", happy_ref.resolve().as_posix(), "Yay!", "en"),
        ("Wait...", sad_ref.resolve().as_posix(), "Oh no.", "ja"),
        ("Back to normal.", sprite_ref.resolve().as_posix(), "sprite line", "zh"),
    ]

    # Bilingual translation without {tag} falls back to leading tag in message.text
    tts_calls.clear()
    bilingual = LLMDialogMessage(name="Mika", text="{happy}好开心！", translate="I am so happy!", asset_id="1")
    list(strategy.generate(TtsGenerationRequest(runtime=runtime, character=char, character_name="Mika", message=bilingual, sprite=ResolvedSpriteAsset(asset_id="1"))))
    assert [(c["text"], c["ref_audio_path"]) for c in tts_calls] == [
        ("I am so happy!", happy_ref.resolve().as_posix())
    ]

    # Remote kaggle-gpt-sovits skips local non-/kaggle/ voice references and falls back to /kaggle/ default
    remote_cfg = _fake_config_manager(
        [char.model_copy(update={"refer_audio_path": "/kaggle/input/default.wav"})],
        tts_provider="kaggle-gpt-sovits",
    )
    remote_rt = SimpleNamespace(config=remote_cfg, tts_manager=_FakeTtsManager(), text_processor=_FakeTextProc())
    remote_char = remote_cfg.config.characters[0]
    tts_calls.clear()
    list(
        strategy.generate(
            TtsGenerationRequest(
                runtime=remote_rt,
                character=remote_char,
                character_name="Mika",
                message=LLMDialogMessage(name="Mika", text="{happy}Remote test", asset_id="1"),
                sprite=ResolvedSpriteAsset(asset_id="1"),
            )
        )
    )
    assert tts_calls[0]["ref_audio_path"] == "/kaggle/input/default.wav"

    # Mid-sentence {tag} switching routes leading clause to default ref and trailing clause to tagged ref
    tts_calls.clear()
    mid_sentence_msg = LLMDialogMessage(name="Mika", text="本来不想去的，{happy}不过既然你这么说！", asset_id="1")
    list(strategy.generate(TtsGenerationRequest(runtime=runtime, character=char, character_name="Mika", message=mid_sentence_msg, sprite=sprite)))
    assert [(c["text"], c["ref_audio_path"]) for c in tts_calls] == [
        ("本来不想去的，", sprite_ref.resolve().as_posix()),
        ("不过既然你这么说！", happy_ref.resolve().as_posix()),
    ]

    # Character WITHOUT voice_references strips hallucinated {happy} before calling TTS
    rei = Character(
        id="c2",
        name="Rei",
        color="#ff6666",
        sprite_prefix="rei",
        refer_audio_path=str(default_ref),
        prompt_text="default line",
        prompt_lang="zh",
        speech_speed=1.0,
        voice_references=[],
    )
    rei_rt = SimpleNamespace(config=_fake_config_manager([rei]), tts_manager=_FakeTtsManager(), text_processor=_FakeTextProc())
    tts_calls.clear()
    list(
        strategy.generate(
            TtsGenerationRequest(
                runtime=rei_rt,
                character=rei,
                character_name="Rei",
                message=LLMDialogMessage(name="Rei", text="本来想哭。{happy}太好了", asset_id="1"),
                sprite=ResolvedSpriteAsset(asset_id="1"),
            )
        )
    )
    assert [(c["text"], c["ref_audio_path"]) for c in tts_calls] == [
        ("本来想哭。太好了", default_ref.resolve().as_posix())
    ]


def test_presentation_history_and_replay_strip_tone_tags_across_all_speakers(
    tmp_path: Path,
    monkeypatch,
) -> None:
    from application.chat.host.history import _serialize_history_entries_from_messages
    from application.chat.presentation.handlers.dialog_media import SystemDialogMediaHandler

    sprite = ResolvedSpriteAsset(asset_id="0")
    msg = LLMDialogMessage(name="Mika", text="{happy}Good morning! {}See you.", dialog_id="d1")

    with_refs = list(
        CharacterMediaHandler._presentation_messages(
            character_name="Mika",
            message=msg,
            sprite=sprite,
            audio_paths=("a.wav",),
        )
    )
    assert with_refs[0].text == "Good morning! See you."

    # Speakers without voice_references also strip ASCII {tag} markers while keeping {123} / {中文}
    without_refs = list(
        CharacterMediaHandler._presentation_messages(
            character_name="Rei",
            message=LLMDialogMessage(name="Rei", text="I am {foo} happy! {123} {中文}", dialog_id="d2"),
            sprite=sprite,
            audio_paths=("b.wav",),
        )
    )
    assert without_refs[0].text == "I am happy! {123} {中文}"

    # Unbound NPCs and NARR narration strip {tag}, while STAT keeps structured braces untouched
    emitted: list[PresentationMessage] = []
    monkeypatch.setattr(
        "application.chat.presentation.handlers.dialog_media._cc",
        lambda: SimpleNamespace(convert=lambda value: value),
    )
    monkeypatch.setattr(
        "application.chat.presentation.handlers.dialog_media.emit_presentation_message",
        lambda name, text, asset_id, audio_path, **kw: emitted.append(
            PresentationMessage(name=name, text=text, asset_id=asset_id, audio_path=audio_path, **kw)
        ),
    )
    npc_q: Queue[PresentationMessage] = Queue()
    CharacterMediaHandler()._emit_unbound_npc_dialog(
        SimpleNamespace(presentation_queue=npc_q),
        raw_name="路人甲",
        msg=LLMDialogMessage(name="路人甲", text="那个……{happy}真厉害！", dialog_id="d3"),
        replaying=False,
    )
    assert npc_q.get_nowait().text == "那个……真厉害！"

    sys_handler = SystemDialogMediaHandler()
    sys_handler.handle(LLMDialogMessage(name="NARR", text="{happy}风轻轻吹过。", asset_id="-1"))
    sys_handler.handle(LLMDialogMessage(name="STAT", text="HP {foo}", asset_id="-1"))
    assert emitted[0].text == "风轻轻吹过。"
    assert emitted[1].text == "HP {foo}"

    history_entries = _serialize_history_entries_from_messages(
        [
            {
                "role": "assistant",
                "content": json.dumps(
                    {
                        "dialog": [
                            {"character_name": "Rei", "speech": "本来想走的，{happy}还是留下吧！", "sprite": "1"},
                            {"character_name": "STAT", "speech": "HP {foo}", "sprite": "-1"},
                        ]
                    },
                    ensure_ascii=False,
                ),
            }
        ]
    )
    assert history_entries[0]["text"] == "Rei: 本来想走的，还是留下吧！"
    assert history_entries[1]["text"] == "STAT: HP {foo}"

    # Replay synthesis strips inline {tag} both with and without voice_references
    mika = Character(
        id="c1",
        name="Mika",
        color="#66ccff",
        sprite_prefix="mika",
        voice_references=[VoiceReference(id="v1", path="x.wav", emotion="happy", trigger_tag="happy", text="Hi", lang="en")],
    )
    rei = Character(id="c2", name="Rei", color="#ff6666", sprite_prefix="rei", voice_references=[])
    out_wav = tmp_path / "replay_out.wav"
    out_wav.write_bytes(b"RIFFdemo")
    spoken: list[str] = []

    import ai.tts.tts_manager as tts_mod

    orig_factory = tts_mod.TTSAdapterFactory
    orig_mgr = tts_mod.TTSManager

    class _FakeFactory:
        @staticmethod
        def create_adapter(_provider, **_kw):
            return SimpleNamespace(wait_until_ready=lambda **_w: None, owns_server_process=False)

    class _FakeReplayMgr:
        def __init__(self, **_kw):
            self.tts_adapter = None

        def set_tts_adapter(self, adapter):
            self.tts_adapter = adapter

        def set_language(self, _lang):
            pass

        def switch_model(self, _payload):
            pass

        def generate_tts(self, speech, **_kw):
            spoken.append(speech)
            return str(out_wav)

        def shutdown(self, **_kw):
            pass

    tts_mod.TTSAdapterFactory = _FakeFactory
    tts_mod.TTSManager = _FakeReplayMgr
    try:
        state = SimpleNamespace(project_root_dir=str(tmp_path))
        service = ChatReplayService(state)
        service._plan = lambda _pid, **_kw: {}
        plan = {
            "id": "p1",
            "settings": {"provider": "gpt-sovits", "kwargs": {}, "url": "http://127.0.0.1:9880"},
            "private": {
                "k1": {"speech": "{happy}Hello again! {}"},
                "k2": {"speech": "Wait, {happy} really?"},
            },
        }
        service._synthesize(plan, {"key": "k1", "speaker": "Mika"}, mika)
        service._synthesize(plan, {"key": "k2", "speaker": "Rei"}, rei)
    finally:
        tts_mod.TTSAdapterFactory = orig_factory
        tts_mod.TTSManager = orig_mgr

    assert spoken == ["Hello again!", "Wait, really?"]


def test_replay_service_routes_and_caches_multi_tone_segments(tmp_path: Path, monkeypatch) -> None:
    from application.chat.history.replay import ChatReplayService
    from application.chat.history.replay_store import ReplayStore

    happy_wav = tmp_path / "happy.wav"
    sad_wav = tmp_path / "sad.wav"
    default_wav = tmp_path / "default.wav"
    for p in (happy_wav, sad_wav, default_wav):
        p.write_bytes(b"RIFF-ref")

    mika = Character(
        id="c1",
        name="Mika",
        color="#66ccff",
        sprite_prefix="mika",
        refer_audio_path=str(default_wav),
        prompt_text="Default hi.",
        prompt_lang="en",
        voice_references=[
            VoiceReference(id="v1", path=str(happy_wav), emotion="happy", trigger_tag="happy", text="Yay!", lang="en"),
            VoiceReference(id="v2", path=str(sad_wav), emotion="sad", trigger_tag="sad", text="Sigh.", lang="zh"),
        ],
    )
    cfg = SimpleNamespace(
        config=SimpleNamespace(system_config=SimpleNamespace(voice_language="ja")),
        get_gpt_sovits_config=lambda: ("http://127.0.0.1:9880", "", "gpt-sovits"),
        merged_tts_factory_kwargs=lambda _p, base: base,
        get_character_by_name=lambda n: mika if n == "Mika" else None,
    )
    history_dir = tmp_path / "chat"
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
            out = tmp_path / f"seg_{self.counter}.wav"
            out.write_bytes(f"RIFF-SEG-{self.counter}".encode())
            return str(out)

        def shutdown(self, **_kw):
            pass

    monkeypatch.setattr("ai.tts.tts_manager.TTSAdapterFactory", _FakeFactory)
    monkeypatch.setattr("ai.tts.tts_manager.TTSManager", _FakeMgr)

    state = SimpleNamespace(project_root_dir=str(tmp_path), config_manager=cfg, chat_session={"historyPath": str(history_dir), "sessionId": "s1"})
    service = ChatReplayService(state)
    store = ReplayStore(history_dir)
    key = "a" * 64
    speech = "{happy}Great news! {sad}Wait no. {}Okay."
    plan = {
        "id": "plan-1",
        "settings": {"provider": "gpt-sovits", "kwargs": {}, "url": "http://127.0.0.1:9880"},
        "store": store,
        "range": {key},
        "generate": True,
        "cancelled": False,
        "entries": [{"key": key, "speaker": "Mika", "canGenerate": True, "voiceLabel": "Mika · gpt-sovits", "voiceUrls": [], "voiceSource": ""}],
        "private": {key: {"character": mika, "paths": [], "speech": speech, "voice_instruct": "", "message": None}},
    }
    service._plan = lambda _pid, **_kw: plan

    result = service.generate("plan-1", key)
    assert calls == [
        ("Great news!", "happy.wav", "Yay!", "en"),
        ("Wait no.", "sad.wav", "Sigh.", "zh"),
        ("Okay.", "default.wav", "Default hi.", "en"),
    ]
    assert len(result["voiceUrls"]) == 3
    assert [service.audio_source("plan-1", key, i).read_bytes() for i in range(3)] == [b"RIFF-SEG-1", b"RIFF-SEG-2", b"RIFF-SEG-3"]
    saved = store.read(key, "voice.json")
    assert saved is not None and len(saved["fileKeys"]) == 3

    from application.chat.history.replay_voice import cached_replay_voice_paths
    from application.chat.history.replay import _replay_speech_key

    assert len(cached_replay_voice_paths(store, saved, expected_speech_key=_replay_speech_key(speech, ""))) == 3
