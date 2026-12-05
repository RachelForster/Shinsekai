"""Audio decoding, duration probing, and acoustic prosody extraction for offline ASR."""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any
import wave

from sdk.adapters.asr import VoiceProsody

AUDIO_EXTENSIONS = frozenset({".flac", ".m4a", ".mp3", ".ogg", ".opus", ".wav"})
TARGET_SAMPLE_RATE = 16_000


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


__all__ = [
    "AUDIO_EXTENSIONS",
    "TARGET_SAMPLE_RATE",
    "VoiceProsody",
    "analyze_audio_prosody",
    "decode_audio_to_16k_mono",
    "probe_audio_duration",
]
