"""Unit tests for pure-Python Cloud TTS adapters, migration, validation, and security."""

from __future__ import annotations

import base64
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
import requests

from ai.tts.adapters.cloud_audio_io import encode_ref_audio_data_uri, write_audio_bytes
from ai.tts.adapters.cloud_http import download_tts_audio_bytes, post_tts_audio
from ai.tts.adapters.elevenlabs_tts import ElevenLabsTtsAdapter
from ai.tts.adapters.fish_audio_cloud import FishAudioCloudAdapter
from ai.tts.adapters.minimax_tts import MiniMaxTtsAdapter
from ai.tts.adapters.moss_tts import MossTtsAdapter
from ai.tts.adapters.openai_tts import OpenAITtsAdapter
from ai.tts.adapters.qwen_tts import QwenTtsAdapter, _resolve_dashscope_endpoint
from ai.tts.adapters.siliconflow_tts import SiliconFlowTtsAdapter
from ai.tts.tts_manager import _adapter_audio_extension
from config.models.api_settings import ApiConfig
from config.providers.tts_cloud import merge_tts_factory_kwargs
from config.providers.tts_server import resolve_active_tts_server_config
from frontend_bridge_core.config import _app_config_response, _save_api_config, _validate_api_config_for_save
from sdk.exception.types import AppError


def _fake_audio_bytes(prefix: bytes = b"ID3\x04\x00", length: int = 128) -> bytes:
    return prefix + (b"\x11" * max(0, length - len(prefix)))


def _fake_response(
    *,
    status_code: int = 200,
    content: bytes = b"",
    json_data: Any = None,
    headers: dict[str, str] | None = None,
) -> Any:
    class _Resp:
        def __init__(self) -> None:
            self.status_code = status_code
            self.ok = status_code < 400
            self.content = content
            self.headers = headers or {}

        def json(self) -> Any:
            if json_data is None:
                raise ValueError("no json")
            return json_data

        def iter_content(self, chunk_size: int = 65536):
            for idx in range(0, len(self.content), chunk_size):
                yield self.content[idx : idx + chunk_size]

        def close(self) -> None:
            return None

    return _Resp()


def test_openai_and_siliconflow_cloud_tts_adapters(tmp_path: Path) -> None:
    captured: list[tuple[str, dict[str, Any], dict[str, str]]] = []
    audio_payload = _fake_audio_bytes()

    adapter = OpenAITtsAdapter(
        api_key="sk-openai-secret",
        base_url="https://api.openai.com/v1/audio/speech",
        model="gpt-4o-mini-tts",
        voice="nova",
        character_voices="星奈=shimmer",
        response_format="mp3",
    )

    def _fake_post(url: str, *, headers=None, json=None, **_kwargs):
        captured.append((url, json or {}, dict(headers or {})))
        return _fake_response(content=audio_payload)

    adapter._session.post = _fake_post  # type: ignore[method-assign]
    out_path = adapter.generate_speech(
        "你好世界",
        file_path=str(tmp_path / "openai.mp3"),
        character_name="星奈",
        voice_instruct="whisper gently",
        speed_factor=1.25,
    )
    assert out_path and Path(out_path).read_bytes() == audio_payload
    assert adapter.output_audio_extension == ".mp3"
    assert captured[0][0] == "https://api.openai.com/v1/audio/speech"
    assert captured[0][2]["Authorization"] == "Bearer sk-openai-secret"
    assert captured[0][1]["voice"] == "shimmer"
    assert captured[0][1]["instructions"] == "whisper gently"
    assert captured[0][1]["speed"] == 1.25

    ref_wav = tmp_path / "ref.wav"
    ref_wav.write_bytes(_fake_audio_bytes(b"RIFF", 96))
    sf_captured: list[dict[str, Any]] = []
    sf = SiliconFlowTtsAdapter(api_key="sk-sf", enable_zero_shot=True)
    sf._session.post = lambda _url, json=None, **_kw: (  # type: ignore[method-assign]
        sf_captured.append(json or {}),
        _fake_response(content=audio_payload),
    )[1]
    sf_out = sf.generate_speech(
        "测试克隆",
        file_path=str(tmp_path / "sf.mp3"),
        character_name="星奈",
        ref_audio_path=str(ref_wav),
        prompt_text="参考文本",
    )
    assert sf_out and Path(sf_out).exists()
    assert sf_captured[0]["references"][0]["text"] == "参考文本"
    assert sf_captured[0]["references"][0]["audio"].startswith("data:audio/wav;base64,")


