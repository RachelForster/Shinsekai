"""Whether replies leave ordinary characters' expression and motion to the stage director.

With the director on, a reply in a format that can (``DialogOutputFormat.writes_directed_lines``)
writes its characters' lines with a short ``act`` note and no sprite or motion; the director picks
those per line. Sprites chosen by description (``semantic`` media mode) stay with the reply.
"""

from __future__ import annotations

from core.messaging.formats.registry import resolve_dialog_format


def writes_directed_lines(*, director_enabled: bool, output_format: str | None, media_selection_mode: str | None) -> bool:
    """Whether replies in ``output_format`` leave expression and motion to an enabled director."""
    if director_enabled is not True:
        return False
    if str(media_selection_mode or "").strip().lower() == "semantic":
        return False
    return resolve_dialog_format(output_format).writes_directed_lines is True


__all__ = ["writes_directed_lines"]
