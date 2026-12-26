"""Session lifecycle, snapshot hydration, chat init task, and replay state handlers."""

from __future__ import annotations

from collections.abc import Mapping
import math
from typing import Any

from .snapshot import (
    EventDict,
    EventFoldSpec,
    EventHandler,
    SnapshotDict,
    make_empty_chat_snapshot,
    sanitize_message_params,
)

_CHAT_INIT_TASK_TEXT_FIELDS = (
    "error",
    "errorDetail",
    "errorUserMessage",
    "id",
    "kind",
    "message",
    "notice",
    "noticeKind",
    "phase",
    "title",
)

_CHAT_INIT_LOCALIZED_PAIRS = (
    ("error", "errorCode", "errorParams"),
    ("message", "messageKey", "messageParams"),
    ("title", "titleKey", "titleParams"),
)

_CHAT_INIT_STATUS_BY_EVENT = {
    "chat.init.progress": "running",
    "chat.init.completed": "succeeded",
    "chat.init.failed": "failed",
    "chat.init.cancelled": "cancelled",
}


def _sanitize_task_params(raw: Any) -> dict[str, str | int | float | bool]:
    if not isinstance(raw, Mapping):
        return {}
    safe: dict[str, str | int | float | bool] = {}
    for key, value in raw.items():
        clean_key = str(key or "").strip()[:120]
        if not clean_key:
            continue
        if isinstance(value, str):
            safe[clean_key] = value[:1000]
        elif isinstance(value, bool):
            safe[clean_key] = value
        elif isinstance(value, int):
            safe[clean_key] = value
        elif isinstance(value, float) and math.isfinite(value):
            safe[clean_key] = value
    return safe


def fold_chat_init_task(
    current: Any,
    raw_task: Any,
    *,
    event_type: str,
) -> SnapshotDict:
    task = dict(current) if isinstance(current, dict) else {}
    payload = raw_task if isinstance(raw_task, dict) else {}

    for field in _CHAT_INIT_TASK_TEXT_FIELDS:
        if field in payload:
            task[field] = str(payload.get(field) or "")[:4000]
    for value_field, key_field, params_field in _CHAT_INIT_LOCALIZED_PAIRS:
        if key_field in payload:
            resolved_key = str(payload.get(key_field) or "").strip()[:200]
            if resolved_key:
                task[key_field] = resolved_key
                cleaned_params = _sanitize_task_params(payload.get(params_field))
                if cleaned_params:
                    task[params_field] = cleaned_params
                else:
                    task.pop(params_field, None)
            else:
                task.pop(key_field, None)
                task.pop(params_field, None)
        elif value_field in payload:
            task.pop(key_field, None)
            task.pop(params_field, None)
    for field in ("createdAt", "httpStatus", "updatedAt"):
        value = payload.get(field)
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            task[field] = value

    if "progress" in payload:
        progress = payload.get("progress")
        if progress is None:
            task["progress"] = None
        elif isinstance(progress, (int, float)) and not isinstance(
            progress, bool
        ):
            task["progress"] = max(0.0, min(1.0, float(progress)))

    raw_logs = payload.get("logs")
    if isinstance(raw_logs, list):
        task["logs"] = [
            str(line)[:4000] for line in raw_logs[-120:] if str(line).strip()
        ]
    if "cancelRequested" in payload:
        task["cancelRequested"] = bool(payload.get("cancelRequested"))

    task["status"] = _CHAT_INIT_STATUS_BY_EVENT[event_type]
    if event_type == "chat.init.completed":
        task["progress"] = 1.0
    return task


def _make_chat_init_handler(event_type: str) -> EventHandler:
    def _handle(next_snapshot: SnapshotDict, event: EventDict) -> None:
        next_snapshot["initTask"] = fold_chat_init_task(
            next_snapshot.get("initTask"),
            event.get("task"),
            event_type=event_type,
        )

    return _handle


