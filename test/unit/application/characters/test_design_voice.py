import base64
from contextlib import nullcontext
import io
import json
import wave
from types import SimpleNamespace
from unittest.mock import Mock
from pathlib import Path

import pytest

from application.characters import design_voice as module
from application.runtime.state import BridgeState
from frontend_bridge_core.routes.character_voice_routes import _voice_design_route
from config.models import ApiConfig
from core.storage.in_memory import InMemoryDocumentStore
from sdk.adapters.voice_design import VoiceDesignPreview
from sdk.exception import AppError
from test.unit.application.characters.test_voice_references import _make_target, _make_wav


BODY = dict(name="Mika", session="session", requestId="job", provider="minimax-tts",
            description="Warm voice", text="Good morning.", lang="en")


@pytest.fixture
def setup(tmp_path, monkeypatch):
    _, fixture = _make_target()
    fixture.cfg_mgr.config.api_config = SimpleNamespace(
        tts_extra_configs={"minimax-tts": {"api_key": "private"}}
    )
    state = BridgeState(fixture.cfg_mgr, None, None, None, project_root_dir=str(tmp_path))
    state.stores = SimpleNamespace(characters=fixture.catalog)
    clip = _make_wav(tmp_path / "generated.wav", 1.0).read_bytes()
    adapter = Mock()
    adapter.design.return_value = [VoiceDesignPreview(clip, "ttv-new")]
    monkeypatch.setattr(module.voice_design_registry, "create", lambda *a, **kw: adapter)
    monkeypatch.setattr(module, "require_decoder", lambda: None)
    monkeypatch.setattr(module, "normalize_sample", lambda value: value)
    return state, adapter


def test_selected_elevenlabs_voice_created_once_after_confirmation(setup, monkeypatch):
    state, adapter = setup
    provider = "elevenlabs-tts"
    api = ApiConfig(tts_provider=provider, tts_extra_configs={provider: {"api_key": "test"}})
    state.config_manager.config.api_config = api
    store = InMemoryDocumentStore("api", ApiConfig, initial=api)
    state.stores.api_settings = store
    adapter.design.return_value = [VoiceDesignPreview(b"audio", preview_id=f"temp{i}") for i in range(3)]
    adapter.create_voice.return_value = "realVoice"
    body = dict(BODY, provider=provider, description="A voice in the morning", text="Hello there " * 10)
    clips = module.design_voice(state, "generate", body)["samples"]
    assert len(clips) == 3 and all(c["requiresCreation"] for c in clips)
    assert "temp" not in str(clips)
    body.update(id=clips[1]["id"])
    assert module.design_voice(state, "bind", body) == {"status": "create"}
    adapter.create_voice.assert_not_called()
    with monkeypatch.context() as changes:
        changes.setattr(store, "update", Mock(side_effect=OSError()))
        with pytest.raises(AppError, match="bind_failed"):
            module.design_voice(state, "bind", dict(body, create=True))
    assert module.design_voice(state, "bind", body)["status"] == "bound"
    adapter.create_voice.assert_called_once_with("temp1", body["description"])
    assert json.loads(store.get().tts_extra_configs[provider]["character_voices"]) == {"Mika": "realVoice"}


def test_seed_requires_model_slot_and_fresh_binding_check(setup):
    from config.specs.tts import SEED_V3
    state, adapter = setup
    provider = "doubao-tts"
    api = ApiConfig(tts_provider=provider, tts_extra_configs={provider: {"api_key": "test", "model": SEED_V3}})
    state.config_manager.config.api_config = api
    state.stores.api_settings = InMemoryDocumentStore("api", ApiConfig, initial=api)
    adapter.check_slot.return_value = 4
    adapter.design.return_value = [VoiceDesignPreview(b"audio", "S_id")]
    body = dict(BODY, provider=provider, speakerId="S_id", model=SEED_V3, remaining=4)
    assert module.design_voice(state, "check-slot", body) == {"remaining": 4}
    for change in ({"model": "wrong"}, {"confirmed": False}, {"description": "a" * 201, "confirmed": True}):
        with pytest.raises(AppError):
            module.design_voice(state, "generate", dict(body, **change))
    adapter.design.assert_not_called()
    clip, = module.design_voice(state, "generate", dict(body, confirmed=True))["samples"]
    adapter.check_ready.side_effect = AppError("voice_design.not_ready")
    with pytest.raises(AppError, match="not_ready"):
        module.design_voice(state, "bind", dict(body, id=clip["id"]))
    assert "character_voices" not in state.stores.api_settings.get().tts_extra_configs[provider]


