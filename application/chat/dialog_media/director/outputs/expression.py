"""The expression (sprite) a line is shown with, picked from the character's labelled sprites.

Asked only with the director switch on and at least two expressions to choose from; the reply's
own pick, when it is one of them, is the hint. A pick outside the list is dropped.
"""

from __future__ import annotations

from collections.abc import Mapping
import json
from typing import Any

from ai.llm.template.session import (
    DirectorAnswerField,
    DirectorMaterial,
    DirectorPromptPart,
    DirectorRule,
)
from application.chat.dialog_media.director.registry import (
    DirectorOutput,
    LineToDirect,
    OutputAsk,
    SpriteChoices,
    director_output,
)
from application.chat.dialog_media.stage_cue_answers import accept_sprite, sprite_key
from application.runtime.latency.probe import counted
from sdk.logging import get_logger
from sdk.messages import LLMDialogMessage

logger = get_logger(__name__)


def expression_parts(choices: SpriteChoices, hint: str = "") -> tuple[DirectorPromptPart, ...]:
    """The prompt parts that offer ``choices`` (and the reply's pick ``hint``, when given)."""
    if not choices:
        return ()
    listed = json.dumps(dict(choices), ensure_ascii=False, separators=(",", ":"))
    parts: list[DirectorPromptPart] = [
        DirectorRule("expression_rule", "session.stage_cues_expression_rule", 52),
        DirectorAnswerField("sprite", 52),
        DirectorMaterial("sprites", "session.stage_cues_user_sprites", listed, 70),
    ]
    if hint.strip():
        parts.append(DirectorMaterial("sprite_hint", "session.stage_cues_user_sprite_hint", hint, 80))
    return tuple(parts)


@director_output
class ExpressionOutput(DirectorOutput):
    output_id = "expression"
    order = 52

    def ask(self, line: LineToDirect) -> OutputAsk | None:
        choices = tuple(line.sprite_choices) if line.director_enabled else ()
        if len(choices) < 2:
            return None
        written = sprite_key(line.message.asset_id)
        hint = next((sprite for sprite, _label in choices if sprite_key(sprite) == written), "")
        return OutputAsk(self.output_id, expression_parts(choices, hint), choices)

    def apply(
        self,
        ask: OutputAsk,
        answer: Mapping[str, Any],
        message: LLMDialogMessage,
        speech: str,
    ) -> dict[str, Any]:
        if sprite_key(answer.get("sprite")) in ("", "-1"):
            return {}
        sprite = accept_sprite(answer.get("sprite"), ask.data)
        if sprite is None:
            logger.warning(
                "Stage director picked an expression that was not offered; the reply's choice is kept",
                extra=counted("stage_cues.sprite_rejected", reason="not_offered"),
            )
            return {}
        return {"asset_id": sprite} if sprite_key(sprite) != sprite_key(message.asset_id) else {}


__all__ = ["ExpressionOutput", "expression_parts"]
