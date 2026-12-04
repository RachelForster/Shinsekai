"""Zero-PyTorch dual-stage streaming ASR adapter powered by sherpa-onnx.

Stage 1 (real-time partial preview, ~100ms):
    Streaming Zipformer transducer (`csukuangfj/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20`)
Stage 2 (endpoint final polish, ~50-80ms on CPU, zh/en/ja/yue/ko + punctuation):
    SenseVoiceSmall int8 (`csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17`)
"""

from __future__ import annotations

__desktop_only__ = True

from collections import deque
import queue
import threading
import time
from typing import Any, Optional

from ai.asr.adapters._external_pcm import ExternalPcmQueue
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
from sdk.adapters.asr import AUDIO_SOURCE_EXTERNAL, ASRAdapter, TranscriptionCallback
from sdk.logging import get_logger

_log = get_logger(__name__)


@builtin_adapter("sherpa_onnx", label="Sherpa-ONNX", order=10)
class SherpaOnnxAdapter(ASRAdapter):
    """Dual-stage real-time streaming ASR: Streaming Zipformer preview + SenseVoiceSmall final."""

    SAMPLERATE = 16000
    CHUNK = 1600  # 100ms @ 16kHz
    PREROLL_CHUNKS = 4  # 400ms pre-roll before speech onset
    MIN_RMS_SPEECH_CHUNKS = 3  # 300ms minimum speech for RMS-only fallback endpoint
    RMS_TRAILING_SILENCE_CHUNKS = 8  # 800ms silence after RMS speech when transducer stays blank
    MAX_UTTERANCE_CHUNKS = 250  # 25s max single segment before forced polish
    EXTERNAL_QUEUE_MAX = 64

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
        self._pyaudio: Any = None
        self._sherpa_onnx = sherpa_onnx

        self._sensevoice_lang = normalize_sensevoice_language(explicit_language)
        self._rms_threshold = max(0.001, float(rms_threshold))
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
            rule1_min_trailing_silence=1.8,
            rule2_min_trailing_silence=0.75,
            rule3_min_utterance_length=20.0,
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

        self._decode_lock = threading.Lock()
        self._online_stream: Any = None
        self._preroll: deque[Any] = deque(maxlen=self.PREROLL_CHUNKS)
        self._utterance_chunks: list[Any] = []
        self._speech_chunks = 0
        self._silent_chunks = 0
        self._last_partial = ""

        self._is_running = False
        self._finalize_on_stop = False
        self._capture_error: Optional[BaseException] = None
        self._pause_event = threading.Event()
        self._pause_event.set()
        self._thread: Optional[threading.Thread] = None
        self._external_pcm = ExternalPcmQueue(maxsize=self.EXTERNAL_QUEUE_MAX)

    def supports_external_audio(self) -> bool:
        return True

    def _pcm_queue(self) -> ExternalPcmQueue:
        pcm_queue = getattr(self, "_external_pcm", None)
        if pcm_queue is None:
            pcm_queue = ExternalPcmQueue(maxsize=self.EXTERNAL_QUEUE_MAX)
            self._external_pcm = pcm_queue
        return pcm_queue

    def feed_audio(self, pcm_int16_16k: bytes) -> None:
        if (
            not getattr(self, "_is_running", False)
            or self.audio_source != AUDIO_SOURCE_EXTERNAL
            or not self._pause_event.is_set()
            or not pcm_int16_16k
        ):
            return
        self._pcm_queue().put(pcm_int16_16k)

    def _consume_external_bytes(self, data: bytes, *, flush_partial: bool = False) -> None:
        np = self._np
        frames = self._pcm_queue().slice_frames(
            data, frame_bytes=self.CHUNK * 2, flush_partial=flush_partial
        )
        for frame in frames:
            samples = np.frombuffer(frame, dtype=np.int16).astype(np.float32) / 32768.0
            self._process_audio_chunk(samples)

    def _drain_external_queue(self, *, flush_partial: bool = False) -> None:
        chunks = self._pcm_queue().drain_raw()
        if chunks or flush_partial:
            self._consume_external_bytes(b"".join(chunks), flush_partial=flush_partial)

    def _reset_segment_state_locked(self) -> None:
        if self._online_stream is not None:
            self._online_recognizer.reset(self._online_stream)
        self._preroll.clear()
        self._utterance_chunks.clear()
        self._speech_chunks = 0
        self._silent_chunks = 0
        self._last_partial = ""

    def _polish_utterance_locked(self) -> str:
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
        final_text = ""
        with self._decode_lock:
            has_content = bool(self._last_partial.strip()) or self._speech_chunks >= self.MIN_RMS_SPEECH_CHUNKS
            if emit and has_content:
                final_text = self._polish_utterance_locked()
            self._reset_segment_state_locked()
        if emit and final_text:
            self.callback(final_text, False)

    def _process_audio_chunk(self, samples: Any) -> None:
        np = self._np
        partial_to_emit: Optional[str] = None
        final_to_emit: Optional[str] = None

        rms = float(np.sqrt(np.mean(samples * samples))) if samples.size else 0.0
        voiced = rms >= self._rms_threshold

        with self._decode_lock:
            if self._online_stream is None:
                self._online_stream = self._online_recognizer.create_stream()

            self._online_stream.accept_waveform(self.SAMPLERATE, samples)
            while self._online_recognizer.is_ready(self._online_stream):
                self._online_recognizer.decode_stream(self._online_stream)

            partial = str(self._online_recognizer.get_result(self._online_stream) or "").strip()
            active = bool(self._utterance_chunks) or voiced or bool(partial)

            if not active:
                self._preroll.append(samples)
                return

            if not self._utterance_chunks and self._preroll:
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
            transducer_endpoint = bool(
                self._online_recognizer.is_endpoint(self._online_stream)
                and (bool(partial) or has_speech)
            )
            rms_endpoint = (
                not partial
                and has_speech
                and self._silent_chunks >= self.RMS_TRAILING_SILENCE_CHUNKS
            )
            length_cap = len(self._utterance_chunks) >= self.MAX_UTTERANCE_CHUNKS

            if transducer_endpoint or rms_endpoint or length_cap:
                final_to_emit = self._polish_utterance_locked()
                self._reset_segment_state_locked()
                partial_to_emit = None
            elif not partial and not has_speech and self._silent_chunks >= self.RMS_TRAILING_SILENCE_CHUNKS:
                # Brief ambient noise spike that never became speech: discard buffer.
                self._reset_segment_state_locked()

        if partial_to_emit:
            self.callback(partial_to_emit, True)
        if final_to_emit:
            self.callback(final_to_emit, False)

    def _local_recognition_loop(self) -> None:
        np = self._np
        pyaudio = getattr(self, "_pyaudio", None)
        if pyaudio is None:
            import pyaudio as _pyaudio

            pyaudio = _pyaudio
            self._pyaudio = pyaudio
        pa = pyaudio.PyAudio()
        stream = pa.open(
            format=pyaudio.paInt16,
            channels=1,
            rate=self.SAMPLERATE,
            input=True,
            frames_per_buffer=self.CHUNK,
        )
        stream.start_stream()

        try:
            while self._is_running:
                if not self._pause_event.is_set():
                    time.sleep(0.05)
                    continue
                data = stream.read(self.CHUNK, exception_on_overflow=False)
                if not self._pause_event.is_set():
                    continue
                samples = np.frombuffer(data, dtype=np.int16).astype(np.float32) / 32768.0
                self._process_audio_chunk(samples)

            if self._finalize_on_stop:
                self._flush_segment(emit=True)
        except Exception as exc:
            self._capture_error = exc
            _log.exception("Sherpa-ONNX capture failed")
        finally:
            self._is_running = False
            try:
                stream.stop_stream()
                stream.close()
            finally:
                pa.terminate()
        _log.info("Sherpa-ONNX local recognition loop ended")

    def _external_recognition_loop(self) -> None:
        pcm_queue = self._pcm_queue()
        try:
            while self._is_running:
                try:
                    item = pcm_queue.get(timeout=0.05)
                except queue.Empty:
                    continue
                if item is None:
                    break
                if not self._pause_event.is_set():
                    pcm_queue.clear()
                    continue
                self._consume_external_bytes(item)

            if self._finalize_on_stop:
                self._drain_external_queue(flush_partial=True)
                self._flush_segment(emit=True)
        except Exception as exc:
            self._capture_error = exc
            _log.exception("Sherpa-ONNX external stream processing failed")
        finally:
            self._is_running = False
        _log.info("Sherpa-ONNX external recognition loop ended")

    def start(self) -> None:
        if self._is_running:
            _log.warning("Sherpa-ONNX start: already running")
            return
        _log.info(
            "Sherpa-ONNX starting (source=%s, sensevoice_lang=%r)...",
            self.audio_source,
            getattr(self, "_sensevoice_lang", "") or "auto",
        )
        with self._decode_lock:
            self._online_stream = self._online_recognizer.create_stream()
            self._reset_segment_state_locked()
        self._pcm_queue().clear()
        self._finalize_on_stop = False
        self._capture_error = None
        self._pause_event.set()
        self._is_running = True
        target = (
            self._external_recognition_loop
            if self.audio_source == AUDIO_SOURCE_EXTERNAL
            else self._local_recognition_loop
        )
        self._thread = threading.Thread(
            target=target,
            name="sherpa_onnx_asr",
            daemon=True,
        )
        self._thread.start()
        _log.info("Sherpa-ONNX started")

    def stop(self) -> None:
        _log.info("Sherpa-ONNX stopping...")
        self._is_running = False
        self._pcm_queue().put_stop()
        if self._thread and self._thread.is_alive() and self._thread is not threading.current_thread():
            self._thread.join(timeout=5.0)
        self._thread = None
        self._pcm_queue().clear()
        _log.info("Sherpa-ONNX stopped")

    def finish(self) -> None:
        self._finalize_on_stop = True
        self.stop()
        if self._capture_error is not None:
            raise RuntimeError("Sherpa-ONNX could not finalize voice input") from self._capture_error

    def finish_hold(self, *, cancel: bool = False) -> bool:
        if not self._is_running:
            return False
        self._pause_event.clear()
        if self.audio_source == AUDIO_SOURCE_EXTERNAL:
            if cancel:
                self._pcm_queue().clear()
            else:
                self._drain_external_queue(flush_partial=True)
        self._flush_segment(emit=not cancel)
        return self._is_running

    def get_status(self) -> str:
        return "Running" if self._is_running else "Stopped"

    def pause(self) -> None:
        if self._is_running:
            _log.info("Sherpa-ONNX pause")
            self._pause_event.clear()
            self._pcm_queue().clear()
            self._flush_segment(emit=False)

    def resume(self) -> None:
        if self._is_running:
            _log.info("Sherpa-ONNX resume")
            with self._decode_lock:
                self._reset_segment_state_locked()
            self._pcm_queue().clear()
            self._pause_event.set()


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
