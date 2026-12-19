"""Whether a saved system prompt was written for replies that leave expressions to the director.

Such a prompt carries the director-mode sprite rule (``dialog.r_directed_lines``) in place of the
rule for choosing sprite numbers; it is looked for in every prompt language, because a saved prompt
keeps the language it was written in.
"""

from __future__ import annotations

from ai.llm.template.core import PROMPT_CATALOG
from sdk.lang import SUPPORTED_LANGS

DIRECTED_LINES_RULE_KEY = "dialog.r_directed_lines"


def template_writes_directed_lines(system: str) -> bool:
    """Whether ``system`` asks for ordinary characters' lines without sprite numbers."""
    text = str(system or "")
    return bool(text) and any(
        PROMPT_CATALOG.translate(DIRECTED_LINES_RULE_KEY, locale=locale) in text for locale in SUPPORTED_LANGS
    )


__all__ = ["DIRECTED_LINES_RULE_KEY", "template_writes_directed_lines"]
