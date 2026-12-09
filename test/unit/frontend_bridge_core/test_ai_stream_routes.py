"""Loopback HTTP integration tests for realtime ASR and video streaming routes."""

from __future__ import annotations

import base64
from http import HTTPStatus
from http.server import ThreadingHTTPServer
import json
import socket
import struct
import threading
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import zlib

import pytest

from application.ai_gateway import (
    GatewayVisionResult,
    reset_streaming_asr_registry,
    reset_streaming_vision_registry,
)
from application.runtime.state import BridgeState
from frontend_bridge_core.plugin_auth import issue_plugin_token
from frontend_bridge_core.routes.api import FrontendBridgeHandler
from sdk.adapters.asr import SyncPcmASRAdapter


def _solid_png(r: int, g: int, b: int, *, width: int = 8, height: int = 8) -> bytes:
    raw = b"".join(b"\x00" + bytes([r, g, b]) * width for _ in range(height))

    def _chunk(tag: bytes, payload: bytes) -> bytes:
        crc = zlib.crc32(tag + payload) & 0xFFFFFFFF
        return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", crc)

    return (
        b"\x89PNG\r\n\x1a\n"
        + _chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + _chunk(b"IDAT", zlib.compress(raw))
        + _chunk(b"IEND", b"")
    )


class _RouteSyncASR(SyncPcmASRAdapter):
    def __init__(self, language: str, callback, **_kw) -> None:
        super().__init__(language, callback)
        self._total = 0

    def keep_warm_on_hold(self) -> bool:
        return True

    def decode_pcm(self, pcm_int16_16k: bytes) -> None:
        self._total += len(pcm_int16_16k)
        self.callback(f"partial:{self._total}", True)

    def flush_stream(self, *, emit: bool = True) -> None:
        total = self._total
        self._total = 0
        if emit and total > 0:
            self.callback(f"final:{total}", is_partial=False)


def _http_req(
    url: str,
    *,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    body: dict | bytes | None = None,
    content_type: str = "application/json",
):
    req_headers = dict(headers or {})
    if isinstance(body, dict):
        data = json.dumps(body).encode("utf-8")
        req_headers.setdefault("Content-Type", content_type)
    else:
        data = body
        if data is not None and content_type:
            req_headers.setdefault("Content-Type", content_type)
    return urlopen(Request(url, data=data, headers=req_headers, method=method), timeout=5)


def _send_chunked_post(
    port: int,
    path: str,
    chunks: list[bytes],
    *,
    headers: dict[str, str],
) -> tuple[int, dict]:
    wire = [
        f"POST {path} HTTP/1.1\r\n".encode("ascii"),
        f"Host: 127.0.0.1:{port}\r\n".encode("ascii"),
        b"Transfer-Encoding: chunked\r\n",
        b"Connection: close\r\n",
    ]
    for k, v in headers.items():
        wire.append(f"{k}: {v}\r\n".encode("ascii"))
    wire.append(b"\r\n")
    for part in chunks:
        wire.append(f"{len(part):x}\r\n".encode("ascii"))
        wire.append(part + b"\r\n")
    wire.append(b"0\r\n\r\n")

    with socket.create_connection(("127.0.0.1", port), timeout=5) as sock:
        sock.sendall(b"".join(wire))
        raw_resp = bytearray()
        while True:
            block = sock.recv(4096)
            if not block:
                break
            raw_resp.extend(block)
    head, _, payload = bytes(raw_resp).partition(b"\r\n\r\n")
    status = int(head.splitlines()[0].split()[1])
    return status, json.loads(payload.decode("utf-8"))


def _read_sse_events(url: str, headers: dict[str, str], out: list[tuple[str, dict]]) -> None:
    req = Request(url, headers=headers, method="GET")
    with urlopen(req, timeout=5) as resp:
        cur_event = ""
        cur_data: list[str] = []
        for raw_line in resp:
            line = raw_line.decode("utf-8").rstrip("\r\n")
            if line == "":
                if cur_data:
                    out.append((cur_event, json.loads("\n".join(cur_data))))
                    if cur_event == "session.closed":
                        return
                cur_event = ""
                cur_data = []
            elif line.startswith(":"):
                continue
            elif line.startswith("event:"):
                cur_event = line.partition(":")[2].strip()
            elif line.startswith("data:"):
                cur_data.append(line.partition(":")[2].strip())