def test_qwen_minimax_fish_and_elevenlabs_adapters(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    wav_bytes = _fake_audio_bytes(b"RIFF", 128)
    qwen = QwenTtsAdapter(api_key="sk-qwen", voice="Cherry")
    qwen._session.post = lambda _url, json=None, **_kw: _fake_response(  # type: ignore[method-assign]
        json_data={"output": {"audio": {"data": base64.b64encode(wav_bytes).decode("ascii")}}}
    )
    qwen_out = qwen.generate_speech("早上好", file_path=str(tmp_path / "qwen.wav"), text_lang="zh")
    assert qwen_out and Path(qwen_out).read_bytes() == wav_bytes

    # URL branch verifies SSRF guard rejects private address responses cleanly.
    qwen_url = QwenTtsAdapter(api_key="sk-qwen")
    qwen_url._session.post = lambda *_a, **_kw: _fake_response(  # type: ignore[method-assign]
        json_data={"output": {"audio": {"url": "http://127.0.0.1/internal.wav"}}}
    )
    assert qwen_url.generate_speech("blocked", file_path=str(tmp_path / "blocked.wav")) is None

    # MiniMax hex decode and non-zero base_resp status rejection.
    mm = MiniMaxTtsAdapter(api_key="sk-mm", group_id="g-1", response_format="mp3")
    mm._session.post = lambda url, **_kw: _fake_response(  # type: ignore[method-assign]
        json_data={"base_resp": {"status_code": 0}, "data": {"audio": _fake_audio_bytes().hex()}}
        if "GroupId=g-1" in url
        else {}
    )
    assert Path(mm.generate_speech("你好", file_path=str(tmp_path / "mm.mp3")) or "").exists()

    mm._session.post = lambda *_a, **_kw: _fake_response(  # type: ignore[method-assign]
        json_data={"base_resp": {"status_code": 1004, "status_msg": "bad key"}}
    )
    assert mm.generate_speech("fail", file_path=str(tmp_path / "mm_fail.mp3")) is None

    # Fish Audio Cloud supports both reference_id JSON and msgpack local cloning.
    fish_calls: list[dict[str, Any]] = []
    fish = FishAudioCloudAdapter(api_key="sk-fish", reference_id="ref-123")
    fish._session.post = lambda _url, headers=None, json=None, data=None, **_kw: (  # type: ignore[method-assign]
        fish_calls.append({"headers": dict(headers or {}), "json": json, "data": data}),
        _fake_response(content=wav_bytes),
    )[1]
    assert Path(fish.generate_speech("hi", file_path=str(tmp_path / "fish.wav"), voice_instruct="laugh") or "").exists()
    assert fish_calls[0]["json"]["text"] == "[laugh] hi"
    assert fish_calls[0]["json"]["reference_id"] == "ref-123"

    # ElevenLabs
    el_calls: list[tuple[str, dict[str, str], dict[str, Any]]] = []
    el = ElevenLabsTtsAdapter(api_key="sk-el", stability=0.8, similarity_boost=0.6)
    el._session.post = lambda url, headers=None, json=None, **_kw: (  # type: ignore[method-assign]
        el_calls.append((url, dict(headers or {}), dict(json or {}))),
        _fake_response(content=_fake_audio_bytes()),
    )[1]
    assert Path(el.generate_speech("hello", file_path=str(tmp_path / "el.mp3"), speed_factor=1.1) or "").exists()
    assert el_calls[0][1]["xi-api-key"] == "sk-el"
    assert el_calls[0][2]["voice_settings"]["speed"] == 1.1


def test_cloud_http_errors_and_atomic_audio_write(tmp_path: Path) -> None:
    with pytest.raises(AppError) as auth_err:
        post_tts_audio(
            "https://example.com/tts",
            provider="OpenAI",
            headers={},
            timeout=5.0,
            json_payload={},
            post_fn=lambda *_a, **_kw: _fake_response(status_code=401, content=b'{"error":{"message":"bad"}}'),
        )
    assert auth_err.value.error_code == "tts_auth_failed"

    with pytest.raises(AppError) as rate_err:
        post_tts_audio(
            "https://example.com/tts",
            provider="OpenAI",
            headers={},
            timeout=5.0,
            json_payload={},
            post_fn=lambda *_a, **_kw: _fake_response(status_code=429),
        )
    assert rate_err.value.error_code == "tts_rate_limited"

    def _raise_timeout(*_a, **_kw):
        raise requests.Timeout("timed out")

    with pytest.raises(AppError) as timeout_err:
        post_tts_audio(
            "https://example.com/tts",
            provider="OpenAI",
            headers={},
            timeout=5.0,
            json_payload={},
            post_fn=_raise_timeout,
        )
    assert timeout_err.value.error_code == "tts_timeout"

    with pytest.raises(AppError) as ssrf_err:
        download_tts_audio_bytes("http://169.254.169.254/latest.wav", provider="Qwen")
    assert ssrf_err.value.error_code == "tts_invalid_audio_url"

    with pytest.raises(RuntimeError, match="markup"):
        write_audio_bytes(b"<html>error</html>" + b" " * 80, str(tmp_path / "bad.mp3"), default_name="x.mp3")

    dest = tmp_path / "ok.mp3"
    written = write_audio_bytes(_fake_audio_bytes(), str(dest), default_name="x.mp3")
    assert Path(written).read_bytes() == _fake_audio_bytes()


def test_cloud_tts_config_migration_key_reuse_and_bridge_validation() -> None:
    migrated_sf = ApiConfig.model_validate({"tts_provider": "openai-speech"})
    assert migrated_sf.tts_provider == "siliconflow-tts"

    migrated_oai = ApiConfig.model_validate(
        {
            "tts_provider": "openai-speech",
            "tts_extra_configs": {
                "openai-speech": {"base_api_url": "https://api.openai.com/v1", "default_voice_id": "alloy"}
            },
        }
    )
    assert migrated_oai.tts_provider == "openai-tts"
    assert migrated_oai.tts_extra_configs["openai-tts"]["voice"] == "alloy"
    assert migrated_oai.tts_extra_configs["openai-tts"]["base_url"] == "https://api.openai.com/v1"

    api = ApiConfig(
        llm_provider="硅基流动",
        llm_api_key={"硅基流动": "sk-sf-from-llm", "Deepseek": "sk-ds"},
        llm_base_urls={"硅基流动": "https://custom.sf.example/v1"},
        llm_model={"硅基流动": "deepseek-ai/DeepSeek-V3"},
        tts_provider="siliconflow-tts",
        gpt_sovits_api_path="C:/should/not/pass/to/cloud",
        gpt_sovits_url="http://127.0.0.1:9880",
        tts_extra_configs={"siliconflow-tts": {"reuse_llm_key": True, "api_key": ""}},
    )
    kwargs = merge_tts_factory_kwargs(
        api,
        "siliconflow-tts",
        {
            "gpt_sovits_work_path": "C:/should/not/pass/to/cloud",
            "tts_server_url": "http://127.0.0.1:9880",
        },
    )
    assert kwargs["api_key"] == "sk-sf-from-llm"
    assert kwargs["base_url"] == "https://custom.sf.example/v1"
    assert "gpt_sovits_work_path" not in kwargs
    assert "tts_server_url" not in kwargs

    no_reuse = api.model_copy(
        update={"tts_extra_configs": {"siliconflow-tts": {"reuse_llm_key": False, "api_key": ""}}}
    )
    assert merge_tts_factory_kwargs(no_reuse, "siliconflow-tts", {}).get("api_key", "") == ""
    with pytest.raises(AppError) as missing_key_err:
        _validate_api_config_for_save(no_reuse)
    assert missing_key_err.value.error_code == "tts_cloud_api_key_required"

    # Reusing LLM key passes bridge validation cleanly without local work path.
    _validate_api_config_for_save(api)

    # Invalid base URL triggers structured AppError.
    bad_url = api.model_copy(
        update={
            "tts_extra_configs": {
                "siliconflow-tts": {"reuse_llm_key": True, "base_url": '"https://bad.example"'}
            }
        }
    )
    with pytest.raises(AppError) as bad_url_err:
        _validate_api_config_for_save(bad_url)
    assert bad_url_err.value.error_code == "tts_cloud_base_url_invalid"


def test_tts_manager_respects_adapter_extension_and_startup_reports_missing_key(tmp_path: Path) -> None:
    from contextlib import nullcontext
    from application.chat.runtime.startup import _initialize_tts

    class _Mp3Adapter:
        output_audio_extension = ".mp3"
        requires_ref_audio = False

        def generate_speech(self, text: str, file_path: str | None = None, **kwargs: Any) -> str | None:
            return file_path

    assert _adapter_audio_extension(_Mp3Adapter()) == ".mp3"
    assert _adapter_audio_extension(SimpleNamespace(output_audio_extension=".exe")) == ".wav"

    reports: list[dict[str, Any]] = []
    args = SimpleNamespace(tts="")
    init_service = SimpleNamespace(report=lambda **kw: reports.append(kw))
    cfg = SimpleNamespace(
        get_gpt_sovits_config=lambda: ("", "", "elevenlabs-tts"),
        merged_tts_factory_kwargs=lambda provider, base=None: {"api_key": ""},
    )
    runtime = SimpleNamespace(
        TTSAdapterFactory=SimpleNamespace(create_adapter=lambda **_kw: None),
        TTSManager=lambda **_kw: None,
    )
    result_mgr, adapter_name = _initialize_tts(
        args,
        cfg,
        init_service,
        runtime,
        phase=lambda _name: nullcontext(),
    )
    assert result_mgr is None
    assert adapter_name == "elevenlabs-tts"
    assert any(r.get("message_key") == "error.tts_cloud_api_key_required" for r in reports)


def test_cloud_tts_schemas_clean_labels_and_expose_tooltips() -> None:
    for adapter_cls in (
        OpenAITtsAdapter,
        SiliconFlowTtsAdapter,
        QwenTtsAdapter,
        MiniMaxTtsAdapter,
        MossTtsAdapter,
        ElevenLabsTtsAdapter,
        FishAudioCloudAdapter,
    ):
        schema = adapter_cls.get_config_schema()
        for field in schema.values():
            label = str(field.get("label") or "")
            assert "(" not in label
            assert "（" not in label
        assert "descriptionKey" in schema["request_timeout"]
    el_schema = ElevenLabsTtsAdapter.get_config_schema()
    assert el_schema["stability"].get("descriptionKey") == "api.tts.cloud.extra.stabilityDesc"
    assert el_schema["similarity_boost"].get("descriptionKey") == "api.tts.cloud.extra.similarityBoostDesc"


def test_per_adapter_local_tts_config_isolation_in_bridge(tmp_path: Path, monkeypatch) -> None:
    import application.perception.server_launcher as server_launcher

    monkeypatch.setattr(server_launcher, "switch_running_perception_model", lambda *_a, **_kw: None)
    gpts_dir = tmp_path / "gpt_sovits"
    genie_dir = tmp_path / "genie_tts"
    gpts_dir.mkdir()
    genie_dir.mkdir()

    initial_api = ApiConfig(llm_provider="Deepseek", llm_api_key={"Deepseek": "sk"}, llm_model={"Deepseek": "ds"})
    system_cfg = SimpleNamespace(
        model_dump=lambda mode="json": {},
        enable_realtime_perception=False,
        model_copy=lambda deep=True: SimpleNamespace(enable_realtime_perception=False),
    )

    class _CfgMgr:
        def __init__(self) -> None:
            self.config = SimpleNamespace(api_config=initial_api, system_config=system_cfg)

        def save_api_config(self) -> None:
            return None

    state = SimpleNamespace(
        project_root=tmp_path,
        app_root_dir="",
        config_manager=_CfgMgr(),
        vision_model_manager=SimpleNamespace(),
    )
    base_payload = initial_api.model_dump(mode="json")

    _save_api_config(
        state,  # type: ignore[arg-type]
        {
            **base_payload,
            "tts_provider": "gpt-sovits",
            "gpt_sovits_url": "http://127.0.0.1:19880",
            "gpt_sovits_api_path": str(gpts_dir),
        },
    )
    assert state.config_manager.config.api_config.tts_server_urls == {"gpt-sovits": "http://127.0.0.1:19880"}
    assert state.config_manager.config.api_config.tts_work_paths == {"gpt-sovits": str(gpts_dir)}

    _save_api_config(
        state,  # type: ignore[arg-type]
        {
            **state.config_manager.config.api_config.model_dump(mode="json"),
            "tts_provider": "genie-tts",
            "gpt_sovits_url": "http://127.0.0.1:29880",
            "gpt_sovits_api_path": str(genie_dir),
        },
    )
    assert state.config_manager.config.api_config.tts_server_urls["gpt-sovits"] == "http://127.0.0.1:19880"
    assert state.config_manager.config.api_config.tts_server_urls["genie-tts"] == "http://127.0.0.1:29880"
    assert state.config_manager.config.api_config.tts_work_paths["gpt-sovits"] == str(gpts_dir)
    assert state.config_manager.config.api_config.tts_work_paths["genie-tts"] == str(genie_dir)

    _save_api_config(
        state,  # type: ignore[arg-type]
        {
            **state.config_manager.config.api_config.model_dump(mode="json"),
            "tts_provider": "kaggle-gpt-sovits",
            "gpt_sovits_url": "https://kaggle.example",
            "gpt_sovits_api_path": "",
        },
    )
    assert state.config_manager.config.api_config.gpt_sovits_api_path == ""
    assert state.config_manager.config.api_config.tts_work_paths["gpt-sovits"] == str(gpts_dir)
    assert state.config_manager.config.api_config.tts_work_paths["genie-tts"] == str(genie_dir)

    _save_api_config(
        state,  # type: ignore[arg-type]
        {
            **state.config_manager.config.api_config.model_dump(mode="json"),
            "tts_provider": "siliconflow-tts",
            "gpt_sovits_url": "",
            "gpt_sovits_api_path": "",
            "tts_extra_configs": {"siliconflow-tts": {"api_key": "sk-sf", "reuse_llm_key": False}},
        },
    )
    assert resolve_active_tts_server_config(state.config_manager.config.api_config) == ("", "", "siliconflow-tts")
    assert state.config_manager.config.api_config.tts_server_urls["kaggle-gpt-sovits"] == "https://kaggle.example"

    # Switching back to gpt-sovits restores its saved URL and directory without leaking genie-tts or Kaggle.
    _save_api_config(
        state,  # type: ignore[arg-type]
        {
            **state.config_manager.config.api_config.model_dump(mode="json"),
            "tts_provider": "gpt-sovits",
            "gpt_sovits_url": "",
            "gpt_sovits_api_path": "",
        },
    )
    assert state.config_manager.config.api_config.gpt_sovits_url == "http://127.0.0.1:19880"
    assert state.config_manager.config.api_config.gpt_sovits_api_path == str(gpts_dir)
    assert resolve_active_tts_server_config(state.config_manager.config.api_config) == (
        "http://127.0.0.1:19880",
        str(gpts_dir),
        "gpt-sovits",
    )
    resp = _app_config_response(state, settings_only=True)  # type: ignore[arg-type]
    assert resp["api_config"]["gpt_sovits_url"] == "http://127.0.0.1:19880"
    assert resp["api_config"]["gpt_sovits_api_path"] == str(gpts_dir)
    assert resp["api_config"]["tts_server_urls"]["genie-tts"] == "http://127.0.0.1:29880"
    assert resp["api_config"]["tts_work_paths"]["genie-tts"] == str(genie_dir)


def test_canonical_ref_mime_dashscope_host_and_streaming_cap(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import mimetypes

    wav_file = tmp_path / "voice.wav"
    wav_file.write_bytes(_fake_audio_bytes(b"RIFF", 96))
    monkeypatch.setattr(mimetypes, "guess_type", lambda _name: ("audio/x-wav", None))
    uri = encode_ref_audio_data_uri(str(wav_file), {})
    assert uri is not None and uri.startswith("data:audio/wav;base64,")

    assert _resolve_dashscope_endpoint("https://dashscope.aliyuncs.com").endswith(
        "/api/v1/services/aigc/multimodal-generation/generation"
    )
    assert (
        _resolve_dashscope_endpoint("https://evil.example/proxy?target=dashscope.aliyuncs.com")
        == "https://evil.example/proxy?target=dashscope.aliyuncs.com"
    )

    closed = False
    seen_post_kwargs: list[dict[str, Any]] = []

    class _StreamingOverflowResp:
        status_code = 200
        ok = True
        headers = {"Content-Length": "100"}

        @property
        def content(self) -> bytes:
            raise AssertionError(".content must not be accessed when streaming via iter_content")

        def iter_content(self, chunk_size: int = 65536):
            yield b"a" * 600
            yield b"b" * 600

        def close(self) -> None:
            nonlocal closed
            closed = True

    def _fake_stream_post(_url: str, **kwargs: Any):
        seen_post_kwargs.append(kwargs)
        return _StreamingOverflowResp()

    with pytest.raises(AppError) as size_err:
        post_tts_audio(
            "https://example.com/tts",
            provider="OpenAI",
            headers={},
            timeout=5.0,
            json_payload={},
            post_fn=_fake_stream_post,
            max_bytes=1024,
        )
    assert size_err.value.error_code == "tts_audio_too_large"
    assert seen_post_kwargs[0].get("stream") is True
    assert closed is True


def test_keyless_loopback_openai_tts_allowed_in_validation_and_startup() -> None:
    from contextlib import nullcontext
    from application.chat.runtime.startup import _initialize_tts
    from config.providers.tts_cloud import cloud_tts_requires_api_key

    loopback_api = ApiConfig(
        llm_provider="Deepseek",
        llm_api_key={"Deepseek": "sk-ds"},
        llm_model={"Deepseek": "deepseek-chat"},
        tts_provider="openai-tts",
        tts_extra_configs={
            "openai-tts": {
                "reuse_llm_key": False,
                "api_key": "",
                "base_url": "http://127.0.0.1:8880/v1",
            }
        },
    )
    assert cloud_tts_requires_api_key(loopback_api, "openai-tts") is False
    _validate_api_config_for_save(loopback_api)

    hosted_api = loopback_api.model_copy(
        update={
            "tts_extra_configs": {
                "openai-tts": {
                    "reuse_llm_key": False,
                    "api_key": "",
                    "base_url": "https://api.openai.com/v1",
                }
            }
        }
    )
    assert cloud_tts_requires_api_key(hosted_api, "openai-tts") is True
    with pytest.raises(AppError) as err:
        _validate_api_config_for_save(hosted_api)
    assert err.value.error_code == "tts_cloud_api_key_required"

    created_adapters: list[dict[str, Any]] = []
    reports: list[dict[str, Any]] = []
    cfg = SimpleNamespace(
        config=SimpleNamespace(
            api_config=loopback_api,
            system_config=SimpleNamespace(voice_language="zh"),
        ),
        get_gpt_sovits_config=lambda: ("", "", "openai-tts"),
        merged_tts_factory_kwargs=lambda provider, base=None: merge_tts_factory_kwargs(
            loopback_api, provider, base or {}
        ),
    )

    class _FakeMgr:
        def __init__(self, **_kw: Any) -> None:
            self.adapter = None
            self.lang = ""

        def set_tts_adapter(self, adapter: Any) -> None:
            self.adapter = adapter

        def set_language(self, lang: str) -> None:
            self.lang = lang

    runtime = SimpleNamespace(
        TTSAdapterFactory=SimpleNamespace(
            create_adapter=lambda **kw: (created_adapters.append(kw), object())[1]
        ),
        TTSManager=_FakeMgr,
    )
    mgr, adapter_name = _initialize_tts(
        SimpleNamespace(tts=""),
        cfg,
        SimpleNamespace(report=lambda **kw: reports.append(kw)),
        runtime,
        phase=lambda _name: nullcontext(),
    )
    assert mgr is not None
    assert adapter_name == "openai-tts"
    assert created_adapters[0]["base_url"] == "http://127.0.0.1:8880/v1"
    assert not any(r.get("message_key") == "error.tts_cloud_api_key_required" for r in reports)
