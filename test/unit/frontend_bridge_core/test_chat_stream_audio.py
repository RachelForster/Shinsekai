from __future__ import annotations

import base64
import json
import socket
import threading
import time
from urllib.parse import parse_qs, urlencode, urlparse

from frontend_bridge_core.chat_stream import ChatStreamService
from frontend_bridge_core.transport.ws_client import WSClientSink


def _free_bridge_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1] - 1


def _open_ws(
    url: str,
    *,
    session_id: str,
    role: str,
    renderer_id: str = "",
) -> socket.socket:
    parsed = urlparse(url)
    host = parsed.hostname or "127.0.0.1"
    port = parsed.port or 80
    path = parsed.path or "/ws"
    query = parse_qs(parsed.query)
    query["sessionId"] = [session_id]
    query["role"] = [role]
    if renderer_id:
        query["rendererId"] = [renderer_id]
    target = f"{path}?{urlencode({key: values[-1] for key, values in query.items()})}"
    key = base64.b64encode(b"test-key-123456").decode("ascii")
    request = (
        f"GET {target} HTTP/1.1\r\n"
        f"Host: {host}:{port}\r\n"
        "Upgrade: websocket\r\n"
        "Connection: Upgrade\r\n"
        f"Sec-WebSocket-Key: {key}\r\n"
        "Sec-WebSocket-Version: 13\r\n"
        "\r\n"
    ).encode("utf-8")
    sock = socket.create_connection((host, port), timeout=5.0)
    sock.settimeout(5.0)
    sock.sendall(request)
    response = b""
    while b"\r\n\r\n" not in response:
        chunk = sock.recv(1)
        if not chunk:
            raise ConnectionError("websocket handshake failed")
        response += chunk
    if b"101" not in response.split(b"\r\n", 1)[0]:
        raise ConnectionError(f"unexpected websocket handshake response: {response!r}")
    return sock


def _read_event(sock: socket.socket) -> dict:
    opcode, payload = WSClientSink._read_frame(sock)
    if opcode == 0x8:
        raise ConnectionError("websocket closed")
    return json.loads(payload.decode("utf-8"))