@pytest.fixture
def live_stream_bridge(monkeypatch):
    master = "master-stream-secret"
    plugin_a = issue_plugin_token(master, "plugin.alpha")
    plugin_b = issue_plugin_token(master, "plugin.beta")
    state = BridgeState(
        background_manager=None,
        character_manager=None,
        config_manager=object(),
        template_generator=None,
        auth_token=master,
    )

    monkeypatch.setattr(
        "application.ai_gateway.stream_asr.build_streaming_asr_adapter",
        lambda **kw: (_RouteSyncASR(kw["language"], kw["callback"]), "fake_asr", "streaming"),
    )
    monkeypatch.setattr(
        "application.ai_gateway.stream_vision.inspect_ai_capabilities",
        lambda _cfg: {"version": 1, "vision": {"available": True}},
    )
    counter = [0]

    def _fake_vision(**kw):
        counter[0] += 1
        return GatewayVisionResult(
            description=f"seen-{counter[0]}-{len(kw['image_bytes'])}",
            provider="ChatGPT",
            model="gpt-4o",
            mode="native",
        )

    monkeypatch.setattr("application.ai_gateway.stream_vision_model.describe_gateway_vision", _fake_vision)

    server = ThreadingHTTPServer(("127.0.0.1", 0), FrontendBridgeHandler)
    server.state = state
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield {
            "port": server.server_address[1],
            "base": f"http://127.0.0.1:{server.server_address[1]}",
            "master": master,
            "plugin_a": plugin_a,
            "plugin_b": plugin_b,
        }
    finally:
        reset_streaming_asr_registry(state)
        reset_streaming_vision_registry(state)
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def test_asr_stream_routes_sse_binary_chunked_and_isolation(live_stream_bridge) -> None:
    base = live_stream_bridge["base"]
    port = live_stream_bridge["port"]
    hdr_a = {"Authorization": f"Bearer {live_stream_bridge['plugin_a']}"}
    hdr_b = {"Authorization": f"Bearer {live_stream_bridge['plugin_b']}"}

    # 1. Create streaming ASR session as plugin_a (201 Created).
    with _http_req(
        f"{base}/api/ai/asr/stream/sessions",
        method="POST",
        headers=hdr_a,
        body={"language": "zh", "sampleRate": 16000},
    ) as resp:
        assert resp.status == HTTPStatus.CREATED
        created = json.loads(resp.read().decode("utf-8"))
    sid = created["sessionId"]
    assert created["provider"] == "fake_asr"

    # 2. Cross-plugin isolation checks.
    with _http_req(f"{base}/api/ai/asr/stream/sessions", headers=hdr_b) as resp:
        assert json.loads(resp.read().decode("utf-8"))["sessions"] == []
    with pytest.raises(HTTPError) as forbidden:
        _http_req(f"{base}/api/ai/asr/stream/sessions/{sid}", headers=hdr_b)
    assert forbidden.value.code == HTTPStatus.FORBIDDEN

    # 3. Subscribe to live SSE events in background.
    sse_events: list[tuple[str, dict]] = []
    sse_thread = threading.Thread(
        target=_read_sse_events,
        args=(f"{base}/api/ai/asr/stream/sessions/{sid}/events", hdr_a, sse_events),
        daemon=True,
    )
    sse_thread.start()
    threading.Event().wait(0.05)

    # 4. Push JSON pcmBase64 + raw audio/pcm binary + chunked HTTP stream.
    pcm_a = b"\x10\x00" * 160
    with _http_req(
        f"{base}/api/ai/asr/stream/sessions/{sid}/audio",
        method="POST",
        headers=hdr_a,
        body={"pcmBase64": base64.b64encode(pcm_a).decode("ascii"), "afterSeq": 0},
    ) as resp:
        assert resp.status == HTTPStatus.OK

    with _http_req(
        f"{base}/api/ai/asr/stream/sessions/{sid}/audio?sampleRate=16000&flush=1&afterSeq=0",
        method="POST",
        headers=hdr_a,
        body=b"\x20\x00" * 100,
        content_type="audio/pcm",
    ) as resp:
        flushed = json.loads(resp.read().decode("utf-8"))
        assert flushed["finalCount"] == 1
        assert flushed["finals"][0]["text"] == f"final:{len(pcm_a) + 200}"

    status, chunked_resp = _send_chunked_post(
        port,
        f"/api/ai/asr/stream/sessions/{sid}/audio?finish=1",
        [b"\x01\x00" * 50 + b"\x02", b"\x00" + b"\x03\x00" * 49],
        headers={**hdr_a, "Content-Type": "audio/pcm"},
    )
    assert status == HTTPStatus.OK
    assert chunked_resp["status"] == "closed"
    assert chunked_resp["finalCount"] == 2
    assert chunked_resp["finals"][1]["text"] == "final:200"

    sse_thread.join(timeout=3)
    ev_names = [name for name, _ in sse_events]
    assert ev_names[0] == "session.ready"
    assert "asr.partial" in ev_names
    assert ev_names.count("asr.final") == 2
    assert ev_names[-1] == "session.closed"


