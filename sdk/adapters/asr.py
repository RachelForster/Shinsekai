from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Callable

TranscriptionCallback = Callable[[str, bool], None]

AUDIO_SOURCE_LOCAL = "local"
AUDIO_SOURCE_EXTERNAL = "external"


def normalize_audio_source(raw: str | None) -> str:
    """Normalize an ASR audio source identifier to 'local' or 'external'."""
    value = str(raw or "").strip().lower()
    if not value or value == AUDIO_SOURCE_LOCAL:
        return AUDIO_SOURCE_LOCAL
    if value in {AUDIO_SOURCE_EXTERNAL, "client"}:
        return AUDIO_SOURCE_EXTERNAL
    raise ValueError(f"Unsupported ASR audio source: {raw!r}")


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
        self._audio_source: str = AUDIO_SOURCE_LOCAL

    @property
    def audio_source(self) -> str:
        return getattr(self, "_audio_source", AUDIO_SOURCE_LOCAL)

    def supports_external_audio(self) -> bool:
        """Return True if this adapter can consume external 16kHz mono PCM chunks."""
        return False

    def set_audio_source(self, source: str) -> None:
        """Configure whether this adapter reads from the local mic or external PCM."""
        normalized = normalize_audio_source(source)
        if normalized == AUDIO_SOURCE_EXTERNAL and not self.supports_external_audio():
            raise NotImplementedError(
                "This ASR adapter does not support external audio streaming."
            )
        self._audio_source = normalized

    def feed_audio(self, pcm_int16_16k: bytes) -> None:
        """Feed 16kHz mono signed 16-bit little-endian PCM bytes into the decoder."""
        del pcm_int16_16k
        raise NotImplementedError(
            "This ASR adapter does not support external audio streaming."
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
