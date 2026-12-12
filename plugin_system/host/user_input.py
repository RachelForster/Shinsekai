"""User-input pipeline for plugins: processors, triggers, and hidden prompts.

``register_user_input_trigger`` hands plugins an ``emit_user_text`` callable.
Some triggers forward genuine user input (hotkeys, danmaku, serial ports);
others inject hidden instructions for the LLM (proactive / heartbeat prompts).
Hidden instructions must reach the LLM without ever being echoed to the dialog
box or the visible chat history, so the host tags them with
:data:`sdk.messages.PLUGIN_PROMPT_SOURCE`.

New plugins declare intent explicitly with ``emit_user_text(text,
source=PLUGIN_PROMPT_SOURCE)``.  Plugins released before that keyword existed
are recognised by the fixed protocol header they prefix to their instructions.
"""

from __future__ import annotations

from collections.abc import Callable
import logging
from queue import Queue
from typing import Any

from sdk.messages import PLUGIN_PROMPT_SOURCE, USER_INPUT_SOURCE, UserInputMessage

logger = logging.getLogger(__name__)

# Protocol headers (not user-facing copy) emitted by plugins that predate the
# ``source=`` keyword.  ``shinsekai_heartbeat`` prefixes every proactive,
# study-supervision and monologue instruction with this header.
LEGACY_PLUGIN_PROMPT_PREFIXES: tuple[str, ...] = ("[心跳·",)


def resolve_trigger_source(text: str, source: str | None = None) -> str:
    """Return the pipeline source tag for one trigger emission."""
    explicit = str(source or "").strip()
    if explicit:
        return explicit
    stripped = str(text or "").lstrip()
    if stripped.startswith(LEGACY_PLUGIN_PROMPT_PREFIXES):
        return PLUGIN_PROMPT_SOURCE
    return USER_INPUT_SOURCE


def build_user_input_pipeline(
    mgr: Any,
    user_input_queue: Queue,
    *,
    sink: Callable[..., None] | None = None,
) -> Callable[..., bool]:
    """Build the user-input pipeline and return ``emit_user_text``.

    The returned callable submits genuine user input.  Plugin triggers receive a
    separate callable that tags hidden instructions with
    :data:`sdk.messages.PLUGIN_PROMPT_SOURCE` so they reach the LLM without
    being shown in the dialog box or visible history.
    """
    processors: list[Callable[[str], str | None]] = []

    def emit_user_text(
        text: str,
        *,
        attachments: list[dict[str, Any]] | None = None,
        source: str = USER_INPUT_SOURCE,
    ) -> bool:
        t = text
        for proc in processors:
            try:
                out = proc(t)
            except Exception:
                logger.exception("user_input processor failed")
                return False
            if out is None:
                return False
            t = out
        attachment_payloads = list(attachments or [])
        resolved_source = str(source or USER_INPUT_SOURCE).strip() or USER_INPUT_SOURCE
        if sink is not None:
            if resolved_source == USER_INPUT_SOURCE:
                sink(t, attachments=attachment_payloads)
            else:
                sink(t, attachments=attachment_payloads, source=resolved_source)
        else:
            user_input_queue.put(
                UserInputMessage(
                    text=t,
                    attachments=attachment_payloads,
                    source=resolved_source,
                )
            )
        return True

    def emit_trigger_text(
        text: str,
        *,
        attachments: list[dict[str, Any]] | None = None,
        source: str | None = None,
    ) -> bool:
        return emit_user_text(
            text,
            attachments=attachments,
            source=resolve_trigger_source(text, source),
        )

    if mgr is not None:
        try:
            mgr.wire_user_input(emit_trigger_text, processors)
        except Exception:
            logger.exception("wire_user_input failed")
    return emit_user_text


__all__ = [
    "LEGACY_PLUGIN_PROMPT_PREFIXES",
    "build_user_input_pipeline",
    "resolve_trigger_source",
]
