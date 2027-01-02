"""Independent command handlers and extensible dispatch with shared delivery policy."""

from __future__ import annotations
from typing import Any
from pathlib import Path
from collections.abc import Callable
import uuid
from urllib.parse import quote

from core.chat_history.storage import (
    chat_history_active_path,
    remove_chat_history_storage,
)
from core.chat_history.models import without_synthetic_internal_messages
from core.chat_history.text import history_payload_to_plain_text
from core.media.chat_attachments import (
    resolve_chat_attachments,
    chat_attachment_display_text,
)
from core.story import SelectChoice
from sdk.exception import AppError
from sdk.host.path_utils import reject_control_chars
from application.chat.host.media_asr_commands import (  # noqa: F401
    advance,
    audio_playback,
    begin_asr_hold,
    dismiss_cg,
    dismiss_plugin_page,
    forward_current,
    pause_asr,
    reroll,
    resume_asr,
    skip_speech,
    voice_archive_command,
    voice_language,
)
from application.chat.host.ports import HistoryPort, StorySelectionPort


class CommandContext:
    def __init__(
        self,
        state: Any,
        body: dict[str, Any],
        snapshot: Callable[..., dict],
        runtime_commands: set[str],
    ) -> None:
        self.state, self.body, self.snapshot, self.runtime_commands = (
            state,
            body,
            snapshot,
            runtime_commands,
        )
        self.command = str(body.get("type") or "").strip()
        self.history_raw = str(state.chat_session.get("historyPath") or "").strip()
        self.session_id = str(state.chat_session.get("sessionId") or "").strip()
        self.chat_stream = getattr(state, "chat_stream", None)

    def forward(
        self,
        next_status: str,
        next_message: str = "",
        *,
        message_key: str = "",
        message_params: dict[str, Any] | None = None,
        session_patch: dict[str, Any] | None = None,
        snapshot_patch: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        if self.command not in self.runtime_commands:
            raise AppError(
                "chat_unknown_runtime_command",
                params={"command": self.command},
                fallback_message=f"Unknown runtime chat command: {self.command}",
                http_status=400,
            )
        if not self.session_id or self.chat_stream is None:
            raise AppError(
                "chat_session_not_connected",
                fallback_message="The current chat session is not connected to the live stream.",
                http_status=400,
            )
        runtime_command = dict(self.body)
        runtime_command["cmdId"] = str(self.body.get("cmdId") or uuid.uuid4().hex)
        if not self.chat_stream.send_command(self.session_id, runtime_command):
            raise AppError(
                "chat_session_not_ready",
                fallback_message="The live chat session is not ready to send commands.",
                http_status=400,
            )
        if session_patch:
            self.state.chat_session = {**self.state.chat_session, **session_patch}
        clean_message_key = str(message_key or "").strip()
        clean_message_params = dict(message_params) if message_params else None
        next_snapshot: dict[str, Any] = {
            "numericInfo": next_status,
            "sessionClosedReason": "",
            "status": next_status,
        }
        current_snapshot = self.chat_stream.get_snapshot(self.session_id)
        if (
            isinstance(current_snapshot, dict)
            and str(current_snapshot.get("sessionClosedReason") or "").strip()
        ):
            next_snapshot["notificationText"] = ""
        if next_message or clean_message_key:
            next_snapshot["dialogText"] = next_message
            next_snapshot["dialogHtml"] = None
            next_snapshot["characterName"] = ""
            next_snapshot["dialogErrorCode"] = None
            next_snapshot["dialogErrorParams"] = None
            next_snapshot["dialogMessageKey"] = clean_message_key or None
            next_snapshot["dialogMessageParams"] = (
                clean_message_params if clean_message_key else None
            )
        if snapshot_patch:
            next_snapshot.update(snapshot_patch)
        self.chat_stream.update_session_snapshot(self.session_id, next_snapshot)
        extra_patch = dict(snapshot_patch or {})
        if clean_message_key:
            extra_patch["dialogMessageKey"] = clean_message_key
            if clean_message_params:
                extra_patch["dialogMessageParams"] = clean_message_params
        return self.snapshot(
            self.state, next_status, next_message, extra=extra_patch or None
        )

    def current_snapshot(self) -> dict[str, Any]:
        if self.session_id and self.chat_stream is not None:
            snapshot = self.chat_stream.get_snapshot(self.session_id)
            if isinstance(snapshot, dict):
                return snapshot
        return {}

    def current_status(self) -> str:
        return str(self.current_snapshot().get("status") or "").strip() or "idle"


CommandHandler = Callable[[CommandContext], dict[str, Any]]


class ChatCommandRouter:
    """Extend by registering a handler; dispatch and transport policy stay fixed."""

    def __init__(self, snapshot: Callable[..., dict]) -> None:
        self.snapshot = snapshot
        self.handlers: dict[str, CommandHandler] = {}
        self.runtime_commands: set[str] = set()

    def register(
        self, command: str, handler: CommandHandler, *, runtime: bool = True
    ) -> None:
        if not command or not callable(handler):
            raise ValueError("A command name and callable handler are required.")
        if command in self.handlers:
            raise ValueError(f"Command already registered: {command}")
        self.handlers[command] = handler
        if runtime:
            self.runtime_commands.add(command)

    def handle(self, state: Any, body: dict[str, Any]) -> dict[str, Any]:
        context = CommandContext(state, body, self.snapshot, self.runtime_commands)
        service = getattr(state, "chat_replay_service", None)
        if service is not None and service.is_active() and context.command in {
            "send-message", "submit-option", "reroll", "clear-history", "revert-history",
            "begin-asr-hold", "resume-asr", "flush-input-batch", "behavior-command",
        }:
            raise AppError(
                "chat_replay_blocks_mutation",
                fallback_message="Cannot advance or modify the chat during replay. Exit replay first.",
                http_status=400,
            )
        handler = self.handlers.get(context.command)
        if handler is None:
            raise AppError(
                "chat_unknown_command",
                params={"command": context.command},
                fallback_message=f"Unknown chat command: {context.command}",
                http_status=400,
            )
        return handler(context)


class HistoryCommands:
    def __init__(
        self,
        *,
        history: HistoryPort,
        download_file: Callable[[Any], Path],
        issue_download: Callable[[Any, Path], str],
        discard_story: Callable[[Any], None],
    ) -> None:
        self.history, self.download_file, self.issue_download, self.discard_story = (
            history,
            download_file,
            issue_download,
            discard_story,
        )

    def copy_history(self, ctx: CommandContext) -> dict[str, Any]:
        state = ctx.state
        history_raw = ctx.history_raw
        entries = self.history.entries(state)
        text = history_payload_to_plain_text(entries)
        opened_path = history_raw
        if not text:
            if not history_raw:
                raise AppError(
                    "chat_no_history_file",
                    fallback_message="No linked chat history file.",
                    http_status=404,
                )
            history_path = self.history.resolve(state, history_raw)
            history_file = chat_history_active_path(history_path)
            if not history_file.exists():
                raise FileNotFoundError(history_file.as_posix())
            text = history_payload_to_plain_text(
                without_synthetic_internal_messages(self.history.read(history_file))
            )
            opened_path = history_file.as_posix()
        return ctx.snapshot(
            state,
            "idle",
            "History copied.",
            extra={
                "clipboardText": text,
                "dialogMessageKey": "chat.command.historyCopied",
                "openedPath": opened_path,
            },
        )

    def open_history(self, ctx: CommandContext) -> dict[str, Any]:
        state = ctx.state
        history_file = self.download_file(state)
        capability = self.issue_download(state, history_file)
        return ctx.snapshot(
            state,
            "idle",
            "History file opened.",
            extra={
                "dialogMessageKey": "chat.command.historyOpened",
                "downloadUrl": f"/api/chat/history-file?cap={quote(capability, safe='')}",
                "openedPath": history_file.as_posix(),
            },
        )

    def clear_history(self, ctx: CommandContext) -> dict[str, Any]:
        state = ctx.state
        history_raw = ctx.history_raw
        session_id = ctx.session_id
        chat_stream = ctx.chat_stream
        self.discard_story(state)
        if session_id and chat_stream is not None:
            return ctx.forward(
                "idle",
                "History cleared.",
                message_key="chat.command.historyCleared",
                snapshot_patch={"historyEntries": [], "options": []},
            )
        if not history_raw:
            raise AppError(
                "chat_no_history_file",
                fallback_message="No linked chat history file.",
                http_status=404,
            )
        history_path = self.history.resolve(state, history_raw)
        remove_chat_history_storage(history_path)
        return ctx.snapshot(
            state,
            "idle",
            "History cleared.",
            extra={
                "dialogMessageKey": "chat.command.historyCleared",
                "historyEntries": [],
                "options": [],
            },
        )


class TurnOptionsCommands:
    def __init__(self, turn_options: Callable[[Any], dict]) -> None:
        self.turn_options = turn_options

    def update(self, ctx: CommandContext) -> dict[str, Any]:
        state = ctx.state
        body = ctx.body
        payload = body.get("payload")
        if not isinstance(payload, dict):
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
        config_manager = state.config_manager
        previous = config_manager.config.api_config
        updated = previous.model_copy(deep=True)
        updated.interrupt_enabled = interrupt_enabled
        updated.is_batch_input_enabled = batch_enabled
        updated.batch_input_timeout = timeout
        config_manager.config.api_config = updated
        try:
            config_manager.save_api_config()
            turn_options = self.turn_options(state)
            return ctx.forward(
                ctx.current_status(), snapshot_patch={"turnOptions": turn_options}
            )
        except Exception:
            config_manager.config.api_config = previous
            try:
                config_manager.save_api_config()
            except Exception:
                pass
            raise


class InputCommands:
    def __init__(
        self, *, turn_options: Callable[[Any], dict], user_name: Callable[[Any], str]
    ) -> None:
        self.turn_options, self.user_name = turn_options, user_name

    def message(self, ctx: CommandContext) -> dict[str, Any]:
        state = ctx.state
        body = ctx.body
        command = ctx.command
        attachments = []
        payload = body.get("payload")
        if command == "send-message" and isinstance(payload, dict):
            submitted_text = str(payload.get("text") or "").strip()
            raw_attachments = payload.get("attachments")
            attachments = resolve_chat_attachments(
                raw_attachments if isinstance(raw_attachments, list) else []
            )
            body["payload"] = {
                "attachments": [attachment.to_payload() for attachment in attachments],
                "text": submitted_text,
            }
        else:
            submitted_text = str(payload or "").strip()
        if not submitted_text and (not attachments):
            if command == "submit-option":
                raise AppError(
                    "chat_option_empty",
                    fallback_message="Option cannot be empty.",
                    http_status=400,
                )
            raise AppError(
                "chat_message_empty",
                fallback_message="Message content cannot be empty.",
                http_status=400,
            )
        snapshot_patch: dict[str, Any] = {"inputDraft": ""}
        # The stage takes the options away when the user speaks; a window opened later reads it here.
        speaks_over_options = command == "send-message" and not ctx.current_snapshot().get("story")
        if speaks_over_options:
            snapshot_patch["options"] = []
        if self.turn_options(state)["batchEnabled"]:
            if command == "send-message":
                snapshot_patch["userDisplayName"] = self.user_name(state)
            return ctx.forward(ctx.current_status(), snapshot_patch=snapshot_patch)
        if command == "submit-option":
            return ctx.forward(
                "generating",
                f"Selected: {submitted_text}",
                message_key="chat.command.optionSelected",
                message_params={"text": submitted_text},
            )
        if speaks_over_options:
            snapshot_patch.update(isSystemDialog=False, systemMessageText="")
        user_display_name = self.user_name(state)
        snapshot_patch.update(
            characterName=user_display_name, userDisplayName=user_display_name
        )
        return ctx.forward(
            "generating",
            chat_attachment_display_text(submitted_text, attachments),
            snapshot_patch=snapshot_patch,
        )


class SelectionCommands:
    def __init__(
        self,
        *,
        story: StorySelectionPort,
        record_choice: Callable[[Any, str], list[dict]],
        choice_label: Callable[[Any, str], str],
        text_selection: CommandHandler,
    ) -> None:
        self.story, self.record_choice, self.choice_label, self.text_selection = (
            story,
            record_choice,
            choice_label,
            text_selection,
        )

    def submit(self, ctx: CommandContext) -> dict[str, Any]:
        state = ctx.state
        body = ctx.body
        if not isinstance(body.get("payload"), dict):
            return self.text_selection(ctx)
        payload = body["payload"]
        if payload.get("kind") == "story-choice":
            story_session = self.story.session(state)
            if story_session is None:
                raise ValueError("Option selection must be a string.")
            choice_id = reject_control_chars(
                str(payload.get("choiceId") or "").strip(), field="choiceId"
            )
            expected_node_id = reject_control_chars(
                str(payload.get("expectedNodeId") or "").strip(), field="expectedNodeId"
            )
            try:
                expected_revision = int(payload.get("expectedRevision"))
            except (TypeError, ValueError) as exc:
                raise ValueError("Story choice revision is invalid.") from exc
            if not choice_id or not expected_node_id:
                raise ValueError("Story choice is invalid.")
            command_id = str(body.get("cmdId") or uuid.uuid4().hex)
            history_entries = self.record_choice(
                state, self.choice_label(story_session, choice_id)
            )
            ack = story_session.execute(
                SelectChoice(
                    command_id=command_id,
                    expected_revision=expected_revision,
                    choice_id=choice_id,
                    expected_node_id=expected_node_id,
                ),
                history_entries=history_entries,
            )
            patch = story_session.chat_snapshot()
            patch["storyAck"] = ack.to_payload()
            self.story.publish(
                state,
                patch,
                history_entries=history_entries,
                presentation_events=ack.presentation_events,
            )
            return ctx.snapshot(state, "idle", extra=patch)
        if payload.get("kind") != "tool-confirmation":
            raise ValueError("Option selection must be a string.")
        confirmation_id = reject_control_chars(
            str(payload.get("confirmationId") or "").strip(), field="confirmationId"
        )
        action = str(payload.get("action") or "").strip().casefold()
        if (
            not confirmation_id
            or len(confirmation_id) > 128
            or action not in {"confirm", "cancel"}
        ):
            raise ValueError("Tool confirmation response is invalid.")
        body["payload"] = {
            "action": action,
            "confirmationId": confirmation_id,
            "kind": "tool-confirmation",
        }
        return ctx.forward(ctx.current_status())


class HistoryRevertCommand:
    def __init__(
        self,
        *,
        restore_story: Callable[[Any, int], None],
        publish_story: Callable[[Any], None],
    ) -> None:
        self.restore_story = restore_story
        self.publish_story = publish_story

    def revert(self, ctx: CommandContext) -> dict[str, Any]:
        try:
            index = int(ctx.body.get("payload"))
        except (TypeError, ValueError) as exc:
            raise AppError(
                "chat_revert_index_invalid",
                fallback_message="Revert index is invalid.",
                http_status=400,
            ) from exc
        self.restore_story(ctx.state, index)
        result = ctx.forward("idle")
        self.publish_story(ctx.state)
        return result
