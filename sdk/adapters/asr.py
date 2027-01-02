from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

TranscriptionCallback = Callable[[str, bool], None]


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
class OfflineASRResult:
    """Structured transcript, emotion, audio event, and prosody output."""

    transcript: str
    language: str = ""
    emotion: str = ""
    emotion_confidence: float = 0.0
    emotion_scores: dict[str, float] = field(default_factory=dict)
    audio_event: str = ""
    duration_seconds: float = 0.0
    prosody: VoiceProsody | None = None


class OfflineASRAdapter(ABC):
    """Abstract offline speech-to-text adapter for pre-recorded audio clips."""

    @classmethod
    def get_config_schema(cls) -> dict[str, dict]:
        """Metadata for adapter-specific options; empty ``{}`` means none."""
        return {}

    @abstractmethod
    def transcribe_samples(
        self,
        samples_16k: Any,
        *,
        duration_seconds: float | None = None,
        language: str = "auto",
    ) -> OfflineASRResult:
        """Transcribe an in-memory 16kHz mono float32 waveform."""

    @abstractmethod
    def transcribe_file(
        self,
        path: str | Path,
        *,
        language: str = "auto",
    ) -> OfflineASRResult:
        """Decode and transcribe an audio file."""


class ASRAdapter(ABC):
    """Abstract streaming speech-to-text adapter.

    Base defaults and conventions:
        - ``__init__(language, callback)``: Both required; no defaults at this ABC level.
        - ``get_config_schema()``: Returns ``{}`` by default; non-empty schema follows
          ``LLMAdapter.get_config_schema`` meta keys.
        - Adapters that want the host to manage capture/threading should subclass
          :class:`SyncPcmASRAdapter` instead of spawning worker threads themselves.
        - Shared fields such as language live in ``system_config`` / the main API tab form;
          schema holds backend-only extras.
    """

    def __init__(self, language: str, callback: TranscriptionCallback):
        self.language = language
        self.callback = callback

    def accepts_audio_stream(self) -> bool:
        """Return True when this adapter decodes pushed 16kHz mono PCM via ``feed_audio``."""
        return False

    def requires_decode_worker(self) -> bool:
        """Return True when ``start``/``feed_audio``/``finish`` should run on a host worker thread."""
        return False

    def feed_audio(self, pcm_int16_16k: bytes) -> None:
        """Feed 16kHz mono signed 16-bit little-endian PCM bytes into the decoder."""
        del pcm_int16_16k
        raise NotImplementedError(
            "This ASR adapter manages its own audio capture and does not accept pushed PCM."
        )

    @classmethod
    def get_config_schema(cls) -> dict[str, dict]:
        """Metadata for adapter-specific options; empty ``{}`` means none."""
        return {}

    @abstractmethod
    def start(self) -> None:
        pass

    @abstractmethod
    def stop(self) -> None:
        pass

    def finish(self) -> None:
        """Stop capture, publishing any buffered final transcript before returning.

        Adapters with a decoder buffer should override this. The compatibility
        default stops capture; callers can retain the latest partial transcript.
        """
        self.stop()

    def finish_hold(self, *, cancel: bool = False) -> bool:
        """Finish one push-to-talk capture and report whether it stayed warm.

        The compatibility path keeps the historical stop-on-release behaviour.
        Adapters whose model/recorder is expensive to recreate may override this,
        pause capture without releasing those resources, and return ``True`` so
        the next hold resumes the existing session.
        """
        if cancel:
            self.stop()
        else:
            self.finish()
        return False

    @abstractmethod
    def get_status(self) -> str:
        pass

    @abstractmethod
    def pause(self) -> None:
        pass

    @abstractmethod
    def resume(self) -> None:
        pass


class SyncPcmASRAdapter(ASRAdapter):
    """Thread-free synchronous base class for 16kHz Int16 PCM stream decoders.

    Subclasses implement pure single-threaded decoding hooks (``decode_pcm`` plus
    optional ``open_stream``/``flush_stream``/``reset_stream``/``close_stream``) and
    rely on the host's single decode worker thread for queuing and serialization.
    """

    def __init__(self, language: str, callback: TranscriptionCallback):
        super().__init__(language, callback)
        self._is_running = False
        self._paused = False

    def accepts_audio_stream(self) -> bool:
        return True

    def requires_decode_worker(self) -> bool:
        return True

    def open_stream(self) -> None:
        """Prepare decoder state when a recognition session starts."""

    @abstractmethod
    def decode_pcm(self, pcm_int16_16k: bytes) -> None:
        """Decode pushed 16kHz mono signed 16-bit little-endian PCM bytes synchronously."""

    def flush_stream(self, *, emit: bool = True) -> None:
        """Finalize any buffered audio/partial segment and reset segment state."""
        del emit

    def reset_stream(self) -> None:
        """Discard partial speech state on pause/resume without emitting."""
        self.flush_stream(emit=False)

    def close_stream(self) -> None:
        """Release per-session stream buffers when recognition stops."""
        self.reset_stream()

    def keep_warm_on_hold(self) -> bool:
        """Return True when push-to-talk release should keep model/session warm."""
        return False

    def start(self) -> None:
        if getattr(self, "_is_running", False):
            return
        self.open_stream()
        self._is_running = True
        self._paused = False

    def feed_audio(self, pcm_int16_16k: bytes) -> None:
        if (
            not getattr(self, "_is_running", False)
            or getattr(self, "_paused", False)
            or not pcm_int16_16k
        ):
            return
        self.decode_pcm(pcm_int16_16k)

    def pause(self) -> None:
        if not getattr(self, "_is_running", False):
            return
        self._paused = True
        self.reset_stream()

    def resume(self) -> None:
        if not getattr(self, "_is_running", False):
            return
        self.reset_stream()
        self._paused = False

    def stop(self) -> None:
        self._is_running = False
        self._paused = False
        self.close_stream()

    def finish(self) -> None:
        if not getattr(self, "_is_running", False):
            return
        self._paused = True
        self.flush_stream(emit=True)
        self.stop()

    def finish_hold(self, *, cancel: bool = False) -> bool:
        if not getattr(self, "_is_running", False):
            return False
        if self.keep_warm_on_hold():
            self._paused = True
            self.flush_stream(emit=not cancel)
            return bool(getattr(self, "_is_running", False))
        if cancel:
            self.stop()
        else:
            self.finish()
        return False

    def get_status(self) -> str:
        return "Running" if getattr(self, "_is_running", False) else "Stopped"
