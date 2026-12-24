from __future__ import annotations

import asyncio
import json
import threading
import time
import uuid
from typing import Any
from urllib.parse import quote

from application.runtime.event_sink import (
    EVENT_PROTOCOL_VERSION,
    build_event,
    fold_event_into_snapshot,
    make_empty_chat_snapshot,
)
from frontend_bridge_core.chat_stream_ownership import (
    approve_media_path_locked,
    claim_playback_receipt_locked,
    claim_renderer_locked,
    detach_connection_locked,
    extract_event_media_path,
    format_ack_result,
    note_stopped_playback_locked,
    select_renderer_locked,
    settle_playback_receipt_locked,
    update_asr_owner_for_command_locked,
    update_asr_owner_for_event_locked,
    validate_audio_playback_command_locked,
)
from frontend_bridge_core.chat_stream_server import (
    run_stream_loop,
    shutdown_stream_service,
    start_mobile_ws_listener,
    stop_mobile_ws_listener,
)
from frontend_bridge_core.chat_stream_ws import (
    MAX_AUDIO_FRAME_BYTES,
    _ChatStreamSession,
    _WebSocketConnection,
    _http_base,
    _read_ws_frame,
    _send_ws_frame,
    _ws_base,
)
from frontend_bridge_core.resource_urls import BridgeResourceUrls, append_query as _append_query


