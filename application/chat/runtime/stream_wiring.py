"""Wire realtime input, ASR, and commands into a chat session."""

from __future__ import annotations

from dataclasses import dataclass
import logging
from typing import Any

from application.chat.runtime.commands import (
    ChatCommandBindings,
    ChatCommandDispatcher,
    ChatCommandUiBindings,
)
from application.chat.history.state import chat_history
from core.chat_history.storage import legacy_active_history_branch, read_active_chat_history
from application.chat.presentation.assets import StreamingHistoryPresenter
from application.runtime.context import resolve_pending_tool_confirmation
from application.runtime.turn_latency import INPUT_KIND_TEXT, INPUT_KIND_VOICE, latency_probe
from application.chat.dialog_media.replay import enqueue_latest_media_replay
from application.chat.runtime.turn_input_pause import AsrTurnPause
from core.media.chat_attachments import resolve_chat_attachments
from sdk.messages import USER_INPUT_SOURCE


logger = logging.getLogger(__name__)


@dataclass(slots=True)
class StreamingSessionBindings:
    """Runtime collaborators created for one streaming chat session."""

    runtime_asr: Any
    submit_text: Any
    last_user_message: dict[str, object]
    command_dispatcher: Any = None
    asr_pause: AsrTurnPause | None = None


def wire_streaming_session(
    *,
    args: Any,
    config: Any,
    startup: Any,
    transport: Any,
    runtime: Any,
    ui_updates: Any,
    chat_turn_service: Any,
    shutdown_session: Any,
    translate: Any,
    create_asr_adapter: Any,
    save_history: Any,
    capability_commands: Any = None,
) -> StreamingSessionBindings:
    """Connect realtime adapters to transport-neutral chat use cases."""

    wiring = _StreamingSessionWiring(
        args=args,
        config=config,
        startup=startup,
        transport=transport,
        runtime=runtime,
        ui_updates=ui_updates,
        chat_turn_service=chat_turn_service,
        shutdown_session=shutdown_session,
        translate=translate,
        create_asr_adapter=create_asr_adapter,
        save_history=save_history,
        capability_commands=capability_commands,
    )
    return wiring.wire()