def test_generate_save_once(setup):
    state, adapter = setup
    options = module.design_voice(state, "options", {})
    assert "private" not in str(options)
    result = module.design_voice(state, "generate", BODY)
    assert module.design_voice(state, "generate", BODY) == result
    assert adapter.design.call_count == 1
    body = dict(BODY, id=result["samples"][0]["id"])
    with pytest.raises(AppError, match="expired"):
        module.design_voice(state, "save", dict(body, session="other"))
    for _ in range(2):
        saved = module.design_voice(state, "save", body)
        ref, = saved["voice_references"]
        assert ref["lang"] == "en" and ref["text"] == BODY["text"]
        assert Path(ref["path"]).read_bytes() == adapter.design.return_value[0].audio
    module.design_voice(state, "discard", BODY)
    assert not state.voice_design_samples


@pytest.mark.parametrize("locale", ["zh_CN", "en", "ja"])
def test_polish_uses_only_draft_and_never_calls_voice_service(setup, monkeypatch, locale):
    state, adapter = setup
    config = state.config_manager
    config.config.api_config.tts_extra_configs.clear()
    chat = Mock(return_value="  Warm and clear,\nwith natural pauses.  ")
    monkeypatch.setattr("application.characters.generate_briefs.chat_character_text", chat)
    monkeypatch.setattr(module, "resolve_dynamic_locale", lambda **kwargs: locale)
    draft = 'Warm "voice" {style}'
    result = module.design_voice(state, "polish", {
        "provider": "elevenlabs-tts", "description": draft, "text": "private script",
    })
    assert result == {"description": "Warm and clear, with natural pauses."}
    chat.assert_called_once()
    store, system, user = chat.call_args.args
    assert store is config and chat.call_args.kwargs == {"tools_enabled": False}
    assert json.dumps(draft) in user and "private script" not in user + system
    assert "500" in system and not state.voice_design_samples
    module.design_voice(state, "polish", {"provider": "doubao-tts", "description": draft})
    assert "200" in chat.call_args.args[1]
    adapter.design.assert_not_called()


def test_polish_rejects_bad_input_and_redacts_failures(setup, monkeypatch):
    state, adapter = setup
    chat = Mock()
    monkeypatch.setattr("application.characters.generate_briefs.chat_character_text", chat)
    body = {"provider": "elevenlabs-tts", "description": "soft"}
    for patch in ({"provider": "unknown"}, {"description": " "}, {"description": "x" * 501}):
        with pytest.raises(AppError, match="voice_design.invalid"):
            module.design_voice(state, "polish", {**body, **patch})
    chat.assert_not_called()
    for outcome, error in [
        ("  ", "polish_invalid"), ("too short", "polish_invalid"),
        ("x" * 501, "polish_invalid"), (ValueError("llm_incomplete"), "llm_config"),
        (RuntimeError("private"), "polish_failed"),
    ]:
        chat.side_effect = [outcome]
        with pytest.raises(AppError) as raised:
            module.design_voice(state, "polish", body)
        assert raised.value.error_code == f"voice_design.{error}"
        assert not raised.value.error_params
    adapter.design.assert_not_called()


def _binding_case(setup, raw="", provider="minimax-tts"):
    state, adapter = setup
    api = ApiConfig(tts_provider=provider, tts_extra_configs={
        "minimax-tts": {"api_key": "private", "character_voices": raw, "voice": "default"},
        "elevenlabs-tts": {"voice": "unchanged"},
    })
    state.stores.api_settings = InMemoryDocumentStore("api", ApiConfig, initial=api)
    state.config_manager.config.api_config = api
    clip, = module.design_voice(state, "generate", BODY)["samples"]
    assert clip["canBind"] and "ttv-new" not in str(clip)
    return state, dict(name=BODY["name"], session=BODY["session"], id=clip["id"])