def test_vision_stream_routes_sse_mjpeg_and_security(live_stream_bridge) -> None:
    base = live_stream_bridge["base"]
    port = live_stream_bridge["port"]
    hdr_a = {"Authorization": f"Bearer {live_stream_bridge['plugin_a']}"}
    hdr_b = {"Authorization": f"Bearer {live_stream_bridge['plugin_b']}"}
    png1 = _solid_png(200, 10, 10)
    png2 = _solid_png(10, 200, 10)

    # 1. Create streaming vision session.
    with _http_req(
        f"{base}/api/ai/vision/stream/sessions",
        method="POST",
        headers=hdr_a,
        body={"intervalMs": 100, "prompt": "Describe frame"},
    ) as resp:
        assert resp.status == HTTPStatus.CREATED
        assert resp.headers.get("Access-Control-Expose-Headers")
        created = json.loads(resp.read().decode("utf-8"))
    vid = created["sessionId"]

    sse_events: list[tuple[str, dict]] = []
    sse_thread = threading.Thread(
        target=_read_sse_events,
        args=(f"{base}/api/ai/vision/stream/sessions/{vid}/events", hdr_a, sse_events),
        daemon=True,
    )
    sse_thread.start()
    threading.Event().wait(0.05)

    # 2. JSON wait=True frame recognition.
    with _http_req(
        f"{base}/api/ai/vision/stream/sessions/{vid}/frames",
        method="POST",
        headers=hdr_a,
        body={"imageBase64": base64.b64encode(png1).decode("ascii"), "wait": True},
    ) as resp:
        out = json.loads(resp.read().decode("utf-8"))
        assert out["skipped"] is False
        assert out["result"]["description"] == f"seen-1-{len(png1)}"

    # 3. Reject remote URLs on vision stream frames.
    with pytest.raises(HTTPError) as bad_url:
        _http_req(
            f"{base}/api/ai/vision/stream/sessions/{vid}/frames",
            method="POST",
            headers=hdr_a,
            body={"imageUrl": "https://example.com/cam.jpg"},
        )
    assert bad_url.value.code == HTTPStatus.BAD_REQUEST

    # 4. Chunked multipart/x-mixed-replace MJPEG stream with wait=1.
    mjpeg_stream = (
        b"--frame\r\nContent-Type: image/png\r\n\r\n"
        + png2
        + b"\r\n--frame\r\nContent-Type: image/png\r\nContent-Length: "
        + str(len(png1)).encode("ascii")
        + b"\r\n\r\n"
        + png1
        + b"\r\n--frame--\r\n"
    )
    status, mjpeg_out = _send_chunked_post(
        port,
        f"/api/ai/vision/stream/sessions/{vid}/frames?force=1&wait=1",
        [mjpeg_stream[:40], mjpeg_stream[40:]],
        headers={**hdr_a, "Content-Type": "multipart/x-mixed-replace; boundary=frame"},
    )
    assert status == HTTPStatus.OK
    assert mjpeg_out["ingestedFrames"] == 2
    assert mjpeg_out["analyzedFrames"] >= 2

    # 5. Cross-plugin DELETE denied; owner DELETE closes & triggers session.closed SSE.
    with pytest.raises(HTTPError) as del_forbidden:
        _http_req(f"{base}/api/ai/vision/stream/sessions/{vid}", method="DELETE", headers=hdr_b)
    assert del_forbidden.value.code == HTTPStatus.FORBIDDEN

    with _http_req(f"{base}/api/ai/vision/stream/sessions/{vid}", method="DELETE", headers=hdr_a) as resp:
        closed = json.loads(resp.read().decode("utf-8"))
        assert closed["status"] == "closed"

    sse_thread.join(timeout=3)
    ev_names = [name for name, _ in sse_events]
    assert ev_names[0] == "session.ready"
    assert "vision.result" in ev_names
    assert ev_names[-1] == "session.closed"
