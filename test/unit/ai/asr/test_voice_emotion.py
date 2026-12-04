"""Unit tests for ONNX speech emotion, prosody extraction, and audio decoding."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
import wave

import numpy as np
import pytest

from ai.asr.sensevoice_ort import SenseVoiceOrtPrediction
from ai.asr.voice_emotion import (
    SenseVoiceEmotionAnalyzer,
    analyze_audio_prosody,
    decode_audio_to_16k_mono,
    normalize_sensevoice_tag,
    probe_audio_duration,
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


def _sine_wave(seconds: float, *, freq: float = 220.0, rate: int = 16000, amp: float = 0.25) -> np.ndarray:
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
    assert prosody.duration_seconds == pytest.approx(3.6, abs=0.05)
    assert prosody.rms_dbfs > -25.0
    assert prosody.voiced_ratio > 0.7
    assert prosody.edge_rms_dbfs <= prosody.rms_dbfs - 8.0
    assert prosody.pitch_hz_median is not None
    assert 208.0 <= prosody.pitch_hz_median <= 232.0
    assert "f0=" in prosody.summary()


def test_sensevoice_emotion_analyzer_with_mock_ort_runner(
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

    monkeypatch.setattr("ai.asr.sensevoice_ort.SenseVoiceOrtRunner", _FakeOrtRunner)
    wav_path = _write_pcm16_wav(tmp_path / "sample.wav", _sine_wave(4.5, freq=220.0))

    analyzer = SenseVoiceEmotionAnalyzer(model_dir=model_dir, num_threads=1)
    # Bypass optional sherpa_onnx if installed so ORT path is deterministically tested
    monkeypatch.setitem(__import__("sys").modules, "sherpa_onnx", SimpleNamespace(OfflineRecognizer=SimpleNamespace(from_sense_voice=lambda **_kw: (_ for _ in ()).throw(ImportError("forced ORT")))))
    result = analyzer.analyze_file(wav_path)

    assert result.transcript == "Hello world!"
    assert result.language == "en"
    assert result.emotion == "happy"
    assert result.emotion_confidence == pytest.approx(0.89)
    assert result.emotion_scores == {"happy": 0.89, "neutral": 0.11}
    assert result.audio_event == "speech"
    assert result.duration_seconds == pytest.approx(4.5, abs=0.05)
    assert result.prosody is not None
