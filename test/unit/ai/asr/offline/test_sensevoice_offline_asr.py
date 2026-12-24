"""Unit tests for ai.asr.offline (SenseVoice offline ASR, registry, prosody, decoding)."""

from __future__ import annotations

from pathlib import Path
import sys
from types import SimpleNamespace
import wave

import numpy as np
import pytest

from ai.asr.offline import (
    OfflineASRAdapter,
    OfflineASRResult,
    SenseVoiceOfflineASRAdapter,
    SenseVoiceOrtPrediction,
    VoiceProsody,
    analyze_audio_prosody,
    create_offline_asr_adapter,
    create_offline_asr_adapter_registry,
    decode_audio_to_16k_mono,
    get_offline_asr_adapter,
    get_offline_asr_adapter_registry,
    list_offline_asr_adapters,
    normalize_sensevoice_tag,
    probe_audio_duration,
    register_offline_asr_adapter,
    reset_cached_offline_asr_adapters,
)


def _write_pcm16_wav(
    path: Path,
    samples: np.ndarray,
    *,
    sample_rate: int = 16000,
    channels: int = 1,
) -> Path:
    clipped = np.clip(samples, -1.0, 1.0)
    pcm = (clipped * 32767.0).astype("<i2")
    if channels > 1:
        pcm = np.repeat(pcm[:, None], channels, axis=1).reshape(-1)
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(channels)
        handle.setsampwidth(2)
        handle.setframerate(sample_rate)
        handle.writeframes(pcm.tobytes())
    return path


def _sine_wave(
    seconds: float,
    *,
    freq: float = 220.0,
    rate: int = 16000,
    amp: float = 0.25,
) -> np.ndarray:
    n = int(round(seconds * rate))
    t = np.arange(n, dtype=np.float32) / float(rate)
    return (amp * np.sin(2.0 * np.pi * freq * t)).astype(np.float32)


def test_normalize_sensevoice_tag() -> None:
    assert normalize_sensevoice_tag("<|HAPPY|>") == "happy"
    assert normalize_sensevoice_tag("<|zh|>") == "zh"
    assert normalize_sensevoice_tag("<|Speech|>") == "speech"
    assert normalize_sensevoice_tag("<|EMO_UNKNOWN|>") == "unknown"
    assert normalize_sensevoice_tag("<|Event_UNK|>") == "unknown"


def test_probe_audio_duration_and_decode_resampling(tmp_path: Path) -> None:
    wav_3s = _write_pcm16_wav(tmp_path / "short.wav", _sine_wave(3.0))
    wav_6s = _write_pcm16_wav(tmp_path / "mid.wav", _sine_wave(6.0))
    wav_12s = _write_pcm16_wav(tmp_path / "long.wav", _sine_wave(12.0))
    stereo_48k = _write_pcm16_wav(
        tmp_path / "stereo48.wav",
        _sine_wave(4.0, freq=330.0, rate=48000),
        sample_rate=48000,
        channels=2,
    )

    assert probe_audio_duration(wav_3s) == pytest.approx(3.0, abs=0.02)
    assert probe_audio_duration(wav_6s) == pytest.approx(6.0, abs=0.02)
    assert probe_audio_duration(wav_12s) == pytest.approx(12.0, abs=0.02)
    assert probe_audio_duration(tmp_path / "missing.wav") is None

    mono, duration = decode_audio_to_16k_mono(stereo_48k)
    assert duration == pytest.approx(4.0, abs=0.02)
    assert mono.dtype == np.float32
    assert mono.size == pytest.approx(4 * 16000, abs=50)

    with pytest.raises(FileNotFoundError):
        decode_audio_to_16k_mono(tmp_path / "missing.wav")


def test_analyze_audio_prosody_detects_silence_clipping_and_pitch() -> None:
    silence = np.zeros(16000 * 3, dtype=np.float32)
    quiet_prosody = analyze_audio_prosody(silence)
    assert quiet_prosody.rms_dbfs < -42.0
    assert quiet_prosody.voiced_ratio < 0.2

    clipped = np.ones(16000 * 3, dtype=np.float32)
    clip_prosody = analyze_audio_prosody(clipped)
    assert clip_prosody.clip_ratio > 0.5

    # Padded speech-like burst at 220Hz with 0.3s quiet edges
    pad = np.zeros(int(16000 * 0.3), dtype=np.float32)
    tone = _sine_wave(3.0, freq=220.0, amp=0.25)
    speech_like = np.concatenate([pad, tone, pad])
    prosody = analyze_audio_prosody(speech_like)
    assert isinstance(prosody, VoiceProsody)
    assert prosody.duration_seconds == pytest.approx(3.6, abs=0.05)
    assert prosody.rms_dbfs > -25.0
    assert prosody.voiced_ratio > 0.7
    assert prosody.edge_rms_dbfs <= prosody.rms_dbfs - 8.0
    assert prosody.pitch_hz_median is not None
    assert 208.0 <= prosody.pitch_hz_median <= 232.0
    assert "f0=" in prosody.summary()


