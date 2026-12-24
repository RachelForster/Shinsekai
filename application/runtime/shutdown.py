"""Resilient application shutdown orchestration."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from core.chat_history.sqlite_session_store import close_all_session_stores
from sdk.hooks import iter_shutdown_hooks


def shutdown_chat_runtime(
    *,
    workflow: Any | None = None,
    services: Any | None = None,
    pre_shutdown: Callable[[], None] | None = None,
    settle_playback: Callable[[], None] | None = None,
    plugin_shutdown: Callable[[], None] | None = None,
    tts_shutdown: Callable[[], None] | None = None,
    save_history: Callable[[], None] | None = None,
    save_background: Callable[[], None] | None = None,
    emit_session_closed: Callable[[], None] | None = None,
    close_stream_sink: Callable[[], None] | None = None,
    on_error: Callable[[str, Exception], None] | None = None,
) -> list[tuple[str, Exception]]:
    """Run chat runtime shutdown steps in a resilient, testable sequence.

    ``pre_shutdown`` quiesces event producers before session closure is
    published. ``settle_playback`` runs once the workers (and with them playback)
    have stopped, before runtimes close and the history is saved. Each step is
    attempted even if an earlier one fails. Callers may provide an ``on_error``
    hook for logging.
    """

    steps: list[tuple[str, Callable[[], None]]] = []
    if pre_shutdown is not None:
        steps.append(("pre_shutdown", pre_shutdown))
    if emit_session_closed is not None:
        steps.append(("emit_session_closed", emit_session_closed))
    if workflow is not None and hasattr(workflow, "stop"):
        steps.append(("workflow_stop", workflow.stop))
    if settle_playback is not None:
        steps.append(("settle_playback", settle_playback))
    close_runtimes = (
        getattr(services, "close_runtimes", None) if services is not None else None
    )
    if services is not None:
        if callable(close_runtimes):
            steps.append(("application_services_close_runtimes", close_runtimes))
        else:
            steps.append(("application_services_close", services.close))
    # Persist the conversation before plugin and memory shutdown hooks. Those
    # hooks may perform network work, and the parent process may enforce an
    # overall shutdown deadline.
    if save_history is not None:
        steps.append(("save_history", save_history))
    steps.extend(iter_shutdown_hooks())
    if plugin_shutdown is not None:
        steps.append(("plugin_shutdown", plugin_shutdown))
    if tts_shutdown is not None:
        steps.append(("tts_shutdown", tts_shutdown))
    if save_background is not None:
        steps.append(("save_background", save_background))
    steps.append(("close_session_stores", close_all_session_stores))
    if services is not None and callable(close_runtimes):
        steps.append(("application_services_close", services.close))
    if close_stream_sink is not None:
        steps.append(("close_stream_sink", close_stream_sink))

    errors: list[tuple[str, Exception]] = []
    for name, action in steps:
        try:
            action()
        except Exception as exc:
            errors.append((name, exc))
            if on_error is not None:
                on_error(name, exc)
    return errors