@pytest.mark.parametrize("raw", ["Other=other", '{"Other":"other"}', {"Other": "other"}])
def test_bind_uses_cached_voice_and_routes_new_speech(setup, monkeypatch, raw):
    from ai.tts.adapters import minimax_tts

    state, body = _binding_case(setup, raw, provider="none")
    for _ in range(2):
        assert module.design_voice(state, "bind", dict(body, voice_id="forged", provider="elevenlabs-tts")) == {
            "status": "bound", "active": False,
        }
    api = state.stores.api_settings.get()
    assert api == state.config_manager.config.api_config
    assert api.tts_provider == "none" and api.tts_extra_configs["elevenlabs-tts"] == {"voice": "unchanged"}
    extra = api.tts_extra_configs["minimax-tts"]
    assert extra["voice"] == "default" and extra["api_key"] == "private"
    from config.providers.tts_cloud import merge_tts_factory_kwargs

    reloaded = ApiConfig.model_validate_json(api.model_dump_json())
    kwargs = merge_tts_factory_kwargs(reloaded, "minimax-tts", {})
    adapter = minimax_tts.MiniMaxTtsAdapter(**kwargs)
    assert adapter.character_voices == {"Other": "other", "Mika": "ttv-new"}
    post = Mock(return_value={"data": {"audio": "4142"}})
    monkeypatch.setattr(minimax_tts, "post_tts_json", post)
    monkeypatch.setattr(minimax_tts, "write_audio_bytes", Mock(return_value="result"))
    assert adapter.generate_speech("New line", character_name="Mika") == "result"
    assert post.call_args.kwargs["json_payload"]["voice_setting"]["voice_id"] == "ttv-new"
    assert setup[1].design.call_count == 1


def test_binding_checks_ownership_and_confirms_latest_value(setup):
    state, body = _binding_case(setup, "mika=old")
    store = state.stores.api_settings
    with pytest.raises(AppError, match="expired"):
        module.design_voice(state, "bind", dict(body, session="different"))
    confirm = dict(body, replace=True)
    assert module.design_voice(state, "bind", confirm) == {"status": "confirm"}
    api = store.get()
    assert api.tts_extra_configs["minimax-tts"]["character_voices"] == "mika=old"
    api.tts_extra_configs["minimax-tts"]["character_voices"] = "Mika=changed;Else=keep"
    store.save(api)
    assert module.design_voice(state, "bind", confirm) == {"status": "confirm"}
    assert module.design_voice(state, "bind", confirm) == {"status": "bound", "active": True}
    assert json.loads(store.get().tts_extra_configs["minimax-tts"]["character_voices"]) == {
        "Mika": "ttv-new", "Else": "keep",
    }


def test_binding_rejects_unsafe_maps_and_changed_keys(setup):
    state, body = _binding_case(setup, "Other=keep;broken")
    store = state.stores.api_settings
    with pytest.raises(AppError, match="mapping"):
        module.design_voice(state, "bind", body)
    api = store.get()
    assert api.tts_extra_configs["minimax-tts"]["character_voices"] == "Other=keep;broken"
    api.tts_extra_configs["minimax-tts"]["api_key"] = "different"
    store.save(api)
    with pytest.raises(AppError, match="account_changed"):
        module.design_voice(state, "bind", body)


def test_failed_binding_does_not_update_live_config(setup, monkeypatch):
    state, body = _binding_case(setup)
    store = state.stores.api_settings
    monkeypatch.setattr(store, "save", Mock(side_effect=OSError("private")))
    with pytest.raises(AppError, match="bind_failed"):
        module.design_voice(state, "bind", body)
    assert state.config_manager.config.api_config == store.get()
    assert not store.get().tts_extra_configs["minimax-tts"]["character_voices"]


def test_capacity_expiry_and_cancel(setup):
    state, adapter = setup
    for i in range(3):
        module.design_voice(state, "generate", dict(BODY, requestId=str(i)))
    with pytest.raises(AppError, match="full"):
        module.design_voice(state, "generate", BODY)
    assert adapter.design.call_count == 3
    for sample in state.voice_design_samples.values():
        sample.expiry = 0

    def cancel(line):
        module.design_voice(state, "discard", BODY)
        return adapter.design.return_value

    adapter.design.side_effect = cancel
    with pytest.raises(AppError, match="expired"):
        module.design_voice(state, "generate", BODY)
    assert not state.voice_design_samples and not state.voice_design_busy


def test_bad_input_and_untrusted_endpoint(setup):
    state, adapter = setup
    for patch in ({"provider": "unknown"}, {"lang": "bad"}, {"text": " "},
                  {"provider": "elevenlabs-tts"}, {"description": "x" * 501}):
        with pytest.raises(AppError, match="invalid"):
            module.design_voice(state, "generate", {**BODY, **patch})
    extra = state.config_manager.config.api_config.tts_extra_configs["minimax-tts"]
    extra["base_url"] = "https://other.invalid"
    with pytest.raises(AppError, match="config"):
        module.design_voice(state, "generate", BODY)
    adapter.design.assert_not_called()


