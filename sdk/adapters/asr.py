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
        - Shared fields such as language live in ``system_config`` / the main API tab form;
          schema holds backend-only extras.
    """

    def __init__(self, language: str, callback: TranscriptionCallback):
        self.language = language
        self.callback = callback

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
