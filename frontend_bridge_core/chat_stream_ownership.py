"""Playback renderer lease, ASR ownership, and media path approval helpers."""

from __future__ import annotations

import time
from typing import Any
from urllib.parse import parse_qs, urlparse

from frontend_bridge_core.chat_command_acks import CommandAckRegistry
from frontend_bridge_core.chat_stream_ws import _ChatStreamSession, _WebSocketConnection
from frontend_bridge_core.media_paths import (
    is_absolute_local_media_path_text,
    is_supported_media_path_text,
)

POLLING_RENDERER_LEASE_SECONDS = 4.0
MAX_APPROVED_EXTERNAL_MEDIA_PATHS = 2048
MEDIA_EVENT_TYPES = {
    "player.portrait.show",
    "background.change",
    "bgm.change",
    "cg.show",
    "effect.loop.start",
    "effect.play",
    "effect.image.show",
    "sprite.show",
    "tts.play",
}


def connected_renderer_ids(session: _ChatStreamSession) -> set[str]:
    return {
        str(getattr(viewer, "renderer_id", "") or "")
        for viewer in session.viewers
        if str(getattr(viewer, "renderer_id", "") or "")
    }


def remember_renderer_locked(session: _ChatStreamSession, renderer_id: str) -> str:
    normalized = str(renderer_id or "").strip()[:128]
    if not normalized:
        return ""
    now = time.monotonic()
    session.renderer_seen_at[normalized] = now
    if len(session.renderer_seen_at) > 128:
        stale = sorted(
            session.renderer_seen_at,
            key=session.renderer_seen_at.get,
        )[: len(session.renderer_seen_at) - 128]
        for candidate in stale:
            session.renderer_seen_at.pop(candidate, None)
    return normalized


def select_renderer_locked(
    session: _ChatStreamSession,
    *,
    exclude: str = "",
) -> str:
    viewers = sorted(
        (
            viewer
            for viewer in session.viewers
            if str(getattr(viewer, "renderer_id", "") or "")
            and str(getattr(viewer, "renderer_id", "") or "") != exclude
        ),
        key=lambda viewer: (
            bool(getattr(viewer, "advertised_ws_url", "")),
            float(getattr(viewer, "connected_at", 0.0)),
            str(getattr(viewer, "renderer_id", "") or ""),
        ),
    )
    if viewers:
        renderer_id = str(getattr(viewers[0], "renderer_id", "") or "")
        return remember_renderer_locked(session, renderer_id)

    cutoff = time.monotonic() - POLLING_RENDERER_LEASE_SECONDS
    candidates = sorted(
        renderer_id
        for renderer_id, seen_at in session.renderer_seen_at.items()
        if renderer_id != exclude and seen_at >= cutoff
    )
    return candidates[0] if candidates else ""


def claim_renderer_locked(session: _ChatStreamSession, renderer_id: str) -> None:
    normalized = remember_renderer_locked(session, renderer_id)
    active = session.snapshot.get("activePlayback")
    if not normalized or not isinstance(active, dict):
        return
    owner = str(active.get("rendererId") or "")
    connected = connected_renderer_ids(session)
    owner_seen_at = session.renderer_seen_at.get(owner, 0.0)
    owner_is_current = owner in connected or (
        bool(owner)
        and owner_seen_at >= time.monotonic() - POLLING_RENDERER_LEASE_SECONDS
    )
    if owner_is_current:
        return
    next_active = dict(active)
    next_active["rendererId"] = normalized
    session.snapshot["activePlayback"] = next_active


def validate_audio_playback_command_locked(
    session: _ChatStreamSession,
    command: dict[str, Any],
) -> bool:
    if str(command.get("type") or "") != "audio-playback-signal":
        return True
    payload = command.get("payload")
    active = session.snapshot.get("activePlayback")
    if not isinstance(payload, dict) or not isinstance(active, dict):
        return False
    renderer_id = remember_renderer_locked(
        session, str(payload.get("rendererId") or "")
    )
    return (
        bool(renderer_id)
        and renderer_id == str(active.get("rendererId") or "")
        and str(payload.get("playbackId") or "") == str(active.get("playbackId") or "")
    )


def clear_completed_playback_locked(
    session: _ChatStreamSession | None,
    command: dict[str, Any],
) -> None:
    if session is None or str(command.get("type") or "") != "audio-playback-signal":
        return
    payload = command.get("payload")
    state = str(payload.get("state") or "") if isinstance(payload, dict) else ""
    if state not in {"failed", "finished", "interrupted"}:
        return
    active = session.snapshot.get("activePlayback")
    if (
        isinstance(active, dict)
        and str(active.get("playbackId") or "") == str(payload.get("playbackId") or "")
        and str(active.get("rendererId") or "") == str(payload.get("rendererId") or "")
    ):
        session.snapshot["activePlayback"] = None