def _fold_snapshot(
    next_snapshot: SnapshotDict, event: EventDict
) -> SnapshotDict:
    payload = event.get("snapshot")
    if not isinstance(payload, dict):
        return next_snapshot
    merged = make_empty_chat_snapshot()
    merged.update(payload)
    if isinstance(merged.get("spriteMotions"), dict):
        merged["spriteMotions"] = dict(merged["spriteMotions"])
    else:
        merged["spriteMotions"] = {}
    if isinstance(merged.get("pluginBehaviorEvents"), list):
        merged["pluginBehaviorEvents"] = [
            dict(item) for item in merged["pluginBehaviorEvents"] if isinstance(item, dict)
        ][-32:]
    else:
        merged["pluginBehaviorEvents"] = []
    if "eventSeq" not in merged:
        try:
            merged["eventSeq"] = int(event.get("seq") or 0)
        except (TypeError, ValueError):
            merged["eventSeq"] = 0
    return merged


def _fold_replay_state(next_snapshot: SnapshotDict, event: EventDict) -> None:
    next_snapshot["replay"] = event.get("replay")
    next_snapshot["status"] = "replaying" if event.get("replay") else "idle"


def _fold_status_change(
    next_snapshot: SnapshotDict, event: EventDict
) -> None:
    next_snapshot["status"] = str(event.get("status") or "idle")


def _fold_notification_change(
    next_snapshot: SnapshotDict, event: EventDict
) -> None:
    next_snapshot["notificationText"] = str(event.get("text") or "")
    next_snapshot.pop("notificationMessageKey", None)
    next_snapshot.pop("notificationMessageParams", None)
    message_key = str(event.get("messageKey") or "").strip()[:200]
    if message_key:
        next_snapshot["notificationMessageKey"] = message_key
        params = sanitize_message_params(event.get("messageParams"))
        if params:
            next_snapshot["notificationMessageParams"] = params


_REPLY_ACTIVE_STATUSES = frozenset({"generating", "streaming", "speaking"})


def _fold_reply_finished(
    next_snapshot: SnapshotDict, _event: EventDict
) -> None:
    next_snapshot["activePlayback"] = None
    if str(next_snapshot.get("status") or "") in _REPLY_ACTIVE_STATUSES:
        next_snapshot["status"] = "idle"


def _fold_session_closed(
    next_snapshot: SnapshotDict, event: EventDict
) -> None:
    reason = str(event.get("reason") or "")
    next_snapshot["activePlayback"] = None
    next_snapshot["ambientEffects"] = []
    next_snapshot["backgroundTransition"] = None
    next_snapshot["effectImage"] = None
    next_snapshot["busyText"] = ""
    next_snapshot["busyDurationSeconds"] = 0.0
    next_snapshot["busyKind"] = ""
    next_snapshot["loopingEffects"] = []
    next_snapshot["notificationText"] = reason
    next_snapshot.pop("notificationMessageKey", None)
    next_snapshot.pop("notificationMessageParams", None)
    next_snapshot["options"] = []
    next_snapshot["perception"] = None
    next_snapshot["pluginBehaviorEvents"] = []
    next_snapshot["pluginPagePresentations"] = []
    next_snapshot["sessionClosedReason"] = reason
    next_snapshot["spriteMotions"] = {}
    next_snapshot["spriteReaction"] = None
    next_snapshot["status"] = "idle"
    next_snapshot["systemMessageText"] = ""
    next_snapshot["toolConfirmation"] = None


HANDLERS: dict[str, EventFoldSpec] = {
    "snapshot": EventFoldSpec(_fold_snapshot, bypass_seq_advance=True),
    **{
        event_type: EventFoldSpec(_make_chat_init_handler(event_type))
        for event_type in _CHAT_INIT_STATUS_BY_EVENT
    },
    "replay.state": EventFoldSpec(_fold_replay_state),
    "status.change": EventFoldSpec(
        _fold_status_change, clear_transient_notice=True
    ),
    "notification.change": EventFoldSpec(_fold_notification_change),
    "reply.finished": EventFoldSpec(
        _fold_reply_finished, clear_transient_notice=True
    ),
    "session.closed": EventFoldSpec(_fold_session_closed),
}
