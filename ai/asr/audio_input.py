"""Host-owned local microphone capture producing 16kHz mono Int16 PCM chunks."""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable
from typing import Any

_log = logging.getLogger(__name__)

AUDIO_SOURCE_LOCAL = "local"
AUDIO_SOURCE_EXTERNAL = "external"


def normalize_audio_source(raw: str | None) -> str:
    """Normalize an ASR audio source identifier to ``'local'`` or ``'external'``."""
    value = str(raw or "").strip().lower()
    if not value or value == AUDIO_SOURCE_LOCAL:
        return AUDIO_SOURCE_LOCAL
    if value in {AUDIO_SOURCE_EXTERNAL, "client"}:
        return AUDIO_SOURCE_EXTERNAL
    raise ValueError(f"Unsupported ASR audio source: {raw!r}")


class LocalMicAudioInput:
    """Read 16kHz mono Int16 PCM from the host PyAudio input device."""

    def __init__(
        self,
        *,
        on_chunk: Callable[[bytes], None],
        on_error: Callable[[BaseException], None] | None = None,
        samplerate: int = 16000,
        chunk_samples: int = 1600,
        pyaudio_module: Any = None,
    ) -> None:
        self._on_chunk = on_chunk
        self._on_error = on_error
        self._samplerate = int(samplerate)
        self._chunk_samples = int(chunk_samples)
        self._pyaudio = pyaudio_module
        self._lock = threading.Lock()
        self._pause_event = threading.Event()
        self._pause_event.set()
        self._running = False
        self._thread: threading.Thread | None = None
        self._pa: Any = None
        self._stream: Any = None

    @property
    def is_running(self) -> bool:
        return self._running

    def _load_pyaudio(self) -> Any:
        if self._pyaudio is None:
            import pyaudio as _pyaudio

            self._pyaudio = _pyaudio
        return self._pyaudio

    @staticmethod
    def _cleanup_resources(stream: Any, pa: Any) -> None:
        if stream is not None:
            try:
                stream.stop_stream()
            except Exception:
                pass
            try:
                stream.close()
            except Exception:
                pass
        if pa is not None:
            try:
                pa.terminate()
            except Exception:
                pass

    def start(self) -> None:
        with self._lock:
            if self._running:
                return
            pyaudio = self._load_pyaudio()
            pa = pyaudio.PyAudio()
            stream: Any = None
            try:
                stream = pa.open(
                    format=pyaudio.paInt16,
                    channels=1,
                    rate=self._samplerate,
                    input=True,
                    frames_per_buffer=self._chunk_samples,
                )
                stream.start_stream()
            except BaseException:
                self._cleanup_resources(stream, pa)
                raise

            self._pa = pa
            self._stream = stream
            self._pause_event.set()
            self._running = True
            thread = threading.Thread(
                target=self._read_loop,
                args=(stream, pa),
                name="shinsekai-local-mic",
                daemon=True,
            )
            self._thread = thread
        thread.start()

    def _read_loop(self, stream: Any, pa: Any) -> None:
        try:
            while self._running:
                if not self._pause_event.is_set():
                    time.sleep(0.05)
                    continue
                data = stream.read(self._chunk_samples, exception_on_overflow=False)
                if not self._running or not self._pause_event.is_set() or not data:
                    continue
                self._on_chunk(bytes(data))
        except Exception as exc:
            if self._running:
                _log.exception("Host local microphone read failed")
                callback = self._on_error
                if callback is not None:
                    try:
                        callback(exc)
                    except Exception:
                        _log.debug("Local mic error callback failed", exc_info=True)
        finally:
            with self._lock:
                self._running = False
                if self._stream is stream:
                    self._stream = None
                if self._pa is pa:
                    self._pa = None
            self._cleanup_resources(stream, pa)

    def pause(self) -> None:
        self._pause_event.clear()

    def resume(self) -> None:
        self._pause_event.set()

    def stop(self) -> None:
        with self._lock:
            self._running = False
            self._pause_event.set()
            thread = self._thread
            self._thread = None
        if (
            thread is not None
            and thread.is_alive()
            and thread is not threading.current_thread()
        ):
            thread.join(timeout=5.0)
        with self._lock:
            stream = self._stream
            pa = self._pa
            self._stream = None
            self._pa = None
        self._cleanup_resources(stream, pa)