def test_sensevoice_offline_adapter_contract_and_schema() -> None:
    assert issubclass(SenseVoiceOfflineASRAdapter, OfflineASRAdapter)
    schema = SenseVoiceOfflineASRAdapter.get_config_schema()
    assert schema["num_threads"]["type"] == "int"
    assert schema["num_threads"]["default"] == 2
    assert schema["use_itn"]["type"] == "bool"
    assert schema["use_itn"]["default"] is True


def test_offline_asr_registry_discovery_normalization_and_creation() -> None:
    registry = create_offline_asr_adapter_registry(include_builtins=True)
    assert "sensevoice" in registry
    assert registry.normalize_key("sense-voice") == "sensevoice"
    assert registry.normalize_key("sense_voice") == "sensevoice"

    entries = list_offline_asr_adapters(registry=registry)
    assert any(entry.key == "sensevoice" and entry.label == "SenseVoice" for entry in entries)

    adapter = create_offline_asr_adapter(
        "sense-voice",
        registry=registry,
        num_threads=3,
        use_itn=False,
    )
    assert isinstance(adapter, SenseVoiceOfflineASRAdapter)
    assert adapter._num_threads == 3
    assert adapter._use_itn is False

    with pytest.raises(ValueError, match="Unsupported OfflineASR adapter"):
        create_offline_asr_adapter("missing-provider", registry=registry)


def test_get_offline_asr_adapter_caches_and_refreshes_on_override() -> None:
    registry = get_offline_asr_adapter_registry()

    class _CustomOfflineAdapter(OfflineASRAdapter):
        def transcribe_samples(
            self,
            samples_16k,
            *,
            duration_seconds: float | None = None,
            language: str = "auto",
        ) -> OfflineASRResult:
            return OfflineASRResult(transcript="custom")

        def transcribe_file(self, path: str | Path, *, language: str = "auto") -> OfflineASRResult:
            return OfflineASRResult(transcript=f"file:{path}")

    try:
        registry.reset_for_tests()
        reset_cached_offline_asr_adapters()

        cb_first = lambda **_kw: None
        cb_second = lambda **_kw: None
        first = get_offline_asr_adapter("sensevoice", update_task=cb_first)
        second = get_offline_asr_adapter("sense-voice", update_task=cb_second)
        assert isinstance(first, SenseVoiceOfflineASRAdapter)
        assert first is second
        assert first._update_task is cb_second

        register_offline_asr_adapter("sensevoice", _CustomOfflineAdapter)
        overridden = get_offline_asr_adapter("sensevoice")
        assert isinstance(overridden, _CustomOfflineAdapter)
        assert overridden is not first

        registry.reset_for_tests()
        reset_cached_offline_asr_adapters()
        restored = get_offline_asr_adapter("sensevoice")
        assert isinstance(restored, SenseVoiceOfflineASRAdapter)
        assert restored is not overridden
    finally:
        registry.reset_for_tests()
        reset_cached_offline_asr_adapters()


