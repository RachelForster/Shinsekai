"""Unit tests for application.ai_gateway capability inspection and use cases."""

from __future__ import annotations

import io
from types import SimpleNamespace
import wave

import pytest

from application.ai_gateway import (
    MAX_ASR_AUDIO_BYTES,
    MAX_VISION_IMAGE_BYTES,
    complete_gateway_llm,
    describe_gateway_vision,
    generate_gateway_t2i,
    inspect_ai_capabilities,
    reset_gateway_tts_cache,
    stream_gateway_llm,
    synthesize_gateway_tts,
    transcribe_gateway_asr,
)
from sdk.adapters.asr import OfflineASRResult, VoiceProsody
from sdk.adapters.llm import LLMAdapter
from sdk.adapters.llm_response import ResponseDelta
from sdk.exception import AppError


@pytest.fixture(autouse=True)
def _cleanup_gateway_tts_cache():
    reset_gateway_tts_cache()
    yield
    reset_gateway_tts_cache()


def _make_wav_bytes(*, frames: int = 800, rate: int = 8000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes(b"\x01\x00" * frames)
    return buf.getvalue()


class _FakeConfig:
    def __init__(
        self,
        *,
        llm_provider: str = "Deepseek",
        llm_model: str = "deepseek-chat",
        llm_key: str = "sk-secret-llm-key",
        tts_provider: str = "gpt-sovits",
        tts_url: str = "http://127.0.0.1:9880/",
        tts_key: str = "",
        t2i_provider: str = "comfyui",
        t2i_key: str = "",
        vision_provider: str = "auto",
        characters: list | None = None,
    ) -> None:
        self._llm = (llm_provider, llm_model, "https://api.example.test/v1", llm_key)
        self._tts = (tts_url, "", tts_provider)
        self._tts_key = tts_key
        self._t2i_key = t2i_key
        self.config = SimpleNamespace(
            api_config=SimpleNamespace(
                temperature=0.65,
                vision_provider=vision_provider,
                t2i_provider=t2i_provider,
                t2i_work_path="",
                t2i_api_url="http://127.0.0.1:8188",
                t2i_default_workflow_path="",
                t2i_prompt_node_id="6",
                t2i_output_node_id="17",
            ),
            system_config=SimpleNamespace(voice_language="ja", ui_language="zh_CN"),
            characters=list(characters or []),
        )

    def get_llm_api_config(self):
        return self._llm

    def merged_llm_factory_kwargs(self, _provider: str, base_kwargs: dict) -> dict:
        return dict(base_kwargs)

    def get_gpt_sovits_config(self):
        return self._tts

    def merged_tts_factory_kwargs(self, _provider: str, base_kwargs: dict) -> dict:
        out = dict(base_kwargs)
        if self._tts_key:
            out["api_key"] = self._tts_key
        return out

    def merged_t2i_factory_kwargs(self, _provider: str, base_kwargs: dict) -> dict:
        out = dict(base_kwargs)
        if self._t2i_key:
            out["api_key"] = self._t2i_key
        return out


class _FakeLLMAdapter(LLMAdapter):
    supported_chat_params = frozenset({"temperature", "max_tokens"})

    def __init__(self, *, native_vision: bool = False, **kwargs) -> None:
        super().__init__(**kwargs)
        self.model = str(kwargs.get("model") or "")
        self._native_vision = native_vision
        self.calls: list[dict] = []
        self.closed = False

    @property
    def supports_native_vision(self) -> bool:
        return self._native_vision

    def chat(
        self,
        messages: list,
        stream: bool = False,
        response_format: dict | None = None,
        **kwargs,
    ):
        self.calls.append(
            {
                "messages": messages,
                "stream": stream,
                "response_format": response_format,
                "kwargs": dict(kwargs),
            }
        )
        if stream:
            adapter_ref = self

            class _StreamIter:
                def __init__(self):
                    self._items = iter(
                        (
                            ResponseDelta(reasoning="think "),
                            ResponseDelta(content="Hello "),
                            ResponseDelta(content="world"),
                        )
                    )

                def __iter__(self):
                    return self

                def __next__(self):
                    return next(self._items)

                def close(self):
                    adapter_ref.closed = True

            return _StreamIter()

        return SimpleNamespace(
            choices=[
                SimpleNamespace(
                    message=SimpleNamespace(
                        content="Reply text",
                        reasoning_content="Thought steps",
                    )
                )
            ]
        )


def test_inspect_ai_capabilities_never_leaks_secrets() -> None:
    cfg = _FakeConfig(llm_key="sk-top-secret-123", tts_provider="siliconflow-tts", tts_key="sf-secret-999")
    caps = inspect_ai_capabilities(cfg)

    serialized = repr(caps)
    assert "sk-top-secret-123" not in serialized
    assert "sf-secret-999" not in serialized
    assert "api.example.test" not in serialized
    assert caps["version"] == 1
    assert caps["llm"]["available"] is True
    assert caps["llm"]["provider"] == "Deepseek"
    assert caps["tts"]["available"] is True
    assert caps["tts"]["isCloud"] is True
    assert caps["tts"]["requiresRefAudio"] is False
    assert caps["vision"]["streamingAvailable"] == caps["vision"]["available"]
    assert "multipart/x-mixed-replace" in caps["vision"]["streamingFormats"]
    assert caps["asr"]["defaultProvider"] == "sensevoice"
    assert "sensevoice" in caps["asr"]["providers"]
    assert caps["asr"]["streamingAvailable"] is True
    assert caps["asr"]["streamingSampleRate"] == 16000
    assert caps["asr"]["streamingEncoding"] == "pcm_s16le"


def test_gateway_llm_complete_and_stream_preserve_reasoning_and_default_text() -> None:
    cfg = _FakeConfig()
    created: list[_FakeLLMAdapter] = []

    class _Factory:
        @staticmethod
        def create_adapter(**kwargs):
            inst = _FakeLLMAdapter(**kwargs)
            created.append(inst)
            return inst

    result = complete_gateway_llm(
        config=cfg,
        messages=[{"role": "user", "content": "hi"}],
        model="shinsekai-host",
        adapter_factory=_Factory,
    )
    assert result.content == "Reply text"
    assert result.reasoning == "Thought steps"
    assert result.model == "deepseek-chat"
    assert result.provider == "Deepseek"
    assert created[0].calls[0]["response_format"] == {"type": "text"}

    provider, model, deltas = stream_gateway_llm(
        config=cfg,
        messages=[{"role": "user", "content": "hi"}],
        model="gpt-override",
        extra_params={"response_format": {"type": "json_object"}},
        adapter_factory=_Factory,
    )
    assert provider == "Deepseek"
    assert model == "gpt-override"
    collected = list(deltas)
    assert [d.reasoning for d in collected if d.reasoning] == ["think "]
    assert [d.content for d in collected if d.content] == ["Hello ", "world"]
    assert created[1].calls[0]["response_format"] == {"type": "json_object"}
    assert created[1].closed is True


def test_gateway_llm_validation_and_unconfigured_errors() -> None:
    with pytest.raises(AppError) as bad_msg:
        complete_gateway_llm(config=_FakeConfig(), messages=[])
    assert bad_msg.value.http_status == 400

    with pytest.raises(AppError) as no_llm:
        complete_gateway_llm(config=_FakeConfig(llm_provider=""), messages=[{"role": "user", "content": "hi"}])
    assert no_llm.value.http_status == 503


def test_gateway_tts_synthesizes_character_and_concatenates_wav(tmp_path) -> None:
    ref_wav = tmp_path / "data" / "ref.wav"
    ref_wav.parent.mkdir(parents=True)
    ref_wav.write_bytes(_make_wav_bytes(frames=200))

    char = SimpleNamespace(
        id="char-alice",
        name="Alice",
        refer_audio_path="data/ref.wav",
        prompt_text="hello",
        prompt_lang="en",
        gpt_model_path="",
        sovits_model_path="",
        speech_speed=1.0,
        voice_references=[],
    )
    cfg = _FakeConfig(characters=[char], tts_provider="gpt-sovits")
    wav_segment = _make_wav_bytes(frames=400, rate=8000)

    class _FakeTTSAdapter:
        requires_ref_audio = True
        supports_voice_instruction = False
        output_audio_extension = ".wav"

        def wait_until_ready(self, timeout_seconds=None):
            return None

        def switch_model(self, model_info):
            return None

        def generate_speech(self, text, file_path=None, **kwargs):
            with open(file_path, "wb") as handle:
                handle.write(wav_segment)
            return file_path

    class _Factory:
        @staticmethod
        def create_adapter(adapter_name: str, **kwargs):
            return _FakeTTSAdapter()

    res = synthesize_gateway_tts(
        config=cfg,
        text="First line. Second line.",
        character_id="char-alice",
        output_format="wav",
        project_root=tmp_path,
        adapter_factory=_Factory,
    )
    assert res.mime_type == "audio/wav"
    assert res.character_name == "Alice"
    assert res.provider == "gpt-sovits"
    assert res.duration_seconds is not None and res.duration_seconds > 0
    assert list((tmp_path / "data" / "cache" / "audio_gateway").iterdir()) == []

    with pytest.raises(AppError) as missing_char:
        synthesize_gateway_tts(
            config=cfg,
            text="hi",
            character_name="Nobody",
            project_root=tmp_path,
            adapter_factory=_Factory,
        )
    assert missing_char.value.http_status == 404

    with pytest.raises(AppError) as missing_ref:
        synthesize_gateway_tts(
            config=cfg,
            text="hi",
            project_root=tmp_path,
            adapter_factory=_Factory,
        )
    assert missing_ref.value.http_status == 400


def test_gateway_vision_native_and_fallback_and_validation() -> None:
    png_bytes = b"\x89PNG\r\n\x1a\n" + b"payload"
    cfg = _FakeConfig(vision_provider="auto")

    class _NativeFactory:
        @staticmethod
        def create_adapter(**kwargs):
            return _FakeLLMAdapter(native_vision=True, **kwargs)

    native_res = describe_gateway_vision(
        config=cfg,
        image_bytes=png_bytes,
        prompt="What is this?",
        llm_adapter_factory=_NativeFactory,
    )
    assert native_res.mode == "native"
    assert native_res.description == "Reply text"

    class _FakeVisionMgr:
        provider = "moondream"

        def describe(self, image_bytes: bytes, prompt: str) -> str:
            return f"Seen {len(image_bytes)} bytes for {prompt}"

    fallback_res = describe_gateway_vision(
        config=_FakeConfig(vision_provider="moondream"),
        image_bytes=png_bytes,
        vision_manager_factory=lambda _p, _cfg: _FakeVisionMgr(),
    )
    assert fallback_res.mode == "fallback"
    assert "Seen" in fallback_res.description

    with pytest.raises(AppError) as too_big:
        describe_gateway_vision(
            config=cfg,
            image_bytes=b"x" * (MAX_VISION_IMAGE_BYTES + 1),
        )
    assert too_big.value.http_status == 413


def test_gateway_asr_transcribe_and_validation() -> None:
    wav_bytes = _make_wav_bytes()

    class _FakeASR:
        def transcribe_file(self, path, *, language: str = "auto"):
            assert path.is_file()
            return OfflineASRResult(
                transcript="你好世界",
                language="zh",
                emotion="HAPPY",
                emotion_confidence=0.88,
                emotion_scores={"HAPPY": 0.88},
                audio_event="Speech",
                duration_seconds=1.25,
                prosody=VoiceProsody(
                    duration_seconds=1.25,
                    rms_dbfs=-19.0,
                    peak=0.5,
                    clip_ratio=0.0,
                    voiced_ratio=0.8,
                    edge_rms_dbfs=-50.0,
                    pitch_hz_median=200.0,
                    pitch_hz_std=20.0,
                    energy_dynamic_range_db=14.0,
                ),
            )

    res = transcribe_gateway_asr(
        audio_bytes=wav_bytes,
        filename="mic.webm",
        language="zh",
        adapter_getter=lambda _provider: _FakeASR(),
    )
    payload = res.to_dict()
    assert payload["transcript"] == "你好世界"
    assert payload["emotion"] == "HAPPY"
    assert payload["prosody"]["pitchHzMedian"] == 200.0

    no_prosody = transcribe_gateway_asr(
        audio_bytes=wav_bytes,
        include_prosody=False,
        adapter_getter=lambda _provider: _FakeASR(),
    )
    assert "prosody" not in no_prosody.to_dict()

    with pytest.raises(AppError) as unknown_asr:
        transcribe_gateway_asr(audio_bytes=wav_bytes, provider="nonexistent-asr")
    assert unknown_asr.value.http_status == 400

    with pytest.raises(AppError) as big_asr:
        transcribe_gateway_asr(audio_bytes=b"a" * (MAX_ASR_AUDIO_BYTES + 1))
    assert big_asr.value.http_status == 413


def test_gateway_t2i_generates_bytes_and_validates(tmp_path) -> None:
    png_bytes = b"\x89PNG\r\n\x1a\n" + b"imgdata"
    captured: dict = {}

    class _FakeT2IAdapter:
        supports_reference_images = True

        def generate_image(self, prompt: str, file_path: str | None = None, **kwargs):
            captured["prompt"] = prompt
            captured["kwargs"] = dict(kwargs)
            assert kwargs.get("reference_image_path")
            with open(file_path, "wb") as handle:
                handle.write(png_bytes)
            return file_path

    class _Factory:
        @staticmethod
        def create_adapter(adapter_name: str, **kwargs):
            captured["adapter_name"] = adapter_name
            return _FakeT2IAdapter()

    cfg = _FakeConfig(t2i_provider="comfyui")
    result = generate_gateway_t2i(
        config=cfg,
        prompt="a cozy study desk",
        negative_prompt="blurry",
        width=512,
        height=512,
        steps=20,
        seed=42,
        reference_image_bytes=png_bytes,
        project_root=tmp_path,
        adapter_factory=_Factory,
    )
    assert result.image_bytes == png_bytes
    assert result.mime_type == "image/png"
    assert result.provider == "comfyui"
    assert captured["kwargs"]["seed"] == 42

    with pytest.raises(AppError) as missing_key:
        generate_gateway_t2i(
            config=_FakeConfig(t2i_provider="siliconflow", t2i_key=""),
            prompt="sunset",
            project_root=tmp_path,
            adapter_factory=_Factory,
        )
    assert missing_key.value.http_status == 503
