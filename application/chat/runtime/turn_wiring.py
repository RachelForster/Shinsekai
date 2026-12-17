"""Application composition for the framework-neutral chat turn service."""

from __future__ import annotations

from collections.abc import Callable

from application.runtime.latency.probe import latency_probe
from application.runtime.latency.turns import TURN_INTERRUPTED
from core.messaging.chat_turn_service import (
    BatchState,
    ChatTurnOptions,
    ChatTurnService,
    TurnHandle,
)


def create_chat_turn_service(
    *,
    config: object,
    user_input_queue: object | None,
    dialog_queue: object | None,
    presentation_queue: object | None,
    llm_manager: object | None,
    ui_worker: object | None,
    ui_updates: object | None,
    on_state_change: Callable[[BatchState], None] | None = None,
) -> ChatTurnService:
    """Adapt host managers and queues to the service's callback ports."""
    api_config = getattr(getattr(config, "config", None), "api_config", None)
    options = ChatTurnOptions(
        interrupt_enabled=bool(getattr(api_config, "interrupt_enabled", True)),
        batch_enabled=bool(getattr(api_config, "is_batch_input_enabled", False)),
        batch_idle_seconds=float(getattr(api_config, "batch_input_timeout", 5.0)),
        batch_separator=str(getattr(api_config, "batch_input_separator", "\n---\n")),
    )

    def deliver(
        text: str,
        *,
        attachments: list[dict[str, object]] | None = None,
        source: str | None = None,
    ) -> None:
        if user_input_queue is None:
            return
        from sdk.messages import USER_INPUT_SOURCE, UserInputMessage

        user_input_queue.put(
            UserInputMessage(
                text=text,
                attachments=list(attachments or []),
                source=str(source or USER_INPUT_SOURCE),
            )
        )

    def clear_queue(queue: object | None) -> Callable[[], None]:
        def clear() -> None:
            if queue is None:
                return
            method = getattr(queue, "clear", None)
            if callable(method):
                method()

        return clear

    def has_pending_work() -> bool:
        return any(queue is not None and not queue.empty() for queue in (dialog_queue, presentation_queue))

    def report_interrupt(turn: TurnHandle, dispatch_seconds: float) -> None:
        latency_probe.interrupted(turn.id, dispatch_seconds)
        latency_probe.turn_ended(turn, TURN_INTERRUPTED)

    return ChatTurnService(
        sink=deliver,
        options=options,
        on_state_change=on_state_change,
        cancel_current=getattr(llm_manager, "cancel_current_chat", None),
        clear_buffered_delivery=clear_queue(user_input_queue),
        clear_pending=(clear_queue(dialog_queue), clear_queue(presentation_queue)),
        stop_playback=getattr(ui_worker, "skip_speech", None),
        hide_status=getattr(ui_updates, "hide_busy_bar", None),
        has_pending_work=has_pending_work,
        on_interrupted=report_interrupt,
    )