class ChatStreamService:
    def __init__(self, *, host: str, bridge_port: int, auth_token: str = "") -> None:
        self.host = host
        self.bridge_port = int(bridge_port)
        self.ws_port = self.bridge_port + 1
        self.http_base = _http_base(host, bridge_port)
        self.ws_base = _ws_base(host, self.ws_port)
        self.auth_token = str(auth_token or "").strip()
        self.resource_urls = BridgeResourceUrls(self.http_base, self.auth_token, self.approve_external_media_path)
        self._sessions: dict[str, _ChatStreamSession] = {}
        self._approved_external_media_paths: dict[str, float] = {}
        self._lock = threading.Lock()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._server: asyncio.base_events.Server | None = None
        self._mobile_server: asyncio.base_events.Server | None = None
        self._mobile_ws_url = ""
        self._thread: threading.Thread | None = None
        self._ready = threading.Event()
        self._start_error: Exception | None = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._ready.clear()
        self._start_error = None
        self._thread = threading.Thread(
            target=run_stream_loop,
            args=(self,),
            name="shinsekai-chat-stream",
            daemon=True,
        )
        self._thread.start()
        self._ready.wait(timeout=5.0)
        if self._start_error is not None:
            raise self._start_error

    def stop(self) -> None:
        loop = self._loop
        if loop is None:
            return
        try:
            future = asyncio.run_coroutine_threadsafe(shutdown_stream_service(self), loop)
            future.result(timeout=5.0)
        except Exception:
            pass
        try:
            loop.call_soon_threadsafe(loop.stop)
        except RuntimeError:
            pass
        if self._thread is not None:
            self._thread.join(timeout=5.0)
        self._loop = None
        self._thread = None
        self._server = None
        self._mobile_server = None
        self._mobile_ws_url = ""
        self._ready.clear()
        self._start_error = None

    def start_mobile_listener(self, advertised_host: str, port: int) -> str:
        loop = self._loop
        if loop is None:
            raise RuntimeError("chat stream service is unavailable")
        host = str(advertised_host or "").strip()
        if not host:
            raise ValueError("advertised mobile host is required")
        websocket_url = f"ws://{host}:{int(port)}/ws"
        future = asyncio.run_coroutine_threadsafe(
            start_mobile_ws_listener(self, websocket_url, int(port)),
            loop,
        )
        return str(future.result(timeout=5.0))

    def stop_mobile_listener(self) -> None:
        loop = self._loop
        if loop is None:
            return
        future = asyncio.run_coroutine_threadsafe(stop_mobile_ws_listener(self), loop)
        try:
            future.result(timeout=5.0)
        except Exception:
            pass

    def create_session(self, initial_snapshot: dict[str, Any] | None = None) -> dict[str, str]:
        session_id = uuid.uuid4().hex
        snapshot = make_empty_chat_snapshot()
        if initial_snapshot:
            snapshot.update(initial_snapshot)
        snapshot["sessionId"] = session_id
        snapshot["wsUrl"] = self.ws_base
        try:
            initial_seq = max(0, int(snapshot.get("eventSeq") or 0))
        except (TypeError, ValueError):
            initial_seq = 0
        snapshot["eventSeq"] = initial_seq
        session = _ChatStreamSession(
            session_id=session_id,
            snapshot=snapshot,
            last_seq=initial_seq,
        )
        with self._lock:
            self._sessions[session_id] = session
        producer_endpoint = _append_query(
            f"{self.ws_base}?sessionId={quote(session_id)}&role=producer",
            {"shinsekai_producer_token": session.producer_token},
        )
        if self.auth_token:
            producer_endpoint = _append_query(
                producer_endpoint,
                {"shinsekai_bridge_token": self.auth_token},
            )
        return {
            "producerEndpoint": producer_endpoint,
            "sessionId": session_id,
            "wsUrl": self.ws_base,
        }

    def get_snapshot(self, session_id: str, *, renderer_id: str = "") -> dict[str, Any] | None:
        with self._lock:
            session = self._sessions.get(session_id)
            if session is None:
                return None
            if renderer_id:
                claim_renderer_locked(session, renderer_id)
            return {**session.snapshot, "serverTimeMs": int(time.time() * 1000)}

    def delete_session(self, session_id: str) -> None:
        with self._lock:
            session = self._sessions.pop(session_id, None)
        if session is None:
            return
        session.pending_acks.cancel_all("Session deleted")
        connections = list(session.viewers)
        if session.producer is not None:
            connections.append(session.producer)
        loop = self._loop
        if connections and loop is not None and loop.is_running():
            async def close_connections() -> None:
                await asyncio.gather(*(conn.close() for conn in connections), return_exceptions=True)

            asyncio.run_coroutine_threadsafe(close_connections(), loop)

    def wait_for_producer(self, session_id: str, *, timeout: float = 5.0) -> bool:
        with self._lock:
            session = self._sessions.get(session_id)
            if session is None:
                return False
            if session.producer is not None:
                return True
            ready = session.producer_ready
        return ready.wait(timeout=max(float(timeout), 0.0))

    def close_session(self, session_id: str, *, reason: str | None = None) -> None:
        if reason is None:
            from frontend_bridge_core.i18n_helpers import bridge_tr

            reason = bridge_tr(None, "chat.session_ended")
        with self._lock:
            session = self._sessions.get(session_id)
            if session is None:
                return
            pending_acks = session.pending_acks
            event = build_event(session.last_seq + 1, {"type": "session.closed", "reason": reason})
        pending_acks.cancel_all(reason)

        loop = self._loop
        if loop is not None:
            future = asyncio.run_coroutine_threadsafe(self._publish_event(session_id, event), loop)
            try:
                future.result(timeout=0.35)
                return
            except Exception:
                pass  # not published in time: fold it here, as publishing would have
        with self._lock:
            session = self._sessions.get(session_id)
            if session is None:
                return
            session.last_seq = max(session.last_seq, int(event.get("seq") or 0))
            self._fold_event_locked(session, event)

    def _fold_event_locked(self, session: _ChatStreamSession, event: dict[str, Any]) -> None:
        """Fold ``event`` into the snapshot; a voice it takes off keeps its one stop receipt."""
        previous_playback = session.snapshot.get("activePlayback")
        session.snapshot = fold_event_into_snapshot(session.snapshot, event)
        note_stopped_playback_locked(session, previous_playback)
        session.snapshot["sessionId"] = session.session_id
        session.snapshot["wsUrl"] = self.ws_base

    def update_session_snapshot(self, session_id: str, snapshot: dict[str, Any]) -> None:
        with self._lock:
            session = self._sessions.get(session_id)
            if session is None:
                return
            next_snapshot = make_empty_chat_snapshot()
            next_snapshot.update(session.snapshot)
            next_snapshot.update(snapshot)
            if next_snapshot.get("dialogHtml") is None:
                next_snapshot.pop("dialogHtml", None)
            for field in (
                "dialogMessageKey",
                "dialogMessageParams",
                "dialogErrorCode",
                "dialogErrorParams",
            ):
                if not next_snapshot.get(field):
                    next_snapshot.pop(field, None)
            next_snapshot["sessionId"] = session_id
            next_snapshot["wsUrl"] = self.ws_base
            try:
                snapshot_seq = max(0, int(next_snapshot.get("eventSeq") or 0))
            except (TypeError, ValueError):
                snapshot_seq = 0
            session.last_seq = max(session.last_seq, snapshot_seq)
            next_snapshot["eventSeq"] = session.last_seq
            session.snapshot = next_snapshot

    def publish_event(self, session_id: str, event: dict[str, Any]) -> bool:
        """Publish one trusted bridge-local event to a Chat session."""
        loop = self._loop
        if loop is None:
            return False
        with self._lock:
            if session_id not in self._sessions:
                return False
        local_event = dict(event)
        local_event["v"] = EVENT_PROTOCOL_VERSION
        local_event["ts"] = int(time.time() * 1000)
        future = asyncio.run_coroutine_threadsafe(self._publish_event(session_id, local_event), loop)
        try:
            future.result(timeout=1.0)
            return True
        except Exception:
            return False

    def send_command(self, session_id: str, command: dict[str, Any]) -> bool:
        loop = self._loop
        if loop is None:
            return False
        deadline = time.time() + 2.0
        while time.time() < deadline:
            remaining = deadline - time.time()
            if remaining <= 0:
                break
            if not self.wait_for_producer(session_id, timeout=min(0.25, remaining)):
                continue
            future = asyncio.run_coroutine_threadsafe(self._send_command(session_id, command), loop)
            try:
                if bool(future.result(timeout=0.5)):
                    return True
            except Exception:
                pass
            time.sleep(0.1)
        return False

    def send_command_and_wait_ack(
        self,
        session_id: str,
        command: dict[str, Any],
        *,
        timeout: float = 5.0,
    ) -> dict[str, Any]:
        cmd_copy = dict(command)
        cmd_id = str(cmd_copy.get("cmdId") or "").strip() or uuid.uuid4().hex
        cmd_copy["cmdId"] = cmd_id
        with self._lock:
            session = self._sessions.get(session_id)
        if session is None:
            return format_ack_result(delivered=False)
        session.pending_acks.register(cmd_id)
        try:
            if not self.send_command(session_id, cmd_copy):
                session.pending_acks.discard(cmd_id)
                return format_ack_result(delivered=False)
            ack = session.pending_acks.wait(cmd_id, timeout=timeout)
        except BaseException:
            session.pending_acks.discard(cmd_id)
            raise
        if ack is None:
            return format_ack_result(delivered=True, timed_out=True)
        return format_ack_result(delivered=True, ack=ack)

    def media_url(self, raw_path: str) -> str:
        return self.resource_urls.media_url(raw_path)

    def avatar_url(self, model_path: str, raw_path: str) -> str:
        return self.resource_urls.avatar_url(model_path, raw_path)

    def approve_external_media_path(self, raw_path: str) -> bool:
        with self._lock:
            return approve_media_path_locked(
                self._approved_external_media_paths, raw_path, now=time.time()
            )

    def approved_external_media_paths(self) -> tuple[str, ...]:
        with self._lock:
            return tuple(self._approved_external_media_paths)

    async def _receive_loop(self, connection: _WebSocketConnection) -> None:
        while True:
            opcode, payload = await _read_ws_frame(connection.reader)
            if opcode == 0x8:
                return
            if opcode == 0x9:
                async with connection.send_lock:
                    await _send_ws_frame(connection.writer, 0xA, payload)
                continue
            if opcode == 0x2 and connection.role == "viewer":
                if 0 < len(payload) <= MAX_AUDIO_FRAME_BYTES and len(payload) % 2 == 0:
                    producer: _WebSocketConnection | None = None
                    with self._lock:
                        session = self._sessions.get(connection.session_id)
                        if (
                            session is not None
                            and session.producer is not None
                            and session.active_asr_owner == connection.renderer_id
                        ):
                            producer = session.producer
                    if producer is not None:
                        try:
                            await producer.send_binary(payload)
                        except Exception:
                            pass
                continue
            if opcode != 0x1 or connection.role != "producer":
                continue
            event = json.loads(payload.decode("utf-8"))
            if isinstance(event, dict):
                await self._publish_event(connection.session_id, event)

    async def _publish_event(self, session_id: str, event: dict[str, Any]) -> None:
        media_path = extract_event_media_path(event)
        if media_path:
            self.approve_external_media_path(media_path)
        with self._lock:
            session = self._sessions.get(session_id)
            if session is None:
                return
            normalized_event = dict(event)
            normalized_event["seq"] = session.last_seq + 1
            if str(normalized_event.get("type") or "") == "tts.play":
                normalized_event["rendererId"] = select_renderer_locked(session)
            session.last_seq = int(normalized_event["seq"])
            self._fold_event_locked(session, normalized_event)
            update_asr_owner_for_event_locked(session, normalized_event)
            pending_acks = (
                session.pending_acks
                if str(normalized_event.get("type") or "") == "cmd.ack"
                else None
            )
            viewers = list(session.viewers)
        if pending_acks is not None:
            pending_acks.resolve(normalized_event)
        stale: list[_WebSocketConnection] = []
        for viewer in viewers:
            try:
                await viewer.send_json(normalized_event)
            except Exception:
                stale.append(viewer)
        for viewer in stale:
            await self._detach(viewer)

    async def _send_snapshot(self, connection: _WebSocketConnection) -> None:
        with self._lock:
            session = self._sessions.get(connection.session_id)
            if session is None:
                return
            claim_renderer_locked(session, connection.renderer_id)
            snapshot = {**session.snapshot, "serverTimeMs": int(time.time() * 1000)}
            seq = session.last_seq
        if connection.advertised_ws_url:
            snapshot["wsUrl"] = connection.advertised_ws_url
        await connection.send_json(
            {
                "v": 1,
                "seq": seq,
                "ts": int(time.time() * 1000),
                "type": "snapshot",
                "snapshot": snapshot,
            }
        )

    async def _send_command(self, session_id: str, command: dict[str, Any]) -> bool:
        with self._lock:
            session = self._sessions.get(session_id)
            producer = session.producer if session is not None else None
            if session is not None and not validate_audio_playback_command_locked(session, command):
                return False
            if session is None or producer is None:
                return False
            update_asr_owner_for_command_locked(session, command)
            # Same lock as the check: a copy of a stop receipt validated during the send is refused.
            claim_playback_receipt_locked(session, command)
        delivered = False
        try:
            await producer.send_json(
                {
                    "v": 1,
                    "ts": int(time.time() * 1000),
                    "type": "command",
                    "command": command,
                }
            )
            delivered = True
        finally:  # an undelivered stop receipt stays deliverable for a retry
            with self._lock:
                settle_playback_receipt_locked(session, command, delivered=delivered)
        return True

    async def _detach(self, connection: _WebSocketConnection) -> None:
        replacement: _WebSocketConnection | None = None
        detached_acks = None
        asr_disconnect_producer: _WebSocketConnection | None = None
        detached_asr_renderer = ""
        with self._lock:
            session = self._sessions.get(connection.session_id)
            if session is None:
                return
            (
                replacement,
                detached_acks,
                asr_disconnect_producer,
                detached_asr_renderer,
            ) = detach_connection_locked(session, connection)
        if detached_acks is not None:
            detached_acks.cancel_all("Producer disconnected")
        if asr_disconnect_producer is not None:
            try:
                await asr_disconnect_producer.send_json(
                    {
                        "v": 1,
                        "ts": int(time.time() * 1000),
                        "type": "command",
                        "command": {
                            "type": "pause-asr",
                            "payload": {
                                "reason": "client_disconnected",
                                "rendererId": detached_asr_renderer,
                            },
                        },
                    }
                )
            except Exception:
                pass
        if replacement is not None:
            try:
                await self._send_snapshot(replacement)
            except Exception:
                await self._detach(replacement)
