from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Callable

TranscriptionCallback = Callable[[str, bool], None]


class ASRAdapter(ABC):
    """Abstract streaming speech-to-text adapter.

    Base defaults and conventions:
        - ``__init__(language, callback)``: Both required; no defaults at this ABC level.
        - ``get_config_schema()``: Returns ``{}`` by default; non-empty schema follows
          ``LLMAdapter.get_config_schema`` meta keys.
        - Modern stream adapters override ``accepts_audio_stream()`` to return ``True``
          and consume 16kHz mono signed 16-bit LE PCM pushed into ``feed_audio()``
          regardless of whether audio originates from a local mic or remote client.
        - Shared fields such as language live in ``system_config`` / the main API tab form;
          schema holds backend-only extras.
    """

    def __init__(self, language: str, callback: TranscriptionCallback):
        self.language = language
        self.callback = callback

    def accepts_audio_stream(self) -> bool:
        """Return True when this adapter decodes pushed 16kHz mono PCM via ``feed_audio``."""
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
