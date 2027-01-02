"""Values exchanged while preparing character speech."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from sdk.messages import LLMDialogMessage
from .resolver import ResolvedSpriteAsset


@dataclass(frozen=True, slots=True)
class TtsGenerationRequest:
    """Inputs needed to synthesize or retrieve audio for one dialog message."""

    runtime: Any
    character: Any
    character_name: str
    message: LLMDialogMessage
    sprite: ResolvedSpriteAsset
    # Called at most once when synthesis ran but gave no audio (a line with nothing to say is not a failure).
    on_failed: Callable[[], None] | None = None
    # True once the line's turn was cancelled: no further segment is synthesized, a late one is dropped.
    cancelled: Callable[[], bool] | None = None