def test_sensevoice_offline_adapter_with_mock_ort_runner(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    model_dir = tmp_path / "sensevoice"
    model_dir.mkdir()
    (model_dir / "model.int8.onnx").write_bytes(b"fake-onnx")
    (model_dir / "tokens.txt").write_text("<|happy|> 1\n", encoding="utf-8")

    class _FakeOrtRunner:
        def __init__(self, model_path: Path, tokens_path: Path, *, num_threads: int = 2) -> None:
            self.model_path = model_path
            self.tokens_path = tokens_path
            self.num_threads = num_threads

        def infer(self, samples_16k: np.ndarray, *, language: str = "auto", use_itn: bool = True):
            assert samples_16k.dtype == np.float32
            assert use_itn is True
            return SenseVoiceOrtPrediction(
                transcript="Hello world!",
                language="en" if language == "auto" else language,
                emotion="happy",
                emotion_confidence=0.89,
                emotion_scores={"happy": 0.89, "neutral": 0.11},
                audio_event="speech",
            )

    monkeypatch.setattr("ai.asr.offline.sensevoice_ort.SenseVoiceOrtRunner", _FakeOrtRunner)
    # Force ORT-only path even if sherpa_onnx is installed in the test env
    monkeypatch.setitem(
        sys.modules,
        "sherpa_onnx",
        SimpleNamespace(
            OfflineRecognizer=SimpleNamespace(
                from_sense_voice=lambda **_kw: (_ for _ in ()).throw(ImportError("forced ORT"))
            )
        ),
    )

    adapter = SenseVoiceOfflineASRAdapter(model_dir=model_dir, num_threads=1)
    assert isinstance(adapter, OfflineASRAdapter)

    wav_path = _write_pcm16_wav(tmp_path / "sample.wav", _sine_wave(4.5, freq=220.0))
    file_result = adapter.transcribe_file(wav_path)
    assert isinstance(file_result, OfflineASRResult)
    assert file_result.transcript == "Hello world!"
    assert file_result.language == "en"
    assert file_result.emotion == "happy"
    assert file_result.emotion_confidence == pytest.approx(0.89)
    assert file_result.emotion_scores == {"happy": 0.89, "neutral": 0.11}
    assert file_result.audio_event == "speech"
    assert file_result.duration_seconds == pytest.approx(4.5, abs=0.05)
    assert file_result.prosody is not None

    samples_result = adapter.transcribe_samples(
        _sine_wave(2.0, freq=220.0),
        language="ja",
    )
    assert samples_result.language == "ja"
    assert samples_result.duration_seconds == pytest.approx(2.0, abs=0.05)


def test_sensevoice_offline_adapter_combined_sherpa_and_ort_paths(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    model_dir = tmp_path / "sensevoice"
    model_dir.mkdir()
    (model_dir / "model.int8.onnx").write_bytes(b"fake-onnx")
    (model_dir / "tokens.txt").write_text("<|happy|> 1\n", encoding="utf-8")

    class _FakeOrtRunner:
        def __init__(self, model_path: Path, tokens_path: Path, *, num_threads: int = 2) -> None:
            pass

        def infer(self, samples_16k: np.ndarray, *, language: str = "auto", use_itn: bool = False):
            assert use_itn is False
            return SenseVoiceOrtPrediction(
                transcript="fallback text",
                language="zh",
                emotion="sad",
                emotion_confidence=0.77,
                emotion_scores={"happy": 0.88, "sad": 0.77},
                audio_event="laughter",
            )

    sherpa_results = [
        SimpleNamespace(text="你好！", lang="<|zh|>", emotion="<|HAPPY|>", event="<|Speech|>"),
        SimpleNamespace(text="", lang="", emotion="", event=""),
    ]

    class _FakeRecognizer:
        def create_stream(self):
            return SimpleNamespace(result=sherpa_results.pop(0), accept_waveform=lambda *_a: None)

        def decode_stream(self, _stream) -> None:
            return None

    monkeypatch.setattr("ai.asr.offline.sensevoice_ort.SenseVoiceOrtRunner", _FakeOrtRunner)
    monkeypatch.setitem(
        sys.modules,
        "sherpa_onnx",
        SimpleNamespace(
            OfflineRecognizer=SimpleNamespace(
                from_sense_voice=lambda **_kw: _FakeRecognizer(),
            )
        ),
    )

    adapter = SenseVoiceOfflineASRAdapter(model_dir=model_dir, num_threads=2, use_itn=False)
    samples = _sine_wave(3.0, freq=220.0)

    primary = adapter.transcribe_samples(samples, duration_seconds=3.0)
    assert primary.transcript == "你好！"
    assert primary.language == "zh"
    assert primary.emotion == "happy"
    assert primary.audio_event == "speech"
    assert primary.emotion_confidence == pytest.approx(0.88)
    assert primary.emotion_scores == {"happy": 0.88, "sad": 0.77}

    fallback = adapter.transcribe_samples(samples, duration_seconds=3.0)
    assert fallback.transcript == "fallback text"
    assert fallback.language == "zh"
    assert fallback.emotion == "sad"
    assert fallback.audio_event == "laughter"
    assert fallback.emotion_confidence == pytest.approx(0.77)
