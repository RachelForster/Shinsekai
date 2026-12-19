"""Whether a saved system prompt was written for the other stage-director mode.

The main prompt is written either for replies that pick their characters' sprites, or for replies
that leave expression and motion to the stage director (``writes_directed_lines``). The director
switch decides which on entering a conversation; a saved prompt written for the other one is then
regenerated, unless it was edited by hand (that one keeps its text, and the session reads its mode
from it).
"""

from __future__ import annotations

from typing import Any

from ai.llm.template.dialog.directed_lines import template_writes_directed_lines
from config.providers.llm_features import stage_director_enabled
from core.messaging.formats import writes_directed_lines


def system_prompt_mode_stale(
    config: Any,
    system: str,
    *,
    output_format: str | None,
    media_selection_mode: str | None,
) -> bool:
    """Whether ``system`` was written for the other mode than the director switch now asks for."""
    if not str(system or "").strip():
        return False
    wanted = writes_directed_lines(
        director_enabled=stage_director_enabled(config),
        output_format=output_format,
        media_selection_mode=media_selection_mode,
    )
    return template_writes_directed_lines(system) != wanted


__all__ = ["system_prompt_mode_stale"]