def test_trial_only_with_compatible_configuration(setup, monkeypatch):
    state, _ = setup
    config = state.config_manager
    config.get_gpt_sovits_config = lambda: ("http://127.0.0.1:9882", "", "qwen3-tts-gguf")
    config.merged_tts_factory_kwargs = lambda *a: {"voice": "preset"}
    result = module.design_voice(state, "generate", BODY)
    body = dict(BODY, id=result["samples"][0]["id"], text="Another line.")
    with pytest.raises(AppError, match="trial"):
        module.design_voice(state, "trial", body)
    config.merged_tts_factory_kwargs = lambda *a: {}
    trial = Mock(return_value=b"audio")
    monkeypatch.setattr("ai.tts.voice_design.trial.trial_reference", trial)
    assert module.design_voice(state, "trial", body)["audio"] == "YXVkaW8="
    assert trial.call_args.args[2:] == ("Another line.", "en")


def test_decoder_check_precedes_billing(setup, monkeypatch):
    state, adapter = setup
    monkeypatch.setattr(module, "require_decoder", Mock(side_effect=AppError("voice_design.decoder")))
    with pytest.raises(AppError, match="decoder"):
        module.design_voice(state, "generate", BODY)
    adapter.design.assert_not_called()
    assert not state.voice_design_busy


def test_conflicting_request_and_failed_save_do_not_duplicate(setup, monkeypatch):
    state, adapter = setup
    sample = module.design_voice(state, "generate", BODY)["samples"][0]
    with pytest.raises(AppError, match="invalid"):
        module.design_voice(state, "generate", dict(BODY, text="changed"))
    save = dict(BODY, id=sample["id"])
    with monkeypatch.context() as patch:
        patch.setattr(state.stores.characters, "put", Mock(side_effect=OSError("write failed")))
        with pytest.raises(OSError):
            module.design_voice(state, "save", save)
    assert not list(Path(state.project_root_dir).rglob("vref_*.wav"))
    assert len(module.design_voice(state, "save", save)["voice_references"]) == 1
    assert adapter.design.call_count == 1


@pytest.mark.parametrize("provider", ["minimax-tts", "elevenlabs-tts"])
def test_wire_to_saved_wav(tmp_path, monkeypatch, provider):
    av = pytest.importorskip("av")
    if "libmp3lame" not in av.codecs_available:
        pytest.skip("MP3 encoder unavailable")
    _, fixture = _make_target()
    fixture.cfg_mgr.config.api_config = SimpleNamespace(
        tts_extra_configs={provider: {"api_key": "test-only"}}
    )
    state = BridgeState(fixture.cfg_mgr, None, None, None, project_root_dir=str(tmp_path))
    state.stores = SimpleNamespace(characters=fixture.catalog)
    buf = io.BytesIO()
    with av.open(str(_make_wav(tmp_path / "tone.wav", 1.0))) as src, av.open(buf, "w", format="mp3") as dest:
        stream = dest.add_stream("libmp3lame", rate=24000)
        stream.layout = "mono"
        for frame in src.decode(audio=0):
            dest.mux(stream.encode(frame))
        dest.mux(stream.encode(None))
    mp3 = buf.getvalue()
    response = Mock(status_code=200)
    data = (
        {"trial_audio": mp3.hex(), "base_resp": {"status_code": 0}}
        if provider == "minimax-tts"
        else {"previews": [{"audio_base_64": base64.b64encode(mp3).decode()}]}
    )
    response.iter_content.return_value = [json.dumps(data).encode()]
    post = Mock(return_value=nullcontext(response))
    monkeypatch.setattr("requests.post", post)
    body = dict(BODY, provider=provider, text="A new line. " * 10, description="A rich and warm voice.")
    clip, = module.design_voice(state, "generate", body)["samples"]
    assert not clip["canBind"]
    with pytest.raises(AppError, match="invalid"):
        module.design_voice(state, "bind", dict(body, id=clip["id"]))
    saved = module.design_voice(state, "save", dict(body, id=clip["id"]))
    ref, = saved["voice_references"]
    assert Path(ref["path"]).read_bytes() == base64.b64decode(clip["audio"])
    with wave.open(ref["path"]) as result:
        assert result.getframerate() == 24000
        assert result.getnchannels() == 1
        assert result.getnframes() == pytest.approx(24000, rel=0.05)
    post.assert_called_once()


def test_only_local_desktop():
    for local, plugin in ((False, None), (True, "some-plugin")):
        with pytest.raises(AppError, match="local"):
            _voice_design_route(SimpleNamespace(is_local_desktop=local, auth_plugin_id=plugin))
