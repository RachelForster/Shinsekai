"""User-input pipeline for plugins: processors, triggers, and hidden prompts.

``register_user_input_trigger`` hands plugins an ``emit_user_text`` callable.
Some triggers forward genuine user input (hotkeys, danmaku, serial ports);
others inject hidden instructions for the LLM (proactive / heartbeat prompts).
Hidden instructions must reach the LLM without ever being echoed to the dialog
box or the visible chat history, so the host tags them with
:data:`sdk.messages.PLUGIN_PROMPT_SOURCE`.

New plugins declare intent explicitly with ``emit_user_text(text,
source=PLUGIN_PROMPT_SOURCE)``.  Known plugins released before that keyword
existed are recognised by the fixed protocol header they prefix to their
instructions; the header is only trusted from those plugins' own triggers, so
genuine user text forwarded by other triggers (danmaku, serial ports, ...) is
never hidden.
"""

from __future__ import annotations

from collections.abc import Callable
import inspect
import logging
from queue import Queue
from typing import Any

from sdk.messages import PLUGIN_PROMPT_SOURCE, USER_INPUT_SOURCE, UserInputMessage

logger = logging.getLogger(__name__)

# Protocol headers (not user-facing copy) emitted by plugins that predate the
# ``source=`` keyword, keyed by plugin id.  The heartbeat companion prefixes
# every proactive, study-supervision and monologue instruction with this header;
# installed copies register as ``shinsekai_heartbeat`` (its package directory)
# or by the manifest's reverse-domain id, so both are listed.
LEGACY_PLUGIN_PROMPT_PREFIXES: dict[str, tuple[str, ...]] = {
    "io.github.hard_to_tell.heartbeat_companion": ("[心跳·",),
    "shinsekai_heartbeat": ("[心跳·",),
}


def resolve_trigger_source(text: str, source: str | None = None, *, plugin_id: str = "") -> str:
    """Return the pipeline source tag for one trigger emission of ``plugin_id``."""
    explicit = str(source or "").strip()
    if explicit:
        return explicit
    prefixes = LEGACY_PLUGIN_PROMPT_PREFIXES.get(str(plugin_id or ""), ())
    if prefixes and str(text or "").lstrip().startswith(prefixes):
        return PLUGIN_PROMPT_SOURCE
    return USER_INPUT_SOURCE


def _accepts_keyword(func: Callable[..., Any], name: str) -> bool:
    try:
        parameters = inspect.signature(func).parameters.values()
    except (TypeError, ValueError):
        return False
    return any(p.name == name or p.kind is inspect.Parameter.VAR_KEYWORD for p in parameters)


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

    def emit_for_plugin(plugin_id: str) -> Callable[..., bool]:
        def emit_trigger_text(
            text: str,
            *,
            attachments: list[dict[str, Any]] | None = None,
            source: str | None = None,
        ) -> bool:
            return emit_user_text(
                text,
                attachments=attachments,
                source=resolve_trigger_source(text, source, plugin_id=plugin_id),
            )

        return emit_trigger_text

    if mgr is not None:
        try:
            if _accepts_keyword(mgr.wire_user_input, "emit_for_plugin"):
                mgr.wire_user_input(emit_for_plugin(""), processors, emit_for_plugin=emit_for_plugin)
            else:
                mgr.wire_user_input(emit_for_plugin(""), processors)
        except Exception:
            logger.exception("wire_user_input failed")
    return emit_user_text


__all__ = [
    "LEGACY_PLUGIN_PROMPT_PREFIXES",
    "build_user_input_pipeline",
    "resolve_trigger_source",
]
