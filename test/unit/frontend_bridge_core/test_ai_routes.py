"""Loopback HTTP integration tests for /api/ai/* routes, Bearer auth, and CORS."""

from __future__ import annotations

import base64
from http import HTTPStatus
from http.server import ThreadingHTTPServer
import json
import socket
import threading
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest

from application.ai_gateway import (
    GatewayASRResult,
    GatewayLLMDelta,
    GatewayLLMResult,
    GatewayT2IResult,
    GatewayTTSResult,
    GatewayVisionResult,
)
from application.runtime.state import BridgeState
from frontend_bridge_core.plugin_auth import issue_plugin_token
from frontend_bridge_core.routes.ai_routes import AI_ROUTES
from frontend_bridge_core.routes.api import FrontendBridgeHandler
from frontend_bridge_core.routes.router import BodyKind


def _http_call(
    url: str,
    *,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    body: dict | None = None,
):
    raw_body = json.dumps(body).encode("utf-8") if body is not None else None
    req_headers = dict(headers or {})
    if raw_body is not None:
        req_headers.setdefault("Content-Type", "application/json")
    return urlopen(Request(url, data=raw_body, headers=req_headers, method=method), timeout=5)


@pytest.fixture
def live_bridge(monkeypatch):
    master_token = "master-gateway-secret"
    plugin_token = issue_plugin_token(master_token, "com.doki.chat")
    state = BridgeState(
        background_manager=None,
        character_manager=None,
        config_manager=object(),
        template_generator=None,
        auth_token=master_token,
    )

    monkeypatch.setattr(
        "frontend_bridge_core.routes.ai_routes.inspect_ai_capabilities",
        lambda _cfg: {"version": 1, "llm": {"available": True}, "tts": {"available": True}},
    )
    monkeypatch.setattr(
        "frontend_bridge_core.routes.ai_routes.complete_gateway_llm",
        lambda **_kw: GatewayLLMResult(
            content="Hello from host",
            reasoning="Step 1",
            provider="Deepseek",
            model="deepseek-chat",
        ),
    )

    def _fake_stream(**_kw):
        def _gen():
            yield GatewayLLMDelta(reasoning="Think ")
            yield GatewayLLMDelta(content="Part 1 ")
            yield GatewayLLMDelta(content="Part 2")

        return "Deepseek", "deepseek-chat", _gen()

    monkeypatch.setattr("frontend_bridge_core.routes.ai_routes.stream_gateway_llm", _fake_stream)
    monkeypatch.setattr(
        "frontend_bridge_core.routes.ai_routes.synthesize_gateway_tts",
        lambda **_kw: GatewayTTSResult(
            audio_bytes=b"RIFF\x00\x00\x00\x00WAVEfmt ",
            mime_type="audio/wav",
            extension=".wav",
            duration_seconds=1.5,
            provider="gpt-sovits",
            character_name="Alice",
        ),
    )
    monkeypatch.setattr(
        "frontend_bridge_core.routes.ai_routes.describe_gateway_vision",
        lambda **kw: GatewayVisionResult(
            description=f"Saw {len(kw['image_bytes'])} bytes",
            provider="ChatGPT",
            model="gpt-4o",
            mode="native",
        ),
    )
    monkeypatch.setattr(
        "frontend_bridge_core.routes.ai_routes.transcribe_gateway_asr",
        lambda **kw: GatewayASRResult(
            transcript="ok",
            language="en",
            emotion="NEUTRAL",
            emotion_confidence=0.9,
            emotion_scores={"NEUTRAL": 0.9},
            audio_event="Speech",
            duration_seconds=0.5,
            provider="sensevoice",
            prosody={"rmsDbfs": -20.0} if kw.get("include_prosody") else None,
        ),
    )
    monkeypatch.setattr(
        "frontend_bridge_core.routes.ai_routes.generate_gateway_t2i",
        lambda **_kw: GatewayT2IResult(
            image_bytes=b"\x89PNG\r\n\x1a\nimg",
            mime_type="image/png",
            provider="comfyui",
        ),
    )

    server = ThreadingHTTPServer(("127.0.0.1", 0), FrontendBridgeHandler)
    server.state = state
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield {
            "base": f"http://127.0.0.1:{server.server_address[1]}",
            "master": master_token,
            "plugin": plugin_token,
        }
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def test_ai_gateway_auth_cors_and_all_endpoints(live_bridge) -> None:
    base = live_bridge["base"]
    plugin_bearer = {"Authorization": f"Bearer {live_bridge['plugin']}"}
    master_bearer = {"Authorization": f"Bearer {live_bridge['master']}"}

    # CORS preflight exposes Authorization allow-header and AI response headers.
    with _http_call(
        f"{base}/api/ai/llm/chat/completions",
        method="OPTIONS",
        headers={"Origin": "http://127.0.0.1:5173"},
    ) as preflight:
        assert preflight.status == HTTPStatus.NO_CONTENT
        assert "Authorization" in preflight.headers["Access-Control-Allow-Headers"]
        exposed = preflight.headers["Access-Control-Expose-Headers"]
        assert "X-Audio-Duration" in exposed
        assert "X-Ai-Provider" in exposed
        assert "X-Ai-Model" in exposed

    # Invalid bearer token is rejected.
    with pytest.raises(HTTPError) as bad_auth:
        _http_call(f"{base}/api/ai/capabilities", headers={"Authorization": "Bearer wrong"})
    assert bad_auth.value.code == HTTPStatus.FORBIDDEN

    # GET /api/ai/capabilities works for plugin Bearer and master Bearer.
    for hdrs in (plugin_bearer, master_bearer):
        with _http_call(f"{base}/api/ai/capabilities", headers=hdrs) as resp:
            assert json.loads(resp.read())["version"] == 1

    # Plugin Bearer still cannot access restricted host routes.
    for restricted in ("/api/config", "/api/agent/sessions", "/data/config/api.yaml"):
        with pytest.raises(HTTPError) as denied:
            _http_call(f"{base}{restricted}", headers=plugin_bearer)
        assert denied.value.code == HTTPStatus.FORBIDDEN

    # Non-streaming LLM JSON completion.
    with _http_call(
        f"{base}/api/ai/llm/chat/completions",
        method="POST",
        headers=plugin_bearer,
        body={"model": "shinsekai-host", "messages": [{"role": "user", "content": "hi"}]},
    ) as resp:
        data = json.loads(resp.read())
        assert data["object"] == "chat.completion"
        assert data["choices"][0]["message"]["content"] == "Hello from host"
        assert data["choices"][0]["message"]["reasoning_content"] == "Step 1"

    # Streaming SSE LLM completion.
    with _http_call(
        f"{base}/api/ai/llm/chat/completions",
        method="POST",
        headers=plugin_bearer,
        body={"messages": [{"role": "user", "content": "hi"}], "stream": True},
    ) as resp:
        assert resp.headers["Content-Type"].startswith("text/event-stream")
        assert resp.headers["X-Ai-Provider"] == "Deepseek"
        raw_sse = resp.read().decode("utf-8")
        assert "data: [DONE]" in raw_sse
        assert '"reasoning_content": "Think "' in raw_sse
        assert '"content": "Part 2"' in raw_sse

    # TTS bytes and base64.
    with _http_call(
        f"{base}/api/ai/tts/synthesize",
        method="POST",
        headers=plugin_bearer,
        body={"text": "hello", "characterName": "Alice"},
    ) as resp:
        assert resp.headers["Content-Type"] == "audio/wav"
        assert resp.headers["X-Audio-Duration"] == "1.5"
        assert resp.headers["X-Ai-Provider"] == "gpt-sovits"
        assert resp.read().startswith(b"RIFF")

    with _http_call(
        f"{base}/api/ai/tts/synthesize",
        method="POST",
        headers=plugin_bearer,
        body={"text": "hello", "responseFormat": "base64"},
    ) as resp:
        tts_json = json.loads(resp.read())
        assert base64.b64decode(tts_json["audioBase64"]).startswith(b"RIFF")

    # Vision describe (data URI ok, remote http URL rejected).
    img_b64 = base64.b64encode(b"\x89PNG\r\n\x1a\n123").decode("ascii")
    with _http_call(
        f"{base}/api/ai/vision/describe",
        method="POST",
        headers=plugin_bearer,
        body={"imageDataUrl": f"data:image/png;base64,{img_b64}", "prompt": "desc"},
    ) as resp:
        vision_json = json.loads(resp.read())
        assert vision_json["mode"] == "native"
        assert "Saw 11 bytes" in vision_json["description"]

    with pytest.raises(HTTPError) as remote_img:
        _http_call(
            f"{base}/api/ai/vision/describe",
            method="POST",
            headers=plugin_bearer,
            body={"imageUrl": "https://example.com/a.png"},
        )
    assert remote_img.value.code == HTTPStatus.BAD_REQUEST

    # ASR transcribe.
    audio_b64 = base64.b64encode(b"RIFF\x00\x00\x00\x00WAVE").decode("ascii")
    with _http_call(
        f"{base}/api/ai/asr/transcribe",
        method="POST",
        headers=plugin_bearer,
        body={"audioBase64": audio_b64, "language": "en", "includeProsody": False},
    ) as resp:
        asr_json = json.loads(resp.read())
        assert asr_json["transcript"] == "ok"
        assert "prosody" not in asr_json

    # T2I generate bytes & bad base64 rejection.
    with _http_call(
        f"{base}/api/ai/t2i/generate",
        method="POST",
        headers=plugin_bearer,
        body={"prompt": "sunny sky", "responseFormat": "bytes"},
    ) as resp:
        assert resp.headers["Content-Type"] == "image/png"
        assert resp.headers["X-Ai-Provider"] == "comfyui"
        assert resp.read().startswith(b"\x89PNG")

    with pytest.raises(HTTPError) as bad_b64:
        _http_call(
            f"{base}/api/ai/t2i/generate",
            method="POST",
            headers=plugin_bearer,
            body={"prompt": "sky", "referenceImageBase64": "not-valid-base64!!!"},
        )
    assert bad_b64.value.code == HTTPStatus.BAD_REQUEST


