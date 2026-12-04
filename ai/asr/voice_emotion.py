"""Local ONNX speech emotion, acoustic prosody, and ASR analysis."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
import math
from pathlib import Path
import threading
from typing import Any
import wave

AUDIO_EXTENSIONS = frozenset({".flac", ".m4a", ".mp3", ".ogg", ".opus", ".wav"})
TARGET_SAMPLE_RATE = 16_000

TaskUpdate = Callable[..., None]

_ANALYZER_LOCK = threading.Lock()
_ANALYZER_SINGLETON: SenseVoiceEmotionAnalyzer | None = None


@dataclass(frozen=True, slots=True)
class VoiceProsody:
    """Compact acoustic prosody summary extracted from 16kHz mono waveform."""

    duration_seconds: float
    rms_dbfs: float
    peak: float
    clip_ratio: float
    voiced_ratio: float
    edge_rms_dbfs: float
    pitch_hz_median: float | None = None
    pitch_hz_std: float | None = None
    energy_dynamic_range_db: float = 0.0

    def summary(self) -> str:
        parts = [
            f"duration={self.duration_seconds:.2f}s",
            f"rms={self.rms_dbfs:.1f}dBFS",
            f"voiced={self.voiced_ratio:.0%}",
            f"dynamic_range={self.energy_dynamic_range_db:.1f}dB",
        ]
        if self.pitch_hz_median is not None:
            pitch_std = self.pitch_hz_std or 0.0
            parts.append(f"f0={self.pitch_hz_median:.0f}Hz(std={pitch_std:.0f}Hz)")
        return ", ".join(parts)


@dataclass(frozen=True, slots=True)
class VoiceEmotionAnalysis:
    """Combined ONNX speech emotion + ASR + acoustic prosody analysis for one clip."""

    transcript: str
    language: str
    emotion: str
    emotion_confidence: float
    emotion_scores: dict[str, float] = field(default_factory=dict)
    audio_event: str = ""
    duration_seconds: float = 0.0
    prosody: VoiceProsody | None = None


def normalize_sensevoice_tag(raw: str | None) -> str:
    """Normalize SenseVoice ``<|HAPPY|>`` / ``<|zh|>`` / ``<|Speech|>`` tags."""
    text = str(raw or "").strip()
    if text.startswith("<|") and text.endswith("|>"):
        text = text[2:-2]
    text = text.strip().lower()
    if text in {"emo_unknown", "event_unk"}:
        return "unknown"
    return text


def probe_audio_duration(path: str | Path) -> float | None:
    """Read audio duration in seconds without loading full PCM buffers when possible."""
    audio_path = Path(path)
    if not audio_path.is_file():
        return None
    if audio_path.suffix.lower() == ".wav":
        try:
            with wave.open(str(audio_path), "rb") as handle:
                rate = handle.getframerate()
                frames = handle.getnframes()
                if rate > 0 and frames > 0:
                    return round(float(frames) / float(rate), 3)
        except (OSError, wave.Error, EOFError):
            pass
    try:
        import av

        with av.open(str(audio_path)) as container:
            if container.duration is not None and container.duration > 0:
                return round(float(container.duration) / 1_000_000.0, 3)
            for stream in container.streams.audio:
                if stream.duration and stream.time_base:
                    return round(float(stream.duration * stream.time_base), 3)
    except Exception:
        return None
    return None


def _pcm_bytes_to_float32(np: Any, raw: bytes, sampwidth: int, channels: int) -> Any | None:
    if not raw or channels <= 0:
        return None
    if sampwidth == 1:
        samples = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    elif sampwidth == 2:
        samples = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    elif sampwidth == 3:
        usable = (len(raw) // 3) * 3
        if usable == 0:
            return None
        triplets = np.frombuffer(raw[:usable], dtype=np.uint8).reshape(-1, 3)
        signed = (
            triplets[:, 0].astype(np.int32)
            | (triplets[:, 1].astype(np.int32) << 8)
            | (triplets[:, 2].astype(np.int8).astype(np.int32) << 16)
        )
        samples = signed.astype(np.float32) / 8388608.0
    elif sampwidth == 4:
        samples = np.frombuffer(raw, dtype="<i4").astype(np.float32) / 2147483648.0
    else:
        return None
    if channels > 1:
        usable = (samples.size // channels) * channels
        if usable == 0:
            return None
        samples = samples[:usable].reshape(-1, channels).mean(axis=1)
    return samples


def _resample_linear(np: Any, samples: Any, src_rate: int, dst_rate: int) -> Any:
    if src_rate == dst_rate or samples.size == 0:
        return samples
    dst_len = max(1, int(round(samples.size * float(dst_rate) / float(src_rate))))
    src_x = np.linspace(0.0, 1.0, num=samples.size, endpoint=False)
    dst_x = np.linspace(0.0, 1.0, num=dst_len, endpoint=False)
    return np.interp(dst_x, src_x, samples).astype(np.float32)


def decode_audio_to_16k_mono(path: str | Path) -> tuple[Any, float]:
    """Decode any supported audio clip to a 16kHz mono float32 array and duration."""
    import numpy as np

    audio_path = Path(path)
    if not audio_path.is_file():
        raise FileNotFoundError(f"Audio file not found: {audio_path}")

    if audio_path.suffix.lower() == ".wav":
        try:
            with wave.open(str(audio_path), "rb") as handle:
                channels = handle.getnchannels()
                sampwidth = handle.getsampwidth()
                rate = handle.getframerate()
                nframes = handle.getnframes()
                if rate > 0 and nframes > 0:
                    raw = handle.readframes(nframes)
                    mono = _pcm_bytes_to_float32(np, raw, sampwidth, channels)
                    if mono is not None and mono.size > 0:
                        duration = float(mono.size) / float(rate)
                        return _resample_linear(np, mono, rate, TARGET_SAMPLE_RATE), duration
        except (OSError, wave.Error, EOFError):
            pass

    import av

    chunks: list[Any] = []
    resampler = av.AudioResampler(format="flt", layout="mono", rate=TARGET_SAMPLE_RATE)
    with av.open(str(audio_path)) as container:
        if not container.streams.audio:
            raise ValueError(f"No audio stream found in {audio_path}")
        for frame in container.decode(audio=0):
            for out_frame in resampler.resample(frame):
                arr = out_frame.to_ndarray().reshape(-1).astype(np.float32)
                if arr.size:
                    chunks.append(arr)
        for out_frame in resampler.resample(None):
            arr = out_frame.to_ndarray().reshape(-1).astype(np.float32)
            if arr.size:
                chunks.append(arr)

    if not chunks:
        raise ValueError(f"Decoded empty audio from {audio_path}")
    mono_16k = np.concatenate(chunks)
    return mono_16k, float(mono_16k.size) / float(TARGET_SAMPLE_RATE)


def analyze_audio_prosody(samples_16k: Any, sample_rate: int = TARGET_SAMPLE_RATE) -> VoiceProsody:
    """Measure loudness, clipping, active speech, dynamic range, and F0 pitch statistics."""
    import numpy as np

    mono = np.asarray(samples_16k, dtype=np.float32).reshape(-1)
    if mono.size == 0 or sample_rate <= 0:
        return VoiceProsody(0.0, -100.0, 0.0, 0.0, 0.0, -100.0)

    duration = float(mono.size) / float(sample_rate)
    abs_samples = np.abs(mono)
    peak = float(np.max(abs_samples))
    rms = float(np.sqrt(np.mean(np.square(mono, dtype=np.float64))))
    rms_dbfs = 20.0 * math.log10(max(rms, 1e-7))
    clip_ratio = float(np.mean(abs_samples >= 0.995))

    frame_len = max(1, int(sample_rate * 0.02))
    usable = (mono.size // frame_len) * frame_len
    if usable >= frame_len:
        framed = mono[:usable].reshape(-1, frame_len)
        frame_rms = np.sqrt(np.mean(np.square(framed, dtype=np.float64), axis=1))
        frame_dbfs = 20.0 * np.log10(np.maximum(frame_rms, 1e-7))
        threshold_db = max(-45.0, rms_dbfs - 18.0)
        voiced_mask = frame_dbfs > threshold_db
        voiced_ratio = float(np.mean(voiced_mask))
        active_db = frame_dbfs[voiced_mask] if np.any(voiced_mask) else frame_dbfs
        energy_dynamic_range_db = float(
            np.percentile(active_db, 90) - np.percentile(active_db, 10)
        )
    else:
        voiced_ratio = 1.0 if rms_dbfs > -42.0 else 0.0
        energy_dynamic_range_db = 0.0

    edge_len = min(max(1, int(sample_rate * 0.04)), mono.size // 4 or 1)
    head_rms = float(np.sqrt(np.mean(np.square(mono[:edge_len], dtype=np.float64))))
    tail_rms = float(np.sqrt(np.mean(np.square(mono[-edge_len:], dtype=np.float64))))
    edge_rms_dbfs = 20.0 * math.log10(max(head_rms, tail_rms, 1e-7))

    pitch_median, pitch_std = _estimate_pitch_stats(np, mono, sample_rate)
    return VoiceProsody(
        duration_seconds=round(duration, 3),
        rms_dbfs=round(rms_dbfs, 2),
        peak=round(peak, 4),
        clip_ratio=round(clip_ratio, 4),
        voiced_ratio=round(voiced_ratio, 4),
        edge_rms_dbfs=round(edge_rms_dbfs, 2),
        pitch_hz_median=pitch_median,
        pitch_hz_std=pitch_std,
        energy_dynamic_range_db=round(max(0.0, energy_dynamic_range_db), 2),
    )


def _estimate_pitch_stats(
    np: Any, mono: Any, sample_rate: int
) -> tuple[float | None, float | None]:
    win_len = max(160, int(sample_rate * 0.04))
    hop_len = max(80, int(sample_rate * 0.015))
    min_lag = max(1, sample_rate // 550)
    max_lag = min(win_len - 1, sample_rate // 75)
    if mono.size < win_len or max_lag <= min_lag:
        return None, None

    fft_n = 1 << (win_len * 2 - 1).bit_length()
    pitches: list[float] = []
    for start in range(0, mono.size - win_len + 1, hop_len):
        frame = mono[start : start + win_len]
        energy = float(np.dot(frame, frame))
        if energy < 1e-4:
            continue
        centered = frame - float(np.mean(frame))
        norm = float(np.dot(centered, centered))
        if norm < 1e-5:
            continue
        spec = np.fft.rfft(centered, n=fft_n)
        acf = np.fft.irfft(np.abs(spec) ** 2, n=fft_n)[: win_len] / norm
        segment = acf[min_lag : max_lag + 1]
        best_idx = int(np.argmax(segment))
        if float(segment[best_idx]) >= 0.35:
            pitches.append(float(sample_rate) / float(min_lag + best_idx))

    if len(pitches) < 3:
        return None, None
    arr = np.array(pitches, dtype=np.float64)
    return round(float(np.median(arr)), 1), round(float(np.std(arr)), 1)


def _resolve_sensevoice_dir(*, update_task: TaskUpdate | None = None) -> Path:
    from ai.asr.adapters.sherpa_onnx import (
        SHERPA_SENSEVOICE_ASSET,
        _download_snapshot_via_direct_http,
    )
    from core.model_assets.service import (
        download_model_asset,
        find_cached_huggingface_snapshot,
    )

    cached = find_cached_huggingface_snapshot(SHERPA_SENSEVOICE_ASSET)
    if cached is not None:
        return cached

    if update_task is not None:
        update_task(
            phase="download",
            message=f"Downloading {SHERPA_SENSEVOICE_ASSET.title}...",
        )
    try:
        download_model_asset(
            SHERPA_SENSEVOICE_ASSET,
            update_task=update_task or (lambda **_kw: None),
        )
    except Exception:
        _download_snapshot_via_direct_http(SHERPA_SENSEVOICE_ASSET)

    resolved = find_cached_huggingface_snapshot(SHERPA_SENSEVOICE_ASSET)
    if resolved is None:
        raise RuntimeError(
            f"Failed to download {SHERPA_SENSEVOICE_ASSET.title} ({SHERPA_SENSEVOICE_ASSET.repo_id})."
        )
    return resolved


class SenseVoiceEmotionAnalyzer:
    """Lazy-loaded SenseVoiceSmall ONNX analyzer producing emotion, ASR, and prosody."""

    def __init__(
        self,
        model_dir: Path | None = None,
        *,
        num_threads: int = 2,
        update_task: TaskUpdate | None = None,
    ) -> None:
        self._explicit_dir = model_dir
        self._num_threads = max(1, int(num_threads))
        self._update_task = update_task
        self._init_lock = threading.Lock()
        self._sherpa_recognizer: Any = None
        self._ort_runner: Any = None
        self._initialized = False

    def _ensure_loaded(self) -> None:
        if self._initialized:
            return
        with self._init_lock:
            if self._initialized:
                return
            from ai.asr.adapters.sherpa_onnx import (
                SENSEVOICE_MODEL,
                SENSEVOICE_TOKENS,
            )

            model_dir = self._explicit_dir or _resolve_sensevoice_dir(
                update_task=self._update_task
            )
            model_path = model_dir / SENSEVOICE_MODEL
            tokens_path = model_dir / SENSEVOICE_TOKENS

            try:
                import sherpa_onnx

                self._sherpa_recognizer = sherpa_onnx.OfflineRecognizer.from_sense_voice(
                    model=str(model_path),
                    tokens=str(tokens_path),
                    num_threads=self._num_threads,
                    sample_rate=TARGET_SAMPLE_RATE,
                    use_itn=True,
                    language="",
                    provider="cpu",
                )
            except ImportError:
                self._sherpa_recognizer = None

            try:
                from ai.asr.sensevoice_ort import SenseVoiceOrtRunner

                self._ort_runner = SenseVoiceOrtRunner(
                    model_path, tokens_path, num_threads=self._num_threads
                )
            except Exception:
                if self._sherpa_recognizer is None:
                    raise
                self._ort_runner = None

            self._initialized = True

    def analyze_samples(
        self,
        samples_16k: Any,
        *,
        duration_seconds: float | None = None,
        language: str = "auto",
    ) -> VoiceEmotionAnalysis:
        """Analyze an in-memory 16kHz mono float32 waveform."""
        self._ensure_loaded()
        prosody = analyze_audio_prosody(samples_16k, TARGET_SAMPLE_RATE)
        eff_duration = (
            round(float(duration_seconds), 3)
            if duration_seconds is not None
            else prosody.duration_seconds
        )

        ort_pred = None
        if self._ort_runner is not None:
            try:
                ort_pred = self._ort_runner.infer(
                    samples_16k, language=language, use_itn=True
                )
            except Exception:
                if self._sherpa_recognizer is None:
                    raise

        if self._sherpa_recognizer is not None:
            stream = self._sherpa_recognizer.create_stream()
            stream.accept_waveform(TARGET_SAMPLE_RATE, samples_16k)
            self._sherpa_recognizer.decode_stream(stream)
            res = stream.result
            transcript = str(getattr(res, "text", "") or "").strip()
            lang = normalize_sensevoice_tag(getattr(res, "lang", ""))
            emotion = normalize_sensevoice_tag(getattr(res, "emotion", ""))
            event = normalize_sensevoice_tag(getattr(res, "event", ""))
            scores = dict(ort_pred.emotion_scores) if ort_pred is not None else {}
            conf = float(scores.get(emotion, ort_pred.emotion_confidence if ort_pred else 0.0))
            if not emotion and ort_pred is not None:
                emotion = ort_pred.emotion
            if not transcript and ort_pred is not None:
                transcript = ort_pred.transcript
            if not lang and ort_pred is not None:
                lang = ort_pred.language
            if not event and ort_pred is not None:
                event = ort_pred.audio_event
            return VoiceEmotionAnalysis(
                transcript=transcript,
                language=lang,
                emotion=emotion or "unknown",
                emotion_confidence=round(conf, 4),
                emotion_scores=scores,
                audio_event=event,
                duration_seconds=eff_duration,
                prosody=prosody,
            )

        assert ort_pred is not None
        return VoiceEmotionAnalysis(
            transcript=ort_pred.transcript,
            language=ort_pred.language,
            emotion=ort_pred.emotion,
            emotion_confidence=ort_pred.emotion_confidence,
            emotion_scores=dict(ort_pred.emotion_scores),
            audio_event=ort_pred.audio_event,
            duration_seconds=eff_duration,
            prosody=prosody,
        )

    def analyze_file(
        self,
        path: str | Path,
        *,
        language: str = "auto",
    ) -> VoiceEmotionAnalysis:
        """Decode an audio file to 16kHz mono and extract ONNX emotion, ASR, and prosody."""
        samples_16k, duration = decode_audio_to_16k_mono(path)
        return self.analyze_samples(
            samples_16k, duration_seconds=duration, language=language
        )


def get_sensevoice_emotion_analyzer(
    *, update_task: TaskUpdate | None = None
) -> SenseVoiceEmotionAnalyzer:
    """Return a shared lazy-initialized ``SenseVoiceEmotionAnalyzer`` instance."""
    global _ANALYZER_SINGLETON
    with _ANALYZER_LOCK:
        if _ANALYZER_SINGLETON is None:
            _ANALYZER_SINGLETON = SenseVoiceEmotionAnalyzer(update_task=update_task)
        elif update_task is not None:
            _ANALYZER_SINGLETON._update_task = update_task
        return _ANALYZER_SINGLETON


__all__ = [
    "AUDIO_EXTENSIONS",
    "SenseVoiceEmotionAnalyzer",
    "TARGET_SAMPLE_RATE",
    "VoiceEmotionAnalysis",
    "VoiceProsody",
    "analyze_audio_prosody",
    "decode_audio_to_16k_mono",
    "get_sensevoice_emotion_analyzer",
    "normalize_sensevoice_tag",
    "probe_audio_duration",
]
