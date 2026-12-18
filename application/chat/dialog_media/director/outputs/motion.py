"""A sprite motion for a line that has none yet.

With the director switch on it is asked for every line without a motion; off, only for a
two-step voice engine that says so (``TTSAdapter.two_step_sprite_motion``).
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from ai.llm.template.session import DirectorAnswerField, DirectorPromptPart, DirectorRule
from application.chat.dialog_media.director.registry import (
    DirectorOutput,
    LineToDirect,
    OutputAsk,
    director_output,
)
from core.messaging.stage_effects import normalize_character_motion
from sdk.messages import LLMDialogMessage

CHARACTER_MOTION_VALUES_KEY = "dialog.character_motion_values"
"""The motions a sprite can make, each with what it shows: one entry for every prompt that offers them."""

MOTION_PARTS: tuple[DirectorPromptPart, ...] = (
    DirectorRule(
        "motion_rule", "session.stage_cues_motion_rule", 50, catalog_params=(("motions", CHARACTER_MOTION_VALUES_KEY),)
    ),
    DirectorAnswerField("motion", 50),
)


@director_output
class MotionOutput(DirectorOutput):
    output_id = "motion"
    order = 50

    def ask(self, line: LineToDirect) -> OutputAsk | None:
        if normalize_character_motion(getattr(line.message, "motion", "")):
            return None
        if not (line.director_enabled or getattr(line.tts_adapter, "two_step_sprite_motion", False) is True):
            return None
        return OutputAsk(self.output_id, MOTION_PARTS)

    def apply(
        self,
        ask: OutputAsk,
        answer: Mapping[str, Any],
        message: LLMDialogMessage,
        speech: str,
    ) -> dict[str, Any]:
        motion = normalize_character_motion(answer.get("motion"))
        return {"motion": motion} if motion else {}


__all__ = ["CHARACTER_MOTION_VALUES_KEY", "MOTION_PARTS", "MotionOutput"]
