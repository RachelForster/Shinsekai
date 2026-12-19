"""Dispatch transport-neutral commands for an active chat session."""

from __future__ import annotations

from collections.abc import Callable, Mapping, MutableSequence
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any, Protocol

from application.chat.history.state import (
    clear_chat_history,
    pop_last_assistant_turn_payload,
    revert_chat_history,
)
from application.chat.runtime.history_edit_guard import HistoryEditGuards, guarded_history_edit
from application.runtime.context import try_get_app_runtime
from core.chat_history.storage import (
    chat_history_active_path,
    remove_chat_history_storage,
)


class SubmitRuntimeText(Protocol):
    def __call__(
        self,
        text: str,
        *,
        attachments: list[dict[str, object]] | None = None,
        ignore_unavailable_attachments: bool = False,
        notify_key: str | None = "main.notify_submitted",
    ) -> bool: ...


class TranslateText(Protocol):
    def __call__(self, key: str, **kwargs: object) -> str: ...


@dataclass(frozen=True, slots=True)
class ChatCommandRequest:
    """A command after its transport envelope has been parsed."""

    type: str
    payload: object = None
    command_id: str = ""


@dataclass(frozen=True, slots=True)
class ChatCommandResult:
    """Transport-neutral execution result used to build an acknowledgement."""

    ok: bool
    error: str = ""
    error_code: str = ""
    http_status: int = 0


@dataclass(frozen=True, slots=True)
class ChatCommandUiBindings:
    """Presentation ports needed by command use cases."""

    clear_options: Callable[[], None]
    sync_history: Callable[[], None]
    notify: Callable[[str], None]
    clear_tool_confirmation: Callable[[str], None]
    handle_playback_signal: Callable[[str, str, str, str], None] | None = None
    skip_speech: Callable[[], None] | None = None


@dataclass(frozen=True, slots=True)
class ChatCommandBindings:
    """Session ports and state composed by the process entry point."""

    submit_text: SubmitRuntimeText
    can_submit_text: Callable[[], bool]
    shutdown_session: Callable[[], None]
    resolve_tool_confirmation: Callable[[str, str], bool]
    ui: ChatCommandUiBindings
    translate: TranslateText
    persist_history: Callable[[list[Any]], object] = lambda _messages: None
    replay_media: Callable[[list[Any]], None] = lambda _messages: None


