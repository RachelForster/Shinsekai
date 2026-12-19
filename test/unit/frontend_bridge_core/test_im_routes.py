from __future__ import annotations

import importlib
import io
from http import HTTPStatus
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import threading
from types import SimpleNamespace
from urllib.request import Request, urlopen
import wave

import pytest

from application.runtime.state import BridgeState
from application.runtime.stores import build_app_stores
from frontend_bridge_core.routes.api import FrontendBridgeHandler

im_memory_module = importlib.import_module("application.im.memory_bridge")
im_send_module = importlib.import_module("application.im.send_im_message")
im_voice_module = importlib.import_module("application.im.voice")


def _wav_bytes() -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(8000)
        out.writeframes(b"\x00\x00" * 4000)
    return buf.getvalue()


def _http_json(url: str, *, method: str = "GET", token: str = "", body: dict | None = None):
    raw = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"X-Shinsekai-Bridge-Token": token}
    if raw is not None:
        headers["Content-Type"] = "application/json"
    with urlopen(Request(url, data=raw, headers=headers, method=method), timeout=5) as resp:
        return resp.status, json.loads(resp.read().decode("utf-8"))


def test_im_http_routes_and_isolated_voice_serving(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    stores = build_app_stores(tmp_path, bind_globals=False)
    cfg = SimpleNamespace(
        system_config=SimpleNamespace(ui_language="zh_CN", voice_language="ja"),
        api_config=SimpleNamespace(),
        characters=[SimpleNamespace(id="c1", name="七海", setting="学姐")],
    )
    cfg_mgr = SimpleNamespace(
        config=cfg,
        get_character_by_name=lambda n: cfg.characters[0] if n == "七海" else None,
        get_llm_api_config=lambda: ("OpenAI", "gpt-4o", "https://example.com/v1", "sk-test"),
        get_gpt_sovits_config=lambda: ("", "", "none"),
    )
    token = "test-im-token"
    state = BridgeState(
        background_manager=None,
        character_manager=None,
        config_manager=cfg_mgr,
        template_generator=None,
        auth_token=token,
        stores=stores,
        project_root_dir=str(tmp_path),
    )

    monkeypatch.setattr(im_memory_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))
    monkeypatch.setattr(
        im_send_module,
        "complete_gateway_llm",
        lambda **_kw: SimpleNamespace(
            content='{"dialog": [{"name": "七海", "text": "语音条收到！", "message_type": "voice"}]}'
        ),
    )
    monkeypatch.setattr(
        im_voice_module,
        "synthesize_gateway_tts",
        lambda **_kw: SimpleNamespace(
            audio_bytes=_wav_bytes(),
            extension=".wav",
            duration_seconds=1.5,
            provider="mock-tts",
        ),
    )

    server = ThreadingHTTPServer(("127.0.0.1", 0), FrontendBridgeHandler)
    server.state = state  # type: ignore[attr-defined]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{server.server_port}"
    try:
        status, created = _http_json(
            f"{base}/api/im/threads",
            method="POST",
            token=token,
            body={"title": "七海", "characters": ["七海"]},
        )
        assert status == HTTPStatus.OK
        tid = created["thread"]["id"]

        # Normal chat conversation store remains untouched / unpolluted.
        assert stores.conversations.list_all() == ()

        status, sent = _http_json(
            f"{base}/api/im/threads/{tid}/messages",
            method="POST",
            token=token,
            body={"text": "在吗"},
        )
        assert status == HTTPStatus.OK
        voice_url = sent["appendedMessages"][0]["voiceUrl"]
        assert voice_url.startswith(f"/api/im/threads/{tid}/voice/")

        req = Request(f"{base}{voice_url}", headers={"X-Shinsekai-Bridge-Token": token})
        with urlopen(req, timeout=5) as audio_resp:
            assert audio_resp.status == HTTPStatus.OK
            assert audio_resp.read(4) == b"RIFF"

        status, _warm = _http_json(f"{base}/api/im/voice/warmup", method="POST", token=token, body={"background": False})
        assert status == HTTPStatus.OK
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=3)
        stores.close()