def _wait_for_event(sock: socket.socket, predicate, *, timeout: float = 5.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        event = _read_event(sock)
        if predicate(event):
            return event
    raise AssertionError("timed out waiting for websocket event")


def _wait_until(predicate, *, timeout: float = 5.0, interval: float = 0.02) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        if predicate():
            return
        time.sleep(interval)
    raise AssertionError("timed out waiting for condition")


def _close_ws(sock: socket.socket) -> None:
    try:
        WSClientSink._send_control_frame(sock, 0x8, b"")
    except Exception:
        pass
    try:
        sock.close()
    except OSError:
        pass


def test_viewer_binary_audio_forwards_only_for_active_asr_owner_and_drops_invalid_frames() -> None:
    service = ChatStreamService(host="127.0.0.1", bridge_port=_free_bridge_port())
    service.start()
    owner_viewer = None
    other_viewer = None
    sink = None
    try:
        session = service.create_session()
        received_chunks: list[bytes] = []
        received_commands: list[dict] = []
        sink = WSClientSink(session["producerEndpoint"])
        sink.set_audio_chunk_handler(received_chunks.append)
        sink.set_command_handler(received_commands.append)
        sink.emit({"type": "status.change", "status": "idle"})
        assert service.wait_for_producer(session["sessionId"], timeout=3.0)

        owner_viewer = _open_ws(
            session["wsUrl"],
            session_id=session["sessionId"],
            role="viewer",
            renderer_id="r-owner",
        )
        other_viewer = _open_ws(
            session["wsUrl"],
            session_id=session["sessionId"],
            role="viewer",
            renderer_id="r-other",
        )
        _wait_for_event(owner_viewer, lambda event: event.get("type") == "snapshot")
        _wait_for_event(other_viewer, lambda event: event.get("type") == "snapshot")

        assert service.send_command(
            session["sessionId"],
            {
                "cmdId": "cmd-asr-1",
                "type": "resume-asr",
                "payload": {"audioSource": "client", "rendererId": "r-owner"},
            },
        )
        _wait_until(lambda: any(cmd.get("cmdId") == "cmd-asr-1" for cmd in received_commands))
        _wait_until(lambda: service._sessions[session["sessionId"]].active_asr_owner == "r-owner")

        WSClientSink._send_control_frame(other_viewer, 0x2, b"\x01\x00" * 160)
        time.sleep(0.05)
        WSClientSink._send_control_frame(owner_viewer, 0x2, b"\x01\x02\x03")
        WSClientSink._send_control_frame(owner_viewer, 0x2, b"\x00" * 65538)
        expected_pcm = b"\x02\x00" * 160
        WSClientSink._send_control_frame(owner_viewer, 0x2, expected_pcm)

        _wait_until(lambda: len(received_chunks) >= 1)
        assert received_chunks == [expected_pcm]

        assert service.send_command(
            session["sessionId"],
            {
                "cmdId": "cmd-asr-stop",
                "type": "pause-asr",
                "payload": {"rendererId": "r-owner"},
            },
        )
        _wait_until(lambda: service._sessions[session["sessionId"]].active_asr_owner == "")
        WSClientSink._send_control_frame(owner_viewer, 0x2, b"\x03\x00" * 160)
        time.sleep(0.05)
        assert received_chunks == [expected_pcm]
    finally:
        if other_viewer is not None:
            _close_ws(other_viewer)
        if owner_viewer is not None:
            _close_ws(owner_viewer)
        if sink is not None:
            sink.close()
        service.stop()


def test_detaching_active_asr_owner_notifies_producer_and_asr_state_clears_owner() -> None:
    service = ChatStreamService(host="127.0.0.1", bridge_port=_free_bridge_port())
    service.start()
    owner_viewer = None
    sink = None
    try:
        session = service.create_session()
        received_commands: list[dict] = []
        sink = WSClientSink(session["producerEndpoint"])
        sink.set_command_handler(received_commands.append)
        sink.emit({"type": "status.change", "status": "idle"})
        assert service.wait_for_producer(session["sessionId"], timeout=3.0)

        owner_viewer = _open_ws(
            session["wsUrl"],
            session_id=session["sessionId"],
            role="viewer",
            renderer_id="r-owner",
        )
        _wait_for_event(owner_viewer, lambda event: event.get("type") == "snapshot")

        assert service.send_command(
            session["sessionId"],
            {
                "cmdId": "cmd-hold-1",
                "type": "begin-asr-hold",
                "payload": {"audioSource": "client", "rendererId": "r-owner"},
            },
        )
        _wait_until(lambda: service._sessions[session["sessionId"]].active_asr_owner == "r-owner")

        sink.emit({"type": "asr.state", "enabled": False, "loading": False, "running": False})
        _wait_for_event(
            owner_viewer,
            lambda event: event.get("type") == "asr.state" and event.get("enabled") is False,
        )
        _wait_until(lambda: service._sessions[session["sessionId"]].active_asr_owner == "")

        assert service.send_command(
            session["sessionId"],
            {
                "cmdId": "cmd-asr-2",
                "type": "resume-asr",
                "payload": {"audioSource": "client", "rendererId": "r-owner"},
            },
        )
        _wait_until(lambda: service._sessions[session["sessionId"]].active_asr_owner == "r-owner")

        _close_ws(owner_viewer)
        owner_viewer = None

        _wait_until(
            lambda: any(
                cmd.get("type") == "pause-asr"
                and cmd.get("payload") == {"reason": "client_disconnected", "rendererId": "r-owner"}
                for cmd in received_commands
            )
        )
        assert service._sessions[session["sessionId"]].active_asr_owner == ""
    finally:
        if owner_viewer is not None:
            _close_ws(owner_viewer)
        if sink is not None:
            sink.close()
        service.stop()