def update_asr_owner_for_command_locked(
    session: _ChatStreamSession,
    command: dict[str, Any],
) -> None:
    command_type = str(command.get("type") or "").strip()
    if command_type in {"resume-asr", "begin-asr-hold"}:
        payload = command.get("payload")
        if (
            isinstance(payload, dict)
            and str(payload.get("audioSource") or "").strip().lower() == "client"
        ):
            session.active_asr_owner = str(payload.get("rendererId") or "").strip()
        else:
            session.active_asr_owner = ""
    elif command_type in {"pause-asr", "finish-asr-hold", "cancel-asr-hold"}:
        session.active_asr_owner = ""


def update_asr_owner_for_event_locked(
    session: _ChatStreamSession,
    event: dict[str, Any],
) -> None:
    if str(event.get("type") or "") != "asr.state":
        return
    enabled = bool(event.get("enabled", event.get("running")))
    if not enabled:
        session.active_asr_owner = ""
        return
    if (
        str(event.get("audioSource") or "").strip().lower() == "client"
        and str(event.get("ownerRendererId") or "").strip()
    ):
        session.active_asr_owner = str(event.get("ownerRendererId") or "").strip()
    elif not event.get("audioSource"):
        session.active_asr_owner = ""


def detach_connection_locked(
    session: _ChatStreamSession,
    connection: _WebSocketConnection,
) -> tuple[
    _WebSocketConnection | None,
    CommandAckRegistry | None,
    _WebSocketConnection | None,
    str,
]:
    replacement: _WebSocketConnection | None = None
    detached_acks: CommandAckRegistry | None = None
    asr_disconnect_producer: _WebSocketConnection | None = None
    detached_asr_renderer = ""

    if connection.role == "producer":
        if session.producer is connection:
            session.producer = None
            session.producer_ready.clear()
            detached_acks = session.pending_acks
        return replacement, detached_acks, asr_disconnect_producer, detached_asr_renderer

    session.viewers.discard(connection)
    renderer_id = str(getattr(connection, "renderer_id", "") or "")
    session.renderer_seen_at.pop(renderer_id, None)
    if renderer_id and session.active_asr_owner == renderer_id:
        session.active_asr_owner = ""
        if session.producer is not None:
            asr_disconnect_producer = session.producer
            detached_asr_renderer = renderer_id
    active = session.snapshot.get("activePlayback")
    if (
        renderer_id
        and isinstance(active, dict)
        and str(active.get("rendererId") or "") == renderer_id
    ):
        next_renderer_id = select_renderer_locked(session, exclude=renderer_id)
        next_active = dict(active)
        next_active["rendererId"] = next_renderer_id
        session.snapshot["activePlayback"] = next_active
        replacement = next(
            (
                viewer
                for viewer in session.viewers
                if str(getattr(viewer, "renderer_id", "") or "") == next_renderer_id
            ),
            None,
        )
    return replacement, detached_acks, asr_disconnect_producer, detached_asr_renderer


def approve_media_path_locked(
    approved_paths: dict[str, float],
    raw_path: str,
    *,
    now: float,
) -> bool:
    path = str(raw_path or "").strip()
    if not (
        is_absolute_local_media_path_text(path)
        and is_supported_media_path_text(path)
    ):
        return False
    approved_paths[path] = now
    overflow = len(approved_paths) - MAX_APPROVED_EXTERNAL_MEDIA_PATHS
    if overflow > 0:
        oldest = sorted(approved_paths, key=approved_paths.get)[:overflow]
        for candidate in oldest:
            approved_paths.pop(candidate, None)
    return True


def extract_event_media_path(event: dict[str, Any]) -> str:
    if str(event.get("type") or "") not in MEDIA_EVENT_TYPES:
        return ""
    media_url = str(event.get("url") or "").strip()
    if not media_url:
        return ""
    parsed = urlparse(media_url)
    if parsed.path != "/api/media":
        return ""
    return str((parse_qs(parsed.query).get("path") or [""])[0]).strip()


def format_ack_result(
    *,
    delivered: bool,
    ack: dict[str, Any] | None = None,
    timed_out: bool = False,
) -> dict[str, Any]:
    if not delivered:
        return {
            "delivered": False,
            "ok": False,
            "timedOut": False,
            "disconnected": False,
            "error": "",
            "errorCode": "",
            "httpStatus": 0,
        }
    if timed_out or ack is None:
        return {
            "delivered": True,
            "ok": False,
            "timedOut": True,
            "disconnected": False,
            "error": "Timed out waiting for runtime command acknowledgement.",
            "errorCode": "",
            "httpStatus": 504,
        }
    return {
        "delivered": True,
        "ok": bool(ack.get("ok")),
        "timedOut": False,
        "disconnected": bool(ack.get("disconnected")),
        "error": str(ack.get("error") or ""),
        "errorCode": str(ack.get("errorCode") or ""),
        "httpStatus": int(ack.get("httpStatus") or 0),
    }