class _StreamingSessionWiring:
    def __init__(
        self,
        *,
        args: Any,
        config: Any,
        startup: Any,
        transport: Any,
        runtime: Any,
        ui_updates: Any,
        chat_turn_service: Any,
        shutdown_session: Any,
        translate: Any,
        create_asr_adapter: Any,
        save_history: Any,
        capability_commands: Any = None,
    ) -> None:
        self.args = args
        self.config = config
        self.startup = startup
        self.transport = transport
        self.runtime = runtime
        self.ui_updates = ui_updates
        self.chat_turn_service = chat_turn_service
        self.shutdown_session = shutdown_session
        self.translate = translate
        self.create_asr_adapter = create_asr_adapter
        self.save_history = save_history
        self.capability_commands = capability_commands
        self.last_user_message: dict[str, object] = {
            "attachments": [],
            "text": "",
        }
        self.emit_user_text: Any | None = None
        self.runtime_asr: Any | None = None
        self.asr_pause: AsrTurnPause | None = None

    def _accept_plugin_input(self, text: str, **options: Any) -> object:
        """User text as always; a host-initiated turn reports whether it may run (False: dropped)."""
        source = options.get("source") or USER_INPUT_SOURCE
        if source == USER_INPUT_SOURCE:
            return self.chat_turn_service.submit(text, **options)
        return self.chat_turn_service.schedule_turn(text, **options)

    def wire(self) -> StreamingSessionBindings:
        from sdk.desktop_only import is_mobile

        if self.runtime.input_queue is None:
            self.emit_user_text = None
        elif is_mobile():
            self.emit_user_text = self.chat_turn_service.submit
        else:
            try:
                from plugin_system.host import wire_user_input_plugins

                self.emit_user_text = wire_user_input_plugins(
                    self.runtime.input_queue,
                    sink=self._accept_plugin_input,
                )
            except ModuleNotFoundError:
                self.emit_user_text = self.chat_turn_service.submit
        story_hooks = getattr(self.startup.llm_manager, "story_prompt_hooks", None)
        if story_hooks is not None:
            story_hooks.publish = lambda story: self.transport.emit({"type": "story.state.replace", "story": story})
            story_hooks.branch_id = lambda: legacy_active_history_branch(self.args.history)
        self.runtime_asr = self._create_streaming_asr()
        self.asr_pause = AsrTurnPause(self.runtime_asr)
        self.asr_pause.attach(self.chat_turn_service)
        self._bind_asr_presentation_hooks()
        command_dispatcher = self._create_command_dispatcher()
        add_history_listener = getattr(command_dispatcher, "add_history_mutated_listener", None)
        if callable(add_history_listener):
            add_history_listener(self._on_history_mutated)
        self.transport.bind_command_dispatcher(command_dispatcher)
        bind_audio = getattr(self.transport, "bind_audio_chunk_handler", None)
        if callable(bind_audio):
            bind_audio(self.runtime_asr.feed_audio)
        return StreamingSessionBindings(
            runtime_asr=self.runtime_asr,
            submit_text=self.submit_runtime_text,
            last_user_message=self.last_user_message,
            command_dispatcher=command_dispatcher,
            asr_pause=self.asr_pause,
        )

    def submit_runtime_text(
        self,
        text: str,
        *,
        attachments: list[dict[str, object]] | None = None,
        ignore_unavailable_attachments: bool = False,
        notify_key: str | None = "main.notify_submitted",
        input_kind: str = INPUT_KIND_TEXT,
    ) -> bool:
        value = str(text or "").strip()
        try:
            resolved = resolve_chat_attachments(attachments)
        except (OSError, ValueError):
            if not ignore_unavailable_attachments:
                raise
            resolved = []
            for attachment in attachments or []:
                try:
                    resolved.extend(resolve_chat_attachments([attachment]))
                except (OSError, ValueError):
                    continue
        if not value and not resolved:
            return False
        payloads = [attachment.to_payload() for attachment in resolved]
        self.last_user_message["text"] = value
        self.last_user_message["attachments"] = payloads
        if self.emit_user_text is None:
            if notify_key:
                self.ui_updates.post_notification(self.translate("main.notify_chat"))
            return False
        # Marked before delivery: the LLM worker may start the turn before emit returns.
        latency_probe.mark_user_input(input_kind)
        accepted = self.emit_user_text(value, attachments=payloads)
        if accepted is False:
            return False
        if notify_key:
            self.ui_updates.post_notification(self.translate(notify_key))
        return True

    def _create_streaming_asr(self) -> Any:
        from ai.asr.streaming_controller import StreamingASRController

        return StreamingASRController(
            adapter_factory=self.create_asr_adapter,
            emit_event=self.transport.emit,
            submit_final=self._submit_asr_text,
            on_loading_changed=self._set_asr_loading,
            on_error=self._report_asr_error,
            resume_delay_seconds=0.5,
        )

    def _submit_asr_text(self, text: str) -> bool:
        # Held before delivery: the LLM worker may begin the turn before submit returns.
        hold = self.asr_pause.hold_input() if self.asr_pause is not None else None
        accepted = self.submit_runtime_text(text, notify_key=None, input_kind=INPUT_KIND_VOICE)
        if not accepted:
            if hold is not None:
                self.asr_pause.release(hold)
            return False
        if self.chat_turn_service.options.batch_enabled:
            self.chat_turn_service.flush()
        self.transport.emit({"type": "status.change", "status": "generating"})
        return True

    def _set_asr_loading(self, loading: bool) -> None:
        if loading:
            self.ui_updates.post_busy_bar(
                self.translate("desktop.mic_loading_model"),
                0.0,
                kind="system",
            )
        else:
            self.ui_updates.hide_busy_bar()

    def _report_asr_error(self, operation: str, exc: BaseException) -> None:
        logger.error(
            "Streaming ASR %s failed",
            operation,
            exc_info=(type(exc), exc, exc.__traceback__),
            extra={"event": "asr.streaming.failed", "operation": operation},
        )
        self.ui_updates.post_notification(str(exc))

    def _bind_asr_presentation_hooks(self) -> None:
        """A voice that starts pauses recognition for the open turn; it resumes when that turn
        ends (``AsrTurnPause``), or when a reply finishes outside the turn service."""
        original_finished = self.ui_updates.post_llm_reply_finished
        pause = self.asr_pause
        self.ui_updates.post_pause_asr = pause.hold_for_playback

        def finish_and_resume() -> None:
            original_finished()
            pause.reply_finished()

        self.ui_updates.post_llm_reply_finished = finish_and_resume

    def _on_history_mutated(self, reason: str) -> None:
        # Clear, revert and reroll drop input that was submitted but not yet taken as a turn,
        # and output still being made for the old history (a CG picture).
        if self.asr_pause is not None:
            self.asr_pause.drop_input()
        invalidate = getattr(self.chat_turn_service, "invalidate_output", None)
        if reason in {"clear", "revert", "reroll"} and callable(invalidate):
            invalidate()

    def _create_command_dispatcher(self) -> ChatCommandDispatcher:
        ui_worker = self.runtime.ui_worker
        if getattr(ui_worker, "replay", None) is not None:
            ui_worker.replay.ui = self.ui_updates

        def handle_playback_signal(
            playback_id: str,
            playback_state: str,
            error: str,
            renderer_id: str,
        ) -> None:
            ui_worker.handle_playback_signal(
                playback_id,
                playback_state,
                error,
                renderer_id=renderer_id,
            )

        return ChatCommandDispatcher(
            bindings=ChatCommandBindings(
                submit_text=self.submit_runtime_text,
                can_submit_text=lambda: self.emit_user_text is not None,
                shutdown_session=self.shutdown_session,
                resolve_tool_confirmation=resolve_pending_tool_confirmation,
                ui=ChatCommandUiBindings(
                    clear_options=lambda: self.transport.emit(
                        {"type": "options.clear"}
                    ),
                    sync_history=self._sync_stream_history,
                    notify=self.ui_updates.post_notification,
                    clear_tool_confirmation=self._clear_tool_confirmation,
                    handle_playback_signal=(
                        handle_playback_signal
                        if ui_worker is not None
                        and hasattr(ui_worker, "handle_playback_signal")
                        else None
                    ),
                    skip_speech=(
                        ui_worker.skip_speech
                        if ui_worker is not None and hasattr(ui_worker, "skip_speech")
                        else None
                    ),
                ),
                translate=self.translate,
                persist_history=lambda messages: self.save_history(self.args.history, messages),
                replay_media=lambda messages: enqueue_latest_media_replay(
                    read_active_chat_history(self.args.history) if self.args.history else messages,
                    dialog_queue=self.runtime.dialog_queue,
                    opencc=self.runtime.opencc,
                    player_name=str(getattr(self.args, "player_character", "") or ""),
                ),
            ),
            config=self.config,
            llm_manager=self.startup.llm_manager,
            runtime_asr=self.runtime_asr,
            asr_pause=self.asr_pause,
            chat_turn_service=self.chat_turn_service,
            chat_history=chat_history,
            last_user_message=self.last_user_message,
            presentation_queue=self.runtime.presentation_queue,
            history_argument=self.args.history,
            history_presenter=StreamingHistoryPresenter(self.ui_updates),
            tts_manager=self.startup.tts_manager,
            voice_archive=getattr(self.ui_updates, "voice_archive", None),
            replay=getattr(ui_worker, "replay", None),
            capability_commands=self.capability_commands,
        )

    def _sync_stream_history(self) -> None:
        if hasattr(self.ui_updates, "sync_history_entries"):
            self.ui_updates.sync_history_entries()

    def _clear_tool_confirmation(self, confirmation_id: str) -> None:
        if hasattr(self.ui_updates, "clear_tool_confirmation"):
            self.ui_updates.clear_tool_confirmation(confirmation_id)
