"""Zero-PyTorch dual-stage streaming ASR adapter powered by sherpa-onnx.

Stage 1 (real-time partial preview, ~100ms):
    Streaming Zipformer transducer (`csukuangfj/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20`)
Stage 2 (endpoint final polish, ~50-80ms on CPU, zh/en/ja/yue/ko + punctuation):
    SenseVoiceSmall int8 (`csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17`)
"""

from __future__ import annotations

__desktop_only__ = True

from collections import deque
from typing import Any, Optional

from ai.asr.adapters._sherpa_onnx_assets import (
    SENSEVOICE_MODEL,
    SENSEVOICE_TOKENS,
    SHERPA_SENSEVOICE_ASSET,
    SHERPA_SENSEVOICE_REPO,
    SHERPA_ZIPFORMER_ASSET,
    SHERPA_ZIPFORMER_REPO,
    ZIPFORMER_DECODER,
    ZIPFORMER_ENCODER,
    ZIPFORMER_JOINER,
    ZIPFORMER_TOKENS,
    _download_snapshot_via_direct_http,
    _resolve_or_download_asset,
    normalize_sensevoice_language,
)
from core.adapters import builtin_adapter
from sdk.adapters.asr import SyncPcmASRAdapter, TranscriptionCallback
from sdk.logging import get_logger

_log = get_logger(__name__)


