"""AsyncIO server lifecycle and WebSocket loop helpers for ChatStreamService."""

from __future__ import annotations

import asyncio
import contextlib
from typing import Any

from frontend_bridge_core.chat_stream_ownership import remember_renderer_locked
from frontend_bridge_core.chat_stream_ws import (
    _WebSocketConnection,
    _ws_base,
    accept_ws_connection,
    read_ws_handshake,
)


async def shutdown_stream_service(service: Any) -> None:
    await stop_mobile_ws_listener(service)
    server = service._server
    if server is not None:
        server.close()
        await server.wait_closed()

    with service._lock:
        sessions = list(service._sessions.values())

    for session in sessions:
        viewers = list(session.viewers)
        producer = session.producer
        for viewer in viewers:
            await viewer.close()
        if producer is not None:
            await producer.close()

    with service._lock:
        for session in service._sessions.values():
            session.viewers.clear()
            session.producer = None
            session.producer_ready.clear()
            session.active_asr_owner = ""


async def start_mobile_ws_listener(service: Any, websocket_url: str, port: int) -> str:
    if service._mobile_server is not None:
        if service._mobile_ws_url == websocket_url:
            return websocket_url
        await stop_mobile_ws_listener(service)

    async def handle_mobile_client(
        reader: asyncio.StreamReader,
        writer: asyncio.StreamWriter,
    ) -> None:
        await handle_ws_client(
            service,
            reader,
            writer,
            advertised_ws_url=websocket_url,
        )

    server = await asyncio.start_server(handle_mobile_client, "0.0.0.0", port)
    service._mobile_server = server
    service._mobile_ws_url = websocket_url
    return websocket_url


async def stop_mobile_ws_listener(service: Any) -> None:
    server = service._mobile_server
    service._mobile_server = None
    service._mobile_ws_url = ""
    if server is not None:
        server.close()
        await server.wait_closed()
    with service._lock:
        mobile_viewers = [
            viewer
            for session in service._sessions.values()
            for viewer in session.viewers
            if viewer.advertised_ws_url
        ]
    for viewer in mobile_viewers:
        await viewer.close()
        await service._detach(viewer)


def run_stream_loop(service: Any) -> None:
    loop = asyncio.new_event_loop()
    service._loop = loop
    asyncio.set_event_loop(loop)

    async def handle_default_client(
        reader: asyncio.StreamReader, writer: asyncio.StreamWriter
    ) -> None:
        await handle_ws_client(service, reader, writer)

    try:
        try:
            service._server = loop.run_until_complete(
                asyncio.start_server(handle_default_client, service.host, service.ws_port)
            )
        except OSError:
            service._server = loop.run_until_complete(
                asyncio.start_server(handle_default_client, service.host, 0)
            )
        sockets = getattr(service._server, "sockets", None) or ()
        if sockets:
            bound_port = int(sockets[0].getsockname()[1])
            if bound_port != service.ws_port:
                service.ws_port = bound_port
                service.ws_base = _ws_base(service.host, service.ws_port)
                with service._lock:
                    for session in service._sessions.values():
                        session.snapshot["wsUrl"] = service.ws_base
    except Exception as exc:  # pragma: no cover - startup failure path
        service._start_error = exc
        service._ready.set()
        return
    service._ready.set()
    try:
        loop.run_forever()
    finally:  # pragma: no cover - shutdown path
        pending = asyncio.all_tasks(loop)
        for task in pending:
            task.cancel()
        if pending:
            with contextlib.suppress(Exception):
                loop.run_until_complete(asyncio.gather(*pending, return_exceptions=True))
        loop.close()


async def handle_ws_client(
    service: Any,
    reader: asyncio.StreamReader,
    writer: asyncio.StreamWriter,
    *,
    advertised_ws_url: str = "",
) -> None:
    connection: _WebSocketConnection | None = None
    try:
        request_line, headers = await read_ws_handshake(reader)
        connection = await accept_ws_connection(
            reader,
            writer,
            request_line,
            headers,
            sessions=service._sessions,
            lock=service._lock,
            auth_token=service.auth_token,
            remember_renderer=remember_renderer_locked,
            advertised_ws_url=advertised_ws_url,
        )
        if connection.role == "viewer":
            await service._send_snapshot(connection)
        await service._receive_loop(connection)
    except asyncio.IncompleteReadError:
        pass
    except Exception:
        pass
    finally:
        if connection is not None:
            await service._detach(connection)
        try:
            writer.close()
            await writer.wait_closed()
        except Exception:
            pass
