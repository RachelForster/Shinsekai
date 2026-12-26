"""WebSocket frame primitives, handshake handling, and session models for ChatStreamService."""

from __future__ import annotations

import asyncio
import base64
from collections import OrderedDict
from dataclasses import dataclass, field
import hashlib
import hmac
import json
import secrets
import threading
import time
from typing import Any
from urllib.parse import parse_qs, urlparse
import uuid

from frontend_bridge_core.chat_command_acks import CommandAckRegistry

MAX_AUDIO_FRAME_BYTES = 65536


def _external_host(bind_host: str) -> str:
    host = str(bind_host or "").strip()
    if host in {"", "0.0.0.0", "::", "[::]"}:
        return "127.0.0.1"
    return host


def _http_base(host: str, port: int) -> str:
    return f"http://{_external_host(host)}:{int(port)}"


def _ws_base(host: str, port: int) -> str:
    return f"ws://{_external_host(host)}:{int(port)}/ws"


@dataclass(eq=False)
class _WebSocketConnection:
    reader: asyncio.StreamReader
    writer: asyncio.StreamWriter
    role: str
    session_id: str
    advertised_ws_url: str = ""
    connected_at: float = field(default_factory=time.time)
    renderer_id: str = ""
    send_lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    async def send_json(self, payload: dict[str, Any]) -> None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        async with self.send_lock:
            await _send_ws_frame(self.writer, 0x1, data)

    async def send_binary(self, payload: bytes) -> None:
        async with self.send_lock:
            await _send_ws_frame(self.writer, 0x2, payload)

    async def close(self) -> None:
        try:
            async with self.send_lock:
                await _send_ws_frame(self.writer, 0x8, b"")
        except Exception:
            pass
        try:
            self.writer.close()
            await self.writer.wait_closed()
        except Exception:
            pass


@dataclass
class _ChatStreamSession:
    session_id: str
    snapshot: dict[str, Any]
    last_seq: int = 0
    producer_token: str = field(
        default_factory=lambda: secrets.token_urlsafe(32),
        repr=False,
    )
    producer: _WebSocketConnection | None = None
    producer_ready: threading.Event = field(default_factory=threading.Event, repr=False)
    renderer_seen_at: dict[str, float] = field(default_factory=dict, repr=False)
    viewers: set[_WebSocketConnection] = field(default_factory=set)
    pending_acks: CommandAckRegistry = field(default_factory=CommandAckRegistry, repr=False)
    active_asr_owner: str = ""
    created_at: float = field(default_factory=time.time)
    stopped_playbacks: OrderedDict[str, str] = field(default_factory=OrderedDict, repr=False)
    """Voices an event took off ``activePlayback`` (``tts.skip``, a newer ``tts.play``) before their
    renderer's stop receipt came: ``playbackId`` -> the renderer that owned it, oldest first."""
    receipts_in_flight: set[str] = field(default_factory=set, repr=False)
    """``playbackId`` of each voice whose stop receipt is being sent to the runtime right now; every
    other receipt for it is refused until that send settles."""


async def _send_ws_frame(writer: asyncio.StreamWriter, opcode: int, payload: bytes) -> None:
    header = bytearray([0x80 | (opcode & 0x0F)])
    length = len(payload)
    if length < 126:
        header.append(length)
    elif length < 65536:
        header.append(126)
        header.extend(length.to_bytes(2, "big"))
    else:
        header.append(127)
        header.extend(length.to_bytes(8, "big"))
    writer.write(bytes(header) + payload)
    await writer.drain()


async def _read_ws_frame(reader: asyncio.StreamReader) -> tuple[int, bytes]:
    header = await reader.readexactly(2)
    opcode = header[0] & 0x0F
    masked = bool(header[1] & 0x80)
    length = header[1] & 0x7F
    if length == 126:
        length = int.from_bytes(await reader.readexactly(2), "big")
    elif length == 127:
        length = int.from_bytes(await reader.readexactly(8), "big")
    mask = await reader.readexactly(4) if masked else b""
    payload = await reader.readexactly(length)
    if masked:
        payload = bytes(byte ^ mask[index % 4] for index, byte in enumerate(payload))
    return opcode, payload


async def read_ws_handshake(reader: asyncio.StreamReader) -> tuple[str, dict[str, str]]:
    raw = await reader.readuntil(b"\r\n\r\n")
    text = raw.decode("utf-8", errors="replace")
    lines = text.split("\r\n")
    request_line = lines[0]
    headers: dict[str, str] = {}
    for line in lines[1:]:
        if not line or ":" not in line:
            continue
        key, value = line.split(":", 1)
        headers[key.strip().lower()] = value.strip()
    return request_line, headers


async def accept_ws_connection(
    reader: asyncio.StreamReader,
    writer: asyncio.StreamWriter,
    request_line: str,
    headers: dict[str, str],
    *,
    sessions: dict[str, _ChatStreamSession],
    lock: threading.Lock,
    auth_token: str,
    remember_renderer: Any,
    advertised_ws_url: str = "",
) -> _WebSocketConnection:
    parts = request_line.split()
    if len(parts) < 2 or parts[0].upper() != "GET":
        raise ValueError("invalid websocket request")
    query = parse_qs(urlparse(parts[1]).query)
    session_id = str((query.get("sessionId") or [""])[0]).strip()
    role = str((query.get("role") or ["viewer"])[0]).strip() or "viewer"
    renderer_id = str((query.get("rendererId") or [""])[0]).strip()[:128]
    if role not in {"producer", "viewer"}:
        raise ValueError("invalid websocket role")
    client_token = str((query.get("shinsekai_bridge_token") or query.get("token") or [""])[0]).strip()
    producer_token = str((query.get("shinsekai_producer_token") or [""])[0]).strip()
    if not session_id:
        raise ValueError("missing sessionId")
    with lock:
        session = sessions.get(session_id)
        if session is None:
            raise ValueError("unknown session")
        expected_producer_token = session.producer_token
    if role == "producer":
        if not hmac.compare_digest(producer_token, expected_producer_token):
            raise ValueError("invalid websocket producer token")
    elif auth_token and not hmac.compare_digest(client_token, auth_token):
        raise ValueError("invalid websocket auth token")
    key = headers.get("sec-websocket-key", "")
    accept = base64.b64encode(
        hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode("utf-8")).digest()
    ).decode("ascii")
    response = (
        "HTTP/1.1 101 Switching Protocols\r\n"
        "Upgrade: websocket\r\n"
        "Connection: Upgrade\r\n"
        f"Sec-WebSocket-Accept: {accept}\r\n"
        "\r\n"
    ).encode("utf-8")
    writer.write(response)
    await writer.drain()
    connection = _WebSocketConnection(
        reader=reader,
        writer=writer,
        role=role,
        session_id=session_id,
        advertised_ws_url=advertised_ws_url,
        renderer_id=renderer_id or (uuid.uuid4().hex if role == "viewer" else ""),
    )
    old_producer: _WebSocketConnection | None = None
    with lock:
        session = sessions[session_id]
        if role == "producer":
            if session.producer is not None and session.producer is not connection:
                old_producer = session.producer
            session.producer = connection
            session.producer_ready.set()
        else:
            session.viewers.add(connection)
            remember_renderer(session, connection.renderer_id)
    if old_producer is not None:
        await old_producer.close()
    return connection