@builtin_adapter("sherpa_onnx", label="Sherpa-ONNX", order=10)
class SherpaOnnxAdapter(SyncPcmASRAdapter):
    """Dual-stage synchronous PCM decoder: Streaming Zipformer preview + SenseVoiceSmall final."""

    SAMPLERATE = 16000
    CHUNK = 1600  # 100ms @ 16kHz
    PREROLL_CHUNKS = 4  # 400ms pre-roll before speech onset
    MIN_RMS_SPEECH_CHUNKS = 3  # 300ms minimum speech for RMS-only fallback endpoint
    DEFAULT_ENDPOINT_SILENCE_SECONDS = 2.2  # natural pause tolerance before auto-sending
    RMS_TRAILING_SILENCE_CHUNKS = 22  # 2.2s silence after RMS speech when transducer stays blank
    NOISE_DISCARD_SILENCE_CHUNKS = 8  # 800ms silence to discard brief non-speech noise spikes
    MAX_UTTERANCE_CHUNKS = 300  # 30s max single segment before forced polish

    @classmethod
    def get_config_schema(cls) -> dict[str, dict]:
        return {
            "rms_threshold": {
                "type": "float",
                "label": "RMS threshold",
                "default": 0.012,
                "min": 0.002,
                "max": 0.2,
                "step": 0.002,
            },
            "endpoint_silence_seconds": {
                "type": "float",
                "label": "Endpoint silence (s)",
                "default": cls.DEFAULT_ENDPOINT_SILENCE_SECONDS,
                "min": 0.8,
                "max": 5.0,
                "step": 0.1,
            },
            "num_threads": {
                "type": "int",
                "label": "CPU threads",
                "default": 2,
                "min": 1,
                "max": 8,
            },
            "use_itn": {
                "type": "bool",
                "label": "Auto punctuation (ITN)",
                "default": True,
            },
        }

    def __init__(
        self,
        language: str,
        callback: TranscriptionCallback,
        *,
        explicit_language: str = "",
        rms_threshold: float = 0.012,
        endpoint_silence_seconds: float = DEFAULT_ENDPOINT_SILENCE_SECONDS,
        num_threads: int = 2,
        use_itn: bool = True,
        zipformer_model_dir: str = "",
        sensevoice_model_dir: str = "",
        auto_download: bool = True,
    ):
        super().__init__(language, callback)
        import numpy as np
        import sherpa_onnx

        self._np = np
        self._sherpa_onnx = sherpa_onnx

        self._sensevoice_lang = normalize_sensevoice_language(explicit_language)
        self._rms_threshold = max(0.001, float(rms_threshold))
        self._endpoint_silence_seconds = max(0.8, min(5.0, float(endpoint_silence_seconds)))
        self._rms_trailing_silence_chunks = max(
            self.NOISE_DISCARD_SILENCE_CHUNKS,
            int(round(self._endpoint_silence_seconds * self.SAMPLERATE / self.CHUNK)),
        )
        self._num_threads = max(1, int(num_threads))
        self._use_itn = bool(use_itn)

        zipformer_dir = _resolve_or_download_asset(
            SHERPA_ZIPFORMER_ASSET, zipformer_model_dir, auto_download=auto_download
        )
        sensevoice_dir = _resolve_or_download_asset(
            SHERPA_SENSEVOICE_ASSET, sensevoice_model_dir, auto_download=auto_download
        )

        self._online_recognizer = sherpa_onnx.OnlineRecognizer.from_transducer(
            tokens=str(zipformer_dir / ZIPFORMER_TOKENS),
            encoder=str(zipformer_dir / ZIPFORMER_ENCODER),
            decoder=str(zipformer_dir / ZIPFORMER_DECODER),
            joiner=str(zipformer_dir / ZIPFORMER_JOINER),
            num_threads=self._num_threads,
            sample_rate=self.SAMPLERATE,
            feature_dim=80,
            enable_endpoint_detection=True,
            rule1_min_trailing_silence=max(3.0, self._endpoint_silence_seconds + 0.8),
            rule2_min_trailing_silence=self._endpoint_silence_seconds,
            rule3_min_utterance_length=float(self.MAX_UTTERANCE_CHUNKS * self.CHUNK / self.SAMPLERATE),
            decoding_method="greedy_search",
            provider="cpu",
        )
        self._offline_recognizer = sherpa_onnx.OfflineRecognizer.from_sense_voice(
            model=str(sensevoice_dir / SENSEVOICE_MODEL),
            tokens=str(sensevoice_dir / SENSEVOICE_TOKENS),
            num_threads=self._num_threads,
            sample_rate=self.SAMPLERATE,
            use_itn=self._use_itn,
            language=self._sensevoice_lang,
            provider="cpu",
        )

        self._online_stream: Any = None
        self._preroll: deque[Any] = deque(maxlen=self.PREROLL_CHUNKS)
        self._utterance_chunks: list[Any] = []
        self._speech_chunks = 0
        self._silent_chunks = 0
        self._last_partial = ""
        self._pcm_buffer = bytearray()

    def keep_warm_on_hold(self) -> bool:
        return True

    def _pcm_buffer_ref(self) -> bytearray:
        buf = getattr(self, "_pcm_buffer", None)
        if buf is None:
            buf = bytearray()
            self._pcm_buffer = buf
        return buf

    def _slice_pcm_frames(self, data: bytes, *, flush_partial: bool = False) -> list[bytes]:
        buf = self._pcm_buffer_ref()
        frame_bytes = self.CHUNK * 2
        if data:
            buf.extend(data)
        frames: list[bytes] = []
        while len(buf) >= frame_bytes:
            frames.append(bytes(buf[:frame_bytes]))
            del buf[:frame_bytes]
        if flush_partial and len(buf) >= 2:
            even_len = len(buf) - (len(buf) % 2)
            tail = bytes(buf[:even_len])
            buf.clear()
            if tail:
                frames.append(tail)
        return frames

    def _consume_pcm_bytes(self, data: bytes, *, flush_partial: bool = False) -> None:
        np = self._np
        for frame in self._slice_pcm_frames(data, flush_partial=flush_partial):
            samples = np.frombuffer(frame, dtype=np.int16).astype(np.float32) / 32768.0
            self._process_audio_chunk(samples)

    def _reset_segment_state(self) -> None:
        if self._online_stream is not None:
            self._online_recognizer.reset(self._online_stream)
        self._preroll.clear()
        self._utterance_chunks.clear()
        self._speech_chunks = 0
        self._silent_chunks = 0
        self._last_partial = ""

    def _polish_utterance(self) -> str:
        np = self._np
        partial_fallback = self._last_partial.strip()
        if not self._utterance_chunks:
            return partial_fallback

        audio = np.concatenate(self._utterance_chunks)
        if audio.size < int(self.SAMPLERATE * 0.15):
            return partial_fallback

        try:
            offline_stream = self._offline_recognizer.create_stream()
            offline_stream.accept_waveform(self.SAMPLERATE, audio)
            self._offline_recognizer.decode_stream(offline_stream)
            polished = str(getattr(offline_stream.result, "text", "") or "").strip()
            if polished:
                return polished
        except Exception:
            _log.warning("SenseVoice final polish failed; falling back to streaming text", exc_info=True)
        return partial_fallback

    def _flush_segment(self, *, emit: bool) -> None:
        has_content = bool(self._last_partial.strip()) or self._speech_chunks >= self.MIN_RMS_SPEECH_CHUNKS
        final_text = self._polish_utterance() if emit and has_content else ""
        self._reset_segment_state()
        if emit and final_text:
            self.callback(final_text, False)

    def _process_audio_chunk(self, samples: Any) -> None:
        np = self._np
        partial_to_emit: Optional[str] = None
        final_to_emit: Optional[str] = None

        rms = float(np.sqrt(np.mean(samples * samples))) if samples.size else 0.0
        voiced = rms >= self._rms_threshold

        if self._online_stream is None:
            self._online_stream = self._online_recognizer.create_stream()

        self._online_stream.accept_waveform(self.SAMPLERATE, samples)
        while self._online_recognizer.is_ready(self._online_stream):
            self._online_recognizer.decode_stream(self._online_stream)

        partial = str(self._online_recognizer.get_result(self._online_stream) or "").strip()
        active = bool(self._utterance_chunks) or voiced or bool(partial)

        if not active:
            self._preroll.append(samples)
            if self._online_recognizer.is_endpoint(self._online_stream):
                # Reset idle endpoint timers so pre-speech silence cannot trip rule1/rule3 later.
                self._online_recognizer.reset(self._online_stream)
            return

        if not self._utterance_chunks:
            if not partial:
                # Start the online transducer cleanly from preroll + onset rather
                # than carrying accumulated pre-speech silence into endpoint timers.
                self._online_recognizer.reset(self._online_stream)
                for chunk in self._preroll:
                    self._online_stream.accept_waveform(self.SAMPLERATE, chunk)
                self._online_stream.accept_waveform(self.SAMPLERATE, samples)
                while self._online_recognizer.is_ready(self._online_stream):
                    self._online_recognizer.decode_stream(self._online_stream)
                partial = str(
                    self._online_recognizer.get_result(self._online_stream) or ""
                ).strip()
            if self._preroll:
                self._utterance_chunks.extend(self._preroll)
                self._preroll.clear()
        self._utterance_chunks.append(samples)

        partial_changed = bool(partial) and partial != self._last_partial
        if voiced or partial_changed:
            if voiced:
                self._speech_chunks += 1
            self._silent_chunks = 0
        else:
            self._silent_chunks += 1

        if partial_changed:
            self._last_partial = partial
            partial_to_emit = partial

        has_speech = bool(self._last_partial) or self._speech_chunks >= self.MIN_RMS_SPEECH_CHUNKS
        rms_silence_chunks = getattr(
            self, "_rms_trailing_silence_chunks", self.RMS_TRAILING_SILENCE_CHUNKS
        )
        transducer_endpoint = bool(
            bool(partial)
            and self._online_recognizer.is_endpoint(self._online_stream)
        )
        rms_endpoint = (
            not partial
            and has_speech
            and self._silent_chunks >= rms_silence_chunks
        )
        length_cap = len(self._utterance_chunks) >= self.MAX_UTTERANCE_CHUNKS

        if transducer_endpoint or rms_endpoint or length_cap:
            final_to_emit = self._polish_utterance()
            self._reset_segment_state()
            partial_to_emit = None
        elif (
            not partial
            and not has_speech
            and self._silent_chunks >= self.NOISE_DISCARD_SILENCE_CHUNKS
        ):
            # Brief ambient noise spike that never became speech: discard buffer.
            self._reset_segment_state()

        if partial_to_emit:
            self.callback(partial_to_emit, True)
        if final_to_emit:
            self.callback(final_to_emit, False)

    def open_stream(self) -> None:
        _log.info(
            "Sherpa-ONNX starting (sensevoice_lang=%r)...",
            getattr(self, "_sensevoice_lang", "") or "auto",
        )
        self._online_stream = self._online_recognizer.create_stream()
        self._pcm_buffer_ref().clear()
        self._reset_segment_state()

    def decode_pcm(self, pcm_int16_16k: bytes) -> None:
        self._consume_pcm_bytes(pcm_int16_16k)

    def flush_stream(self, *, emit: bool = True) -> None:
        if emit:
            self._consume_pcm_bytes(b"", flush_partial=True)
        else:
            self._pcm_buffer_ref().clear()
        self._flush_segment(emit=emit)

    def reset_stream(self) -> None:
        self._pcm_buffer_ref().clear()
        self._reset_segment_state()

    def close_stream(self) -> None:
        self._pcm_buffer_ref().clear()
        self._reset_segment_state()
        _log.info("Sherpa-ONNX stopped")


__all__ = [
    "SENSEVOICE_MODEL",
    "SENSEVOICE_TOKENS",
    "SHERPA_SENSEVOICE_ASSET",
    "SHERPA_SENSEVOICE_REPO",
    "SHERPA_ZIPFORMER_ASSET",
    "SHERPA_ZIPFORMER_REPO",
    "ZIPFORMER_DECODER",
    "ZIPFORMER_ENCODER",
    "ZIPFORMER_JOINER",
    "ZIPFORMER_TOKENS",
    "SherpaOnnxAdapter",
    "_download_snapshot_via_direct_http",
    "_resolve_or_download_asset",
    "normalize_sensevoice_language",
]