class ChatCommandDispatcher:
    """Execute all realtime chat commands without knowing WebSocket details."""

    def __init__(
        self,
        *,
        bindings: ChatCommandBindings,
        config: Any,
        llm_manager: Any,
        runtime_asr: Any,
        chat_turn_service: Any,
        chat_history: MutableSequence[Any],
        last_user_message: Mapping[str, object],
        presentation_queue: Any,
        history_argument: str = "",
        history_presenter: Any = None,
        tts_manager: Any = None,
        voice_archive: Any = None,
        replay: Any = None,
        capability_commands: Mapping[str, Callable[[object], None]] | None = None,
        on_history_mutated: Callable[[str], None] | None = None,
        asr_pause: Any = None,
    ) -> None:
        self.bindings = bindings
        self.config = config
        self.llm_manager = llm_manager
        self.runtime_asr = runtime_asr
        # Submitted input keeps recognition paused until the turn it starts ends (AsrTurnPause).
        self._hold_asr_for_input = getattr(asr_pause, "hold_input", None) or (lambda: runtime_asr.pause_for_turn())
        self._drop_asr_input = getattr(asr_pause, "drop_input", None) or (lambda: None)
        self.chat_turn_service = chat_turn_service
        self.chat_history = chat_history
        self.last_user_message = last_user_message
        self.presentation_queue = presentation_queue
        self.history_argument = str(history_argument or "")
        self.history_presenter = history_presenter
        self.tts_manager = tts_manager
        self.voice_archive = voice_archive
        self.replay = replay
        self._history_mutated_listeners: list[Callable[[str], None]] = (
            [on_history_mutated] if callable(on_history_mutated) else []
        )
        self._free_text_guards: list[Callable[[], None]] = []
        self.history_edit_guards = HistoryEditGuards()  # entered around revert and clear
        self._user_input_interceptors: list[
            Callable[[str, list[dict[str, Any]]], tuple[bool, str | None]]
        ] = []

        self._handlers: dict[str, Callable[[object], None]] = {
            "replay-start": lambda payload: self.replay.start(payload),
            "replay-control": lambda payload: self.replay.control(payload),
            "replay-voice": lambda payload: self.replay.voice(payload),
            "close-session": self._close_session,
            "send-message": self._send_message,
            "submit-option": self._submit_option,
            "update-turn-options": self._update_turn_options,
            "chat-input-state": self._update_input_state,
            "flush-input-batch": self._flush_input_batch,
            "cancel-input-batch": self._cancel_input_batch,
            "audio-playback-signal": self._handle_playback_signal,
            "set-voice-archive": self._set_voice_archive,
            "save-history-voice": self._save_history_voice,
            "skip-speech": self._skip_speech,
            "dialog-advance": self._skip_speech,
            "pause-asr": self._pause_asr,
            "resume-asr": self._resume_asr,
            "begin-asr-hold": self._begin_asr_hold,
            "finish-asr-hold": self._finish_asr_hold,
            "cancel-asr-hold": self._cancel_asr_hold,
            "reroll": self._reroll,
            "clear-history": self._clear_history,
            "change-voice-language": self._change_voice_language,
            "revert-history": self._revert_history,
        }
        if capability_commands:
            self._handlers.update(capability_commands)

    def add_history_mutated_listener(self, callback: Callable[[str], None]) -> None:
        if callable(callback) and callback not in self._history_mutated_listeners:
            self._history_mutated_listeners.append(callback)

    def add_free_text_guard(self, guard: Callable[[], None]) -> None:
        if callable(guard) and guard not in self._free_text_guards:
            self._free_text_guards.append(guard)

    def add_user_input_interceptor(
        self,
        interceptor: Callable[[str, list[dict[str, Any]]], tuple[bool, str | None]],
    ) -> None:
        if callable(interceptor) and interceptor not in self._user_input_interceptors:
            self._user_input_interceptors.append(interceptor)

    def _ensure_free_text_allowed(self) -> None:
        for guard in tuple(self._free_text_guards):
            guard()

    def _notify_history_mutated(self, reason: str) -> None:
        for listener in tuple(self._history_mutated_listeners):
            try:
                listener(reason)
            except Exception:
                pass

    def execute(self, request: ChatCommandRequest) -> ChatCommandResult:
        """Execute one request and convert failures into an ack-ready result."""

        try:
            if self.replay is not None and self.replay.active and request.type in {
                "send-message", "submit-option", "reroll", "clear-history", "revert-history",
                "begin-asr-hold", "resume-asr", "flush-input-batch", "behavior-command",
            }:
                raise ValueError("回放期间无法推进或修改对话，请先退出回放")
            handler = self._handlers.get(request.type)
            if handler is None:
                raise ValueError(f"未知实时聊天命令：{request.type}")
            handler(request.payload)
            return ChatCommandResult(ok=True)
        except Exception as exc:
            error = str(exc)
            error_code = str(getattr(exc, "error_code", "") or "")
            raw_status = getattr(exc, "http_status", 0) or 0
            http_status = int(raw_status) if isinstance(raw_status, int) else 0
            self.bindings.ui.notify(error)
            return ChatCommandResult(
                ok=False,
                error=error,
                error_code=error_code,
                http_status=http_status,
            )

    def _close_session(self, _payload: object) -> None:
        self.bindings.shutdown_session()

    def _set_voice_archive(self, payload: object) -> None:
        if self.voice_archive is None or not isinstance(payload, bool):
            raise ValueError("语音存档设置无效")
        self.voice_archive.set_enabled(payload)
        self.bindings.ui.sync_history()

    def _save_history_voice(self, payload: object) -> None:
        if self.voice_archive is None or not isinstance(payload, str):
            raise ValueError("语音记录无效")
        self.voice_archive.save_voice(payload)
        self.bindings.ui.sync_history()
        self.bindings.ui.notify("语音已保存")

    def _run_user_input_interceptors(
        self, text: str, attachments: list[dict[str, Any]]
    ) -> tuple[bool, str]:
        for interceptor in tuple(self._user_input_interceptors):
            handled, next_text = interceptor(text, list(attachments))
            if handled:
                self._hold_asr_for_input()
                return True, text
            if next_text is not None:
                text = str(next_text)
        return False, text

    def _send_message(self, payload: object) -> None:
        if isinstance(payload, Mapping):
            raw_attachments = payload.get("attachments")
            text = str(payload.get("text") or "")
            attachments = (
                list(raw_attachments) if isinstance(raw_attachments, list) else []
            )
            has_attachment_list = True
        else:
            text = str(payload or "")
            attachments = []
            has_attachment_list = False

        handled, text = self._run_user_input_interceptors(text, attachments)
        if handled:
            return

        self._ensure_free_text_allowed()
        self._hold_asr_for_input()
        extra = {"attachments": attachments} if has_attachment_list or attachments else {}
        if self.bindings.submit_text(text, **extra, notify_key=None) is False:
            self._drop_asr_input()

    def _submit_option(self, payload: object) -> None:
        if isinstance(payload, Mapping) and payload.get("kind") == "tool-confirmation":
            confirmation_id = str(payload.get("confirmationId") or "").strip()
            action = str(payload.get("action") or "").strip().casefold()
            if (
                not confirmation_id
                or len(confirmation_id) > 128
                or action not in {"confirm", "cancel"}
            ):
                raise ValueError("Tool confirmation response is invalid.")
            if not self.bindings.resolve_tool_confirmation(confirmation_id, action):
                raise ValueError(
                    "Tool confirmation is stale or does not match the active prompt."
                )
            self.bindings.ui.clear_tool_confirmation(confirmation_id)
            return
        if isinstance(payload, Mapping):
            raise ValueError("Option selection must be a string.")
        text = str(payload or "")
        handled, text = self._run_user_input_interceptors(text, [])
        if handled:
            return
        self._ensure_free_text_allowed()
        self._hold_asr_for_input()
        if self.bindings.submit_text(text) is False:
            self._drop_asr_input()

    def _update_turn_options(self, payload: object) -> None:
        if not isinstance(payload, Mapping):
            raise ValueError("Chat turn options must be an object.")
        interrupt_enabled = payload.get("interruptEnabled")
        batch_enabled = payload.get("batchEnabled")
        batch_idle_seconds = payload.get("batchIdleSeconds")
        if not isinstance(interrupt_enabled, bool) or not isinstance(
            batch_enabled, bool
        ):
            raise ValueError("Chat turn switches must be boolean values.")
        if isinstance(batch_idle_seconds, bool) or not isinstance(
            batch_idle_seconds, (int, float)
        ):
            raise ValueError("Batch input timeout must be numeric.")
        timeout = float(batch_idle_seconds)
        if not 0.3 <= timeout <= 120.0:
            raise ValueError("Batch input timeout must be between 0.3 and 120 seconds.")

        self.chat_turn_service.update_options(
            replace(
                self.chat_turn_service.options,
                interrupt_enabled=interrupt_enabled,
                batch_enabled=batch_enabled,
                batch_idle_seconds=timeout,
            )
        )
        api_config = self.config.config.api_config.model_copy(deep=True)
        api_config.interrupt_enabled = interrupt_enabled
        api_config.is_batch_input_enabled = batch_enabled
        api_config.batch_input_timeout = timeout
        self.config.config.api_config = api_config

    def _update_input_state(self, payload: object) -> None:
        if not isinstance(payload, Mapping):
            raise ValueError("Chat input state must be an object.")
        self.chat_turn_service.input_changed(
            has_text=bool(payload.get("hasText")),
            composing=bool(payload.get("composing")),
        )

    def _flush_input_batch(self, _payload: object) -> None:
        self._ensure_free_text_allowed()
        self.chat_turn_service.flush()

    def _cancel_input_batch(self, _payload: object) -> None:
        self.chat_turn_service.cancel_pending_batch()
        self._drop_asr_input()

    def _handle_playback_signal(self, payload: object) -> None:
        if not isinstance(payload, Mapping):
            raise ValueError("Audio playback signal must be an object.")
        playback_id = str(payload.get("playbackId") or "").strip()
        renderer_id = str(payload.get("rendererId") or "").strip()
        playback_state = str(payload.get("state") or "").strip()
        error = str(payload.get("error") or "")
        if not playback_id or not renderer_id or playback_state not in {
            "started", "finished", "interrupted", "failed",
        }:
            raise ValueError("Audio playback signal is invalid.")
        if self.bindings.ui.handle_playback_signal is None:
            raise RuntimeError("Audio playback controller is unavailable.")
        self.bindings.ui.handle_playback_signal(playback_id, playback_state, error, renderer_id)

    def _skip_speech(self, _payload: object) -> None:
        if self.bindings.ui.skip_speech is not None:
            self.bindings.ui.skip_speech()

    @staticmethod
    def _asr_start_kwargs(payload: object) -> dict[str, str]:
        if isinstance(payload, Mapping) and str(
            payload.get("audioSource") or ""
        ).strip().lower() in {"client", "external"}:
            return {
                "audio_source": "external",
                "owner_renderer_id": str(payload.get("rendererId") or "").strip(),
            }
        return {}

    def _pause_asr(self, payload: object) -> None:
        if isinstance(payload, Mapping) and payload.get("reason") == "client_disconnected":
            self.runtime_asr.user_pause(expected_owner=str(payload.get("rendererId") or "").strip())
            return
        self.runtime_asr.user_pause()

    def _resume_asr(self, payload: object) -> None:
        self.runtime_asr.user_resume(**self._asr_start_kwargs(payload))

    def _begin_asr_hold(self, payload: object) -> None:
        self._ensure_free_text_allowed()
        if not self.bindings.can_submit_text():
            raise ValueError("当前无法开始语音输入。")
        self.runtime_asr.begin_hold(**self._asr_start_kwargs(payload))

    def _finish_asr_hold(self, _payload: object) -> None:
        self.runtime_asr.finish_hold()

    def _cancel_asr_hold(self, _payload: object) -> None:
        self.runtime_asr.finish_hold(cancel=True)

    def _reroll(self, _payload: object) -> None:
        messages = self.llm_manager.get_messages()
        strip_orphaned = getattr(self.llm_manager, "_strip_orphaned_tool_calls", None)
        if callable(strip_orphaned):
            strip_orphaned()
        has_journal = (
            getattr(getattr(self.llm_manager, "_history", None), "journal", None)
            is not None
        )
        if self.history_argument or has_journal:
            reroll_payload = pop_last_assistant_turn_payload(
                self.chat_history,
                messages,
                llm_manager=self.llm_manager,
                history_path=self.history_argument,
            )
            if self.history_argument:
                self.bindings.persist_history(self.llm_manager.get_messages())
        else:
            reroll_payload = pop_last_assistant_turn_payload(self.chat_history, messages)
        reroll_text = str(reroll_payload.get("text") or "")
        reroll_attachments = list(reroll_payload.get("attachments") or [])
        if not reroll_text and not reroll_attachments:
            reroll_text = str(self.last_user_message.get("text") or "")
            reroll_attachments = list(self.last_user_message.get("attachments") or [])
        self.bindings.ui.clear_options()
        self.bindings.ui.sync_history()
        self._resync_session_outfits()
        self._notify_history_mutated("reroll")
        if (reroll_text or reroll_attachments) and self.bindings.can_submit_text():
            self.bindings.submit_text(
                reroll_text,
                attachments=reroll_attachments,
                ignore_unavailable_attachments=True,
                notify_key=None,
            )
            self.bindings.ui.notify(self.bindings.translate("main.notify_reroll"))

    @guarded_history_edit("clear")
    def _clear_history(self, _payload: object) -> None:
        if self.presentation_queue is None:
            raise RuntimeError("聊天历史清理队列未就绪。")
        self.chat_turn_service.cancel_pending_batch()
        if self.history_argument:
            history_target = str(chat_history_active_path(self.history_argument))
            remove_chat_history_storage(self.history_argument)
        else:
            history_target = str(Path("data/chat_history") / "_temp.json")
        clear_chat_history(history_target, self.presentation_queue, self.llm_manager)
        self.bindings.ui.clear_options()
        self.bindings.ui.sync_history()
        self._resync_session_outfits()
        self._notify_history_mutated("clear")

    def _change_voice_language(self, payload: object) -> None:
        voice_language = str(payload or "").strip().lower()
        if not voice_language:
            raise ValueError("语音语言不能为空。")
        if self.tts_manager is not None:
            self.tts_manager.set_language(voice_language)
        voice_labels = {
            "auto": "template.voice_lang_auto",
            "en": "template.voice_lang_en",
            "zh": "template.voice_lang_zh",
            "ja": "template.voice_lang_ja",
            "yue": "template.voice_lang_yue",
        }
        system_config = self.config.config.system_config.model_copy(deep=True)
        system_config.voice_language = voice_language
        self.config.config.system_config = system_config
        self.config.save_system_config()
        language_label = self.bindings.translate(
            voice_labels.get(voice_language, "template.voice_lang_en")
        )
        self.bindings.ui.notify(
            self.bindings.translate(
                "desktop.menu.notify_voice_language",
                lang=language_label,
            )
        )

    @guarded_history_edit("revert")
    def _revert_history(self, payload: object) -> None:
        index = int(payload)
        self.chat_turn_service.cancel_pending_batch()
        revert_chat_history(
            index,
            llm_manager=self.llm_manager,
            hist=self.chat_history,
            window=self.history_presenter,
            **({"history_path": self.history_argument} if self.history_argument else {}),
        )
        messages = self.llm_manager.get_messages()
        self.bindings.replay_media(messages)
        if self.history_argument:
            self.bindings.persist_history(messages)
        self.bindings.ui.clear_options()
        self.bindings.ui.sync_history()
        self._resync_session_outfits()
        self._notify_history_mutated("revert")

    @staticmethod
    def _resync_session_outfits() -> None:
        rt = try_get_app_runtime()
        controller = getattr(rt, "outfit_controller", None) if rt is not None else None
        resync = getattr(controller, "resync_from_session_store", None)
        if callable(resync):
            resync()
