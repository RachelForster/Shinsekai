"""User-input pipeline for plugins: processors, triggers, and hidden prompts.

``register_user_input_trigger`` hands plugins an ``emit_user_text`` callable.
Some triggers forward genuine user input (hotkeys, danmaku, serial ports);
others inject hidden instructions for the LLM (proactive / heartbeat prompts).
A plugin marks a hidden instruction explicitly with ``emit_user_text(text,
source=PLUGIN_PROMPT_SOURCE)``; the host then sends it to the LLM without ever
echoing it to the dialog box or the visible chat history.

``register_user_input_processor`` hooks are about what the human submitted, so
they only see :data:`sdk.messages.USER_INPUT_SOURCE` text; hidden instructions
from plugins skip them.
"""

from __future__ import annotations

from collections.abc import Callable
import logging
from queue import Queue
from typing import Any

from sdk.messages import USER_INPUT_SOURCE, UserInputMessage

logger = logging.getLogger(__name__)


def build_user_input_pipeline(
    mgr: Any,
    user_input_queue: Queue,
    *,
    sink: Callable[..., object] | None = None,
) -> Callable[..., bool]:
    """Build the user-input pipeline and return ``emit_user_text``.

    The same callable is handed to plugin triggers.  Text without ``source`` is
    genuine user input; any other source (e.g.
    :data:`sdk.messages.PLUGIN_PROMPT_SOURCE`) is an internal instruction that
    bypasses the user-input processors.  It returns False when the text was not
    accepted: a processor dropped it, or the user may not be disturbed now.
    """
    processors: list[Callable[[str], str | None]] = []

    def emit_user_text(
        text: str,
        *,
        attachments: list[dict[str, Any]] | None = None,
        source: str = USER_INPUT_SOURCE,
    ) -> bool:
        resolved_source = str(source or "").strip() or USER_INPUT_SOURCE
        t = text
        if resolved_source == USER_INPUT_SOURCE:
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
        if sink is not None:
            if resolved_source == USER_INPUT_SOURCE:
                sink(t, attachments=attachment_payloads)
            else:
                # The sink answers False when the turn may not run now (do-not-disturb, a busy user).
                return sink(t, attachments=attachment_payloads, source=resolved_source) is not False
        else:
            user_input_queue.put(
                UserInputMessage(
                    text=t,
                    attachments=attachment_payloads,
                    source=resolved_source,
                )
            )
        return True

    if mgr is not None:
        try:
            mgr.wire_user_input(emit_user_text, processors)
        except Exception:
            logger.exception("wire_user_input failed")
    return emit_user_text


__all__ = ["build_user_input_pipeline"]
