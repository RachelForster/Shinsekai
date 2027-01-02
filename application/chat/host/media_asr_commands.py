"""Media, ASR, and presentation command handlers extracted from host.commands."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from sdk.exception import AppError
from sdk.host.path_utils import reject_control_chars

if TYPE_CHECKING:
    from application.chat.host.commands import CommandContext


def _optional_clean_text(value: object, *, field: str, max_len: int) -> str:
    raw = str(value or "").strip()
    if not raw:
        return ""
    return reject_control_chars(raw, field=field)[:max_len]


def _normalize_asr_start_payload(payload: object) -> dict[str, Any] | None:
    if payload is None:
        return None
    if not isinstance(payload, dict):
        raise ValueError("ASR command payload must be an object.")
    raw_source = str(payload.get("audioSource") or "local").strip().lower()
    if raw_source not in {"client", "local"}:
        raise ValueError("Unsupported ASR audioSource.")
    renderer_id = _optional_clean_text(
        payload.get("rendererId"), field="rendererId", max_len=128
    )
    if raw_source == "client" and not renderer_id:
        raise ValueError("Client ASR audioSource requires rendererId.")
    normalized: dict[str, Any] = {"audioSource": raw_source}
    if renderer_id:
        normalized["rendererId"] = renderer_id
    return normalized


def _normalize_asr_pause_payload(payload: object) -> dict[str, Any] | None:
    if payload is None:
        return None
    if not isinstance(payload, dict):
        raise ValueError("ASR pause payload must be an object.")
    reason = _optional_clean_text(payload.get("reason"), field="reason", max_len=64)
    renderer_id = _optional_clean_text(
        payload.get("rendererId"), field="rendererId", max_len=128
    )
    if reason and reason != "client_disconnected":
        raise ValueError("Unsupported ASR pause reason.")
    normalized: dict[str, Any] = {}
    if reason:
        normalized["reason"] = reason
    if renderer_id:
        normalized["rendererId"] = renderer_id
    return normalized


def dismiss_plugin_page(ctx: CommandContext) -> dict[str, Any]:
    state = ctx.state
    body = ctx.body
    session_id = ctx.session_id
    chat_stream = ctx.chat_stream
    payload = body.get("payload")
    if not isinstance(payload, dict):
        raise ValueError("Plugin page dismissal must be an object.")
    plugin_id = reject_control_chars(
        str(payload.get("pluginId") or "").strip(), field="pluginId"
    )
    presentation_id = reject_control_chars(
        str(payload.get("presentationId") or "").strip(), field="presentationId"
    )
    if not plugin_id or not presentation_id:
        raise ValueError("Plugin page dismissal requires pluginId and presentationId.")
    if len(plugin_id) > 128 or len(presentation_id) > 128:
        raise ValueError("Plugin page dismissal identifiers are too long.")
    body["payload"] = {"pluginId": plugin_id, "presentationId": presentation_id}
    if not session_id or chat_stream is None:
        raise AppError(
            "chat_session_not_connected",
            fallback_message="The current chat session is not connected to the live stream.",
            http_status=400,
        )
    if not chat_stream.publish_event(
        session_id,
        {
            "type": "plugin.page.dismiss",
            "pluginId": plugin_id,
            "presentationId": presentation_id,
        },
    ):
        raise AppError(
            "chat_plugin_page_dismiss_failed",
            fallback_message="Could not dismiss the plugin page display.",
            http_status=400,
        )
    return ctx.snapshot(state, ctx.current_status())


def dismiss_cg(ctx: CommandContext) -> dict[str, Any]:
    state = ctx.state
    session_id = ctx.session_id
    chat_stream = ctx.chat_stream
    if session_id and chat_stream is not None:
        if chat_stream.publish_event(
            session_id,
            {
                "type": "cg.hide",
            },
        ):
            return ctx.snapshot(state, ctx.current_status())
    return ctx.snapshot(state, ctx.current_status(), extra={"cgPath": ""})


def forward_current(ctx: CommandContext) -> dict[str, Any]:
    return ctx.forward(ctx.current_status())


def voice_archive_command(ctx: CommandContext) -> dict[str, Any]:
    payload = ctx.body.get("payload")
    if ctx.command == "set-voice-archive":
        if not isinstance(payload, bool):
            raise AppError(
                "chat_voice_archive_setting_invalid",
                fallback_message="Voice archive setting is invalid.",
                http_status=400,
            )
    elif not isinstance(payload, str):
        raise AppError(
            "chat_voice_record_invalid",
            fallback_message="Voice record is invalid.",
            http_status=400,
        )
    return ctx.forward(ctx.current_status())


def audio_playback(ctx: CommandContext) -> dict[str, Any]:
    body = ctx.body
    payload = body.get("payload")
    if not isinstance(payload, dict):
        raise ValueError("Audio playback signal must be an object.")
    playback_id = reject_control_chars(
        str(payload.get("playbackId") or "").strip(), field="playbackId"
    )
    renderer_id = reject_control_chars(
        str(payload.get("rendererId") or "").strip(), field="rendererId"
    )
    playback_state = str(payload.get("state") or "").strip()
    if (
        not playback_id
        or not renderer_id
        or playback_state not in {"started", "finished", "interrupted", "failed"}
    ):
        raise ValueError("Audio playback signal is invalid.")
    body["payload"] = {
        "playbackId": playback_id,
        "rendererId": renderer_id[:128],
        "state": playback_state,
        "error": str(payload.get("error") or "")[:500],
    }
    return ctx.forward(ctx.current_status())


def skip_speech(ctx: CommandContext) -> dict[str, Any]:
    return ctx.forward(
        "idle",
        "Skipped current speech.",
        message_key="chat.command.speechSkipped",
    )


def advance(ctx: CommandContext) -> dict[str, Any]:
    return ctx.forward("idle")


def voice_language(ctx: CommandContext) -> dict[str, Any]:
    body = ctx.body
    voice_language = str(body.get("payload") or "").strip().lower()
    if not voice_language:
        raise AppError(
            "chat_voice_language_empty",
            fallback_message="Voice language cannot be empty.",
            http_status=400,
        )
    return ctx.forward(
        "idle",
        session_patch={"voiceLanguage": voice_language},
        snapshot_patch={"voiceLanguage": voice_language},
    )


def pause_asr(ctx: CommandContext) -> dict[str, Any]:
    normalized = _normalize_asr_pause_payload(ctx.body.get("payload"))
    if normalized is not None:
        ctx.body["payload"] = normalized
    return ctx.forward(
        "paused",
        "Speech recognition paused.",
        message_key="chat.command.asrPaused",
    )


def resume_asr(ctx: CommandContext) -> dict[str, Any]:
    normalized = _normalize_asr_start_payload(ctx.body.get("payload"))
    if normalized is not None:
        ctx.body["payload"] = normalized
    return ctx.forward(
        "listening",
        "Speech recognition resumed.",
        message_key="chat.command.asrResumed",
    )


def begin_asr_hold(ctx: CommandContext) -> dict[str, Any]:
    normalized = _normalize_asr_start_payload(ctx.body.get("payload"))
    if normalized is not None:
        ctx.body["payload"] = normalized
    return ctx.forward(ctx.current_status())


def reroll(ctx: CommandContext) -> dict[str, Any]:
    return ctx.forward(
        "generating",
        "Requesting regeneration…",
        message_key="chat.command.rerollRequested",
    )
