"""The stage director's part in one chat session, decided once when the session starts.

Changing the director switch takes effect the next time a conversation is entered: the system prompt
was written for one mode (``writes_directed_lines``), so the session keeps that mode to the end.

* ``enabled``: the director runs. The switch was on when the session started, or the system prompt
  was written for it (a prompt edited by hand keeps its mode; it is not regenerated).
* ``directed_lines``: replies leave ordinary characters' expression and motion to the director.
* ``prompt_directed``: the system prompt itself asks for that. When it does not (edited by hand, or
  saved before), each request says so in a block instead (``needs_prompt_block``).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from ai.llm.template.dialog.directed_lines import template_writes_directed_lines
from config.providers.llm_features import stage_director_enabled
from core.messaging.formats import writes_directed_lines
from sdk.logging import get_logger

logger = get_logger(__name__)


@dataclass(frozen=True, slots=True)
class DirectorMode:
    enabled: bool = False
    directed_lines: bool = False
    prompt_directed: bool = False

    @property
    def needs_prompt_block(self) -> bool:
        """The replies leave expressions to the director but the system prompt does not say so."""
        return self.directed_lines and not self.prompt_directed


def decide_director_mode(
    config: Any,
    system: str,
    *,
    output_format: str | None,
    media_selection_mode: str | None,
) -> DirectorMode:
    """The session's mode from the switch as it is now and the system prompt it starts with."""
    switch = stage_director_enabled(config)
    prompt_directed = template_writes_directed_lines(system)
    enabled = switch or prompt_directed
    directed = writes_directed_lines(
        director_enabled=enabled,
        output_format=output_format,
        media_selection_mode=media_selection_mode,
    )
    if prompt_directed and not directed:
        logger.warning(
            "The system prompt leaves expressions to the stage director, but this session's format or "
            "media mode cannot; the replies' own sprites are used",
            extra={"event": "stage_director.prompt_mode_unusable"},
        )
    elif prompt_directed and not switch:
        logger.info(
            "The stage director is off, but this session's system prompt (edited by hand) leaves expressions to it; "
            "the director runs for this session",
            extra={"event": "stage_director.kept_for_prompt"},
        )
    return DirectorMode(enabled=enabled, directed_lines=directed, prompt_directed=prompt_directed)


def director_mode_of(source: Any) -> DirectorMode | None:
    """The mode a session decided (on its launch arguments or runtime); ``None`` when none was."""
    mode = getattr(source, "director_mode", None)
    return mode if isinstance(mode, DirectorMode) else None


__all__ = ["DirectorMode", "decide_director_mode", "director_mode_of"]