def test_ai_routes_reject_oversized_content_length_before_reading_body(live_bridge) -> None:
    json_routes = [route for route in AI_ROUTES if route.body_kind is BodyKind.JSON]
    assert json_routes
    for route in json_routes:
        assert route.max_body_bytes is not None and route.max_body_bytes > 0

    host_port = live_bridge["base"].split("://", 1)[1]
    host, port_str = host_port.split(":")
    raw_request = (
        "POST /api/ai/tts/synthesize HTTP/1.1\r\n"
        f"Host: {host_port}\r\n"
        f"Authorization: Bearer {live_bridge['plugin']}\r\n"
        "Content-Type: application/json\r\n"
        "Content-Length: 2097152\r\n"
        "\r\n"
    ).encode("ascii")

    with socket.create_connection((host, int(port_str)), timeout=3) as sock:
        sock.settimeout(3)
        sock.sendall(raw_request)
        chunks: list[bytes] = []
        while True:
            chunk = sock.recv(4096)
            if not chunk:
                break
            chunks.append(chunk)

    raw_response = b"".join(chunks).decode("utf-8", errors="replace")
    status_line, _, body_text = raw_response.partition("\r\n\r\n")
    assert "413" in status_line.splitlines()[0]
    payload = json.loads(body_text)
    assert payload["errorCode"] == "http.payload_too_large"
