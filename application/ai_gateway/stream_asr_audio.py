"""PCM16 resampling and streaming/windowed ASR adapter builder."""

from __future__ import annotations

from array import array
from collections import deque
import inspect
import math
import sys
from typing import Any

from ai.asr.asr_adapter import (
    _whisper_triplet_from_sys,
    normalize_asr_provider_storage_key,
    system_config_to_asr_lang,
)
from ai.asr.offline.registry import (
    DEFAULT_OFFLINE_ASR_PROVIDER,
    configure_builtin_offline_asr_adapters,
    get_offline_asr_adapter,
    get_offline_asr_adapter_registry,
)
from ai.asr.registry import configure_builtin_asr_adapters, get_asr_adapter_registry
from config.adapter_extra_kwargs import filter_kwargs_for_ctor
from sdk.adapters.asr import ASRAdapter, SyncPcmASRAdapter, TranscriptionCallback
from sdk.exception import AppError

TARGET_STREAM_ASR_SAMPLE_RATE = 16000


def resample_pcm16_to_16k_mono(
    pcm_bytes: bytes,
    *,
    sample_rate: int = TARGET_STREAM_ASR_SAMPLE_RATE,
    channels: int = 1,
) -> bytes:
    """Convert little-endian signed 16-bit PCM to 16kHz mono PCM16."""
    rate = int(sample_rate)
    ch = int(channels)
    if not 8000 <= rate <= 48000:
        raise AppError(
            "ai_gateway.invalid_parameter",
            params={"field": "sampleRate"},
            fallback_message="sampleRate must be between 8000 and 48000 Hz.",
            http_status=400,
        )
    if ch not in (1, 2):
        raise AppError(
            "ai_gateway.invalid_parameter",
            params={"field": "channels"},
            fallback_message="channels must be 1 or 2.",
            http_status=400,
        )
    if not pcm_bytes:
        return b""
    frame_width = 2 * ch
    if len(pcm_bytes) % frame_width != 0:
        raise AppError(
            "ai_gateway.invalid_audio",
            fallback_message=f"PCM16 length must be a multiple of {frame_width} bytes.",
            http_status=400,
        )
    if rate == TARGET_STREAM_ASR_SAMPLE_RATE and ch == 1:
        return pcm_bytes

    samples = array("h")
    samples.frombytes(pcm_bytes)
    if sys.byteorder != "little":
        samples.byteswap()

    mono = (
        array("h", ((samples[i] + samples[i + 1]) // 2 for i in range(0, len(samples), 2)))
        if ch == 2
        else samples
    )
    if rate == TARGET_STREAM_ASR_SAMPLE_RATE:
        out = array("h", mono)
        if sys.byteorder != "little":
            out.byteswap()
        return out.tobytes()

    src_len = len(mono)
    out_len = max(1, int(round(src_len * TARGET_STREAM_ASR_SAMPLE_RATE / float(rate))))
    step = float(rate) / float(TARGET_STREAM_ASR_SAMPLE_RATE)
    resampled = array("h")
    append = resampled.append
    for idx in range(out_len):
        pos = idx * step
        lo = min(src_len - 1, int(pos))
        hi = min(src_len - 1, lo + 1)
        frac = pos - lo
        val = int(round(mono[lo] * (1.0 - frac) + mono[hi] * frac))
        append(max(-32768, min(32767, val)))
    if sys.byteorder != "little":
        resampled.byteswap()
    return resampled.tobytes()


def _pcm16_rms(pcm_bytes: bytes) -> float:
    if len(pcm_bytes) < 2:
        return 0.0
    samples = array("h")
    samples.frombytes(pcm_bytes[: len(pcm_bytes) - (len(pcm_bytes) % 2)])
    if sys.byteorder != "little":
        samples.byteswap()
    if not samples:
        return 0.0
    return math.sqrt(sum(float(v) * float(v) for v in samples) / float(len(samples))) / 32768.0


def _pcm16_to_float32(pcm_bytes: bytes) -> Any:
    raw = pcm_bytes[: len(pcm_bytes) - (len(pcm_bytes) % 2)]
    try:
        import numpy as np

        return np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    except ImportError:
        samples = array("h")
        samples.frombytes(raw)
        if sys.byteorder != "little":
            samples.byteswap()
        return [float(v) / 32768.0 for v in samples]


class OfflineWindowStreamingAdapter(SyncPcmASRAdapter):
    """Wrap an OfflineASRAdapter with energy-gated incremental window decoding."""

    CHUNK_BYTES = 3200  # 100ms @ 16kHz mono PCM16
    PREROLL_CHUNKS = 4
    MIN_SPEECH_CHUNKS = 2
    DEFAULT_RMS_THRESHOLD = 0.01

    def __init__(
        self,
        language: str,
        callback: TranscriptionCallback,
        *,
        offline_adapter: Any,
        endpoint_silence_seconds: float = 1.2,
        partial_interval_ms: int = 600,
        rms_threshold: float = DEFAULT_RMS_THRESHOLD,
        max_utterance_seconds: float = 30.0,
    ) -> None:
        super().__init__(language, callback)
        self._offline = offline_adapter
        ep_sec = max(0.3, min(5.0, float(endpoint_silence_seconds)))
        self._silence_limit_chunks = max(2, int(round(ep_sec * 10.0)))
        self._partial_interval_bytes = max(
            self.CHUNK_BYTES,
            int(round(32000.0 * max(150, int(partial_interval_ms)) / 1000.0)),
        )
        self._rms_threshold = max(0.001, float(rms_threshold))
        self._max_utterance_bytes = max(
            self.CHUNK_BYTES * 10,
            int(round(max(3.0, float(max_utterance_seconds)) * 32000.0)),
        )
        self._pending = bytearray()
        self._preroll: deque[bytes] = deque(maxlen=self.PREROLL_CHUNKS)
        self._utterance = bytearray()
        self._speech_chunks = 0
        self._silent_chunks = 0
        self._bytes_since_decode = 0
        self._last_partial = ""

    def keep_warm_on_hold(self) -> bool:
        return True

    def open_stream(self) -> None:
        self._pending.clear()
        self._reset_segment()

    def _reset_segment(self) -> None:
        self._preroll.clear()
        self._utterance.clear()
        self._speech_chunks = 0
        self._silent_chunks = 0
        self._bytes_since_decode = 0
        self._last_partial = ""

    def _transcribe_buffer(self) -> str:
        if len(self._utterance) < 320:
            return ""
        waveform = _pcm16_to_float32(bytes(self._utterance))
        duration = round(len(self._utterance) / 32000.0, 3)
        result = self._offline.transcribe_samples(
            waveform,
            duration_seconds=duration,
            language=self.language or "auto",
        )
        return str(getattr(result, "transcript", "") or "").strip()

    def _finalize_segment(self, *, emit: bool) -> None:
        has_content = bool(self._last_partial) or self._speech_chunks >= self.MIN_SPEECH_CHUNKS
        final_text = ""
        if emit and has_content:
            final_text = self._transcribe_buffer() or self._last_partial
        self._reset_segment()
        if emit and final_text:
            self.callback(final_text, False)

    def _consume_chunk(self, chunk: bytes) -> None:
        voiced = _pcm16_rms(chunk) >= self._rms_threshold
        if not self._utterance and not voiced:
            self._preroll.append(chunk)
            return

        if not self._utterance and self._preroll:
            for pre in self._preroll:
                self._utterance.extend(pre)
            self._preroll.clear()
        self._utterance.extend(chunk)
        self._bytes_since_decode += len(chunk)

        if voiced:
            self._speech_chunks += 1
            self._silent_chunks = 0
        else:
            self._silent_chunks += 1

        reached_silence = self._silent_chunks >= self._silence_limit_chunks and (
            bool(self._last_partial) or self._speech_chunks >= self.MIN_SPEECH_CHUNKS
        )
        if reached_silence or len(self._utterance) >= self._max_utterance_bytes:
            self._finalize_segment(emit=True)
            return

        if self._speech_chunks < self.MIN_SPEECH_CHUNKS:
            if not voiced and self._silent_chunks >= 8:
                self._reset_segment()
            return

        if self._bytes_since_decode >= self._partial_interval_bytes:
            self._bytes_since_decode = 0
            text = self._transcribe_buffer()
            if text and text != self._last_partial:
                self._last_partial = text
                self.callback(text, True)

    def decode_pcm(self, pcm_int16_16k: bytes) -> None:
        self._pending.extend(pcm_int16_16k)
        while len(self._pending) >= self.CHUNK_BYTES:
            chunk = bytes(self._pending[: self.CHUNK_BYTES])
            del self._pending[: self.CHUNK_BYTES]
            self._consume_chunk(chunk)

    def flush_stream(self, *, emit: bool = True) -> None:
        if emit and len(self._pending) >= 2:
            even = len(self._pending) - (len(self._pending) % 2)
            tail = bytes(self._pending[:even])
            self._pending.clear()
            if tail:
                if not self._utterance and _pcm16_rms(tail) >= self._rms_threshold:
                    self._speech_chunks += self.MIN_SPEECH_CHUNKS
                if self._utterance or self._speech_chunks > 0:
                    self._utterance.extend(tail)
        else:
            self._pending.clear()
        self._finalize_segment(emit=emit)

    def reset_stream(self) -> None:
        self._pending.clear()
        self._reset_segment()

    def close_stream(self) -> None:
        self._pending.clear()
        self._reset_segment()


def _instantiate_streaming_adapter(
    key: str,
    adapter_cls: Any,
    *,
    lang: str,
    explicit_lang: str,
    callback: TranscriptionCallback,
    sys_cfg: Any,
    extras: dict[str, Any],
    endpoint_silence_seconds: float | None,
) -> ASRAdapter:
    if key == "vosk":
        from ai.asr.adapters.vosk import VOSK_MODEL_PATH, VoskAdapter

        kw = filter_kwargs_for_ctor(VoskAdapter, extras) if isinstance(adapter_cls, type) else {}
        model_path = str(kw.get("model_path") or VOSK_MODEL_PATH)
        adapter = adapter_cls(language=lang, callback=callback, model_path=model_path)
        if getattr(adapter, "model", object()) is None:
            raise FileNotFoundError(f"Vosk model unavailable: {model_path}")
        return adapter

    kw = filter_kwargs_for_ctor(adapter_cls, extras) if isinstance(adapter_cls, type) else {}
    if endpoint_silence_seconds is not None:
        ep_val = max(0.8, min(5.0, float(endpoint_silence_seconds)))
        if "endpoint_silence_seconds" in getattr(inspect.signature(adapter_cls), "parameters", {}):
            kw["endpoint_silence_seconds"] = ep_val
    if key == "sherpa_onnx":
        kw.setdefault("explicit_language", explicit_lang)
        kw.setdefault("auto_download", bool(extras.get("auto_download", False)))
    elif key == "faster_whisper":
        model_sz, dev, ct = _whisper_triplet_from_sys(sys_cfg)
        kw.update(model_size=model_sz, device=dev, compute_type=ct)
    elif key == "realtime_stt":
        model_sz, dev, ct = _whisper_triplet_from_sys(sys_cfg)
        kw.update(model_name=model_sz, device=dev, compute_type=ct)
    return adapter_cls(lang, callback, **kw)


def build_streaming_asr_adapter(
    *,
    config: Any,
    callback: TranscriptionCallback,
    provider: str | None,
    language: str,
    endpoint_silence_seconds: float | None,
    partial_interval_ms: int,
    adapter_factory: Any = None,
    offline_adapter_getter: Any = None,
) -> tuple[ASRAdapter, str, str]:
    """Resolve and instantiate a streaming or windowed-offline ASR adapter."""
    requested_raw = str(provider or "").strip()
    requested_norm = normalize_asr_provider_storage_key(requested_raw) if requested_raw else ""
    req_is_auto = not requested_norm or requested_norm == "auto"

    sys_cfg = getattr(getattr(config, "config", None), "system_config", None)
    clean_lang = str(language or "").strip()
    explicit_lang = "" if clean_lang.lower() in ("", "auto") else clean_lang
    stream_lang = (
        system_config_to_asr_lang(sys_cfg)
        if clean_lang.lower() in ("", "auto")
        else clean_lang
    )
    offline_lang = "auto" if not explicit_lang else explicit_lang

    if callable(adapter_factory):
        adapter = adapter_factory(
            language=stream_lang,
            callback=callback,
            provider=requested_norm or "custom",
        )
        if not adapter.accepts_audio_stream():
            raise AppError(
                "ai_gateway.invalid_stream_format",
                params={"provider": requested_norm or "custom"},
                fallback_message="Custom ASR adapter does not accept pushed PCM streams.",
                http_status=400,
            )
        return adapter, (requested_norm or "custom"), "streaming"

    stream_registry = get_asr_adapter_registry()
    configure_builtin_asr_adapters(stream_registry)
    offline_registry = get_offline_asr_adapter_registry()
    configure_builtin_offline_asr_adapters(offline_registry)
    extra_getter = getattr(config, "get_adapter_extra_config", None)
    ep_sec = 1.2 if endpoint_silence_seconds is None else float(endpoint_silence_seconds)

    def _make_offline(off_key: str) -> tuple[ASRAdapter, str, str]:
        off_inst = (
            offline_adapter_getter(off_key)
            if callable(offline_adapter_getter)
            else get_offline_asr_adapter(off_key)
        )
        wrapped = OfflineWindowStreamingAdapter(
            offline_lang,
            callback,
            offline_adapter=off_inst,
            endpoint_silence_seconds=ep_sec,
            partial_interval_ms=partial_interval_ms,
        )
        return wrapped, off_key, "offline_window"

    if not req_is_auto:
        in_stream = requested_norm in stream_registry
        off_norm = offline_registry.normalize_key(requested_raw)
        in_offline = off_norm in offline_registry
        if not in_stream and not in_offline:
            raise AppError(
                "ai_gateway.asr_provider_not_found",
                params={"provider": requested_raw},
                fallback_message=f"Unknown ASR provider: {requested_raw}",
                http_status=400,
            )
        if in_stream:
            cls = stream_registry.get(requested_norm)
            extras = dict(extra_getter("asr", requested_norm) or {}) if callable(extra_getter) else {}
            try:
                adapter = _instantiate_streaming_adapter(
                    requested_norm,
                    cls,
                    lang=stream_lang,
                    explicit_lang=explicit_lang,
                    callback=callback,
                    sys_cfg=sys_cfg,
                    extras=extras,
                    endpoint_silence_seconds=endpoint_silence_seconds,
                )
            except (ModuleNotFoundError, ImportError, FileNotFoundError, RuntimeError) as exc:
                raise AppError(
                    "ai_gateway.asr_unavailable",
                    params={"provider": requested_norm},
                    fallback_message=str(exc),
                    http_status=503,
                ) from exc
            if not adapter.accepts_audio_stream():
                raise AppError(
                    "ai_gateway.invalid_stream_format",
                    params={"provider": requested_norm},
                    fallback_message=f"ASR provider {requested_norm!r} does not accept pushed PCM audio streams.",
                    http_status=400,
                )
            return adapter, requested_norm, "streaming"
        try:
            return _make_offline(off_norm)
        except (ModuleNotFoundError, ImportError, FileNotFoundError, RuntimeError) as exc:
            raise AppError(
                "ai_gateway.asr_unavailable",
                params={"provider": off_norm},
                fallback_message=str(exc),
                http_status=503,
            ) from exc

    preferred = normalize_asr_provider_storage_key(
        str(getattr(sys_cfg, "asr_provider", "") or "sherpa_onnx")
    )
    candidates: list[str] = []
    for key in [preferred, *(entry.key for entry in stream_registry.entries())]:
        if key in stream_registry and key not in candidates:
            candidates.append(key)

    last_error: BaseException | None = None
    for key in candidates:
        cls = stream_registry.get(key)
        extras = dict(extra_getter("asr", key) or {}) if callable(extra_getter) else {}
        try:
            adapter = _instantiate_streaming_adapter(
                key,
                cls,
                lang=stream_lang,
                explicit_lang=explicit_lang,
                callback=callback,
                sys_cfg=sys_cfg,
                extras=extras,
                endpoint_silence_seconds=endpoint_silence_seconds,
            )
            if adapter.accepts_audio_stream():
                return adapter, key, "streaming"
        except (ModuleNotFoundError, ImportError, FileNotFoundError, RuntimeError) as exc:
            last_error = exc
            continue

    try:
        return _make_offline(DEFAULT_OFFLINE_ASR_PROVIDER)
    except (ModuleNotFoundError, ImportError, FileNotFoundError, RuntimeError) as exc:
        last_error = exc

    raise AppError(
        "ai_gateway.asr_unavailable",
        fallback_message=str(last_error or "No streaming or offline ASR backend is available."),
        http_status=503,
    )


__all__ = [
    "OfflineWindowStreamingAdapter",
    "TARGET_STREAM_ASR_SAMPLE_RATE",
    "build_streaming_asr_adapter",
    "resample_pcm16_to_16k_mono",
]
