"""Application composition for the framework-neutral chat turn service."""

from __future__ import annotations

from collections.abc import Callable

from application.chat.runtime.busy_gate import BusyUserGate
from application.runtime.context import try_get_app_runtime
from application.runtime.latency.probe import latency_probe
from application.runtime.turn_output import clear_turn_output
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
        expires_at: float | None = None,
        ticket_id: int | None = None,
        turn_key: str | None = None,
    ) -> None:
        if user_input_queue is None:
            return
        from sdk.messages import USER_INPUT_SOURCE, UserInputMessage

        user_input_queue.put(
            UserInputMessage(
                text=text,
                attachments=list(attachments or []),
                source=str(source or USER_INPUT_SOURCE),
                expires_at=expires_at,
                ticket_id=ticket_id,
                turn_key=turn_key,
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

    def has_queued_input() -> bool:
        """Input delivered but not finished by the LLM worker (it calls task_done after generating)."""
        if user_input_queue is None:
            return False
        unfinished = getattr(user_input_queue, "unfinished_tasks", None)
        if isinstance(unfinished, int):
            return unfinished > 0
        return not user_input_queue.empty()

    def report_interrupt(turn: TurnHandle, dispatch_seconds: float) -> None:
        latency_probe.interrupted(turn.id, dispatch_seconds)

    service = ChatTurnService(
        sink=deliver,
        options=options,
        on_state_change=on_state_change,
        cancel_current=getattr(llm_manager, "cancel_current_chat", None),
        clear_buffered_delivery=clear_queue(user_input_queue),
        # A CG still on its way outlives an interrupt; only close, revert, reroll and clear drop it.
        clear_pending=(clear_queue(dialog_queue), lambda: clear_turn_output(presentation_queue)),
        stop_playback=getattr(ui_worker, "skip_speech", None),
        hide_status=getattr(ui_updates, "hide_busy_bar", None),
        has_pending_work=has_pending_work,
        has_queued_input=has_queued_input,
        on_interrupted=report_interrupt,
        first_output_gate=agent_report_gate,
        chatter_gate=BusyUserGate(),
    )
    service.add_turn_listener(on_end=latency_probe.turn_ended)
    return service


def agent_report_gate(turn: TurnHandle, *, quiet: bool, claim: bool) -> bool:
    """Ask the session's delegated-task reporter, if any, before a task turn's first line."""
    from application.chat.capabilities.agent_delegation import AGENT_REPORTS_SLOT

    reports = AGENT_REPORTS_SLOT.get(try_get_app_runtime())
    gate = getattr(reports, "first_output_gate", None)
    return True if gate is None else bool(gate(turn, quiet=quiet, claim=claim))
