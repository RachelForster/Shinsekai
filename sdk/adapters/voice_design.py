"""Provider-independent text-to-voice design contract."""

from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True, slots=True)
class VoiceDesignRequest:
    description: str
    text: str
    lang: str
    model: str = ""
    speaker_id: str = ""
    remaining: int | None = None


@dataclass(frozen=True)
class VoiceDesignPreview:
    """Keep a reusable voice_id separate from a temporary provider preview_id."""

    audio: bytes
    voice_id: str = ""
    preview_id: str = ""


class VoiceDesignAdapter(Protocol):
    def design(self, request: VoiceDesignRequest) -> list[VoiceDesignPreview]:
        """Return encoded samples. Some providers also create a remote voice."""
        ...
