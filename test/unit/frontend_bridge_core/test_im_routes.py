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

im_memory_module = importlib.import_module("application.im.history.memory_bridge")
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

    tts_texts: list[str] = []
    monkeypatch.setattr(im_memory_module, "is_shared_memory_available", lambda **_kw: (False, "idle"))
    monkeypatch.setattr(
        im_send_module,
        "complete_gateway_llm",
        lambda **_kw: SimpleNamespace(
            content='<say from="七海" voice="true">语音条收到！<tr>ボイスメッセージ届いたよ！</tr></say>'
        ),
    )
    monkeypatch.setattr(
        im_voice_module,
        "synthesize_gateway_tts",
        lambda **kw: (
            tts_texts.append(str(kw.get("text") or ""))
            or SimpleNamespace(
                audio_bytes=_wav_bytes(),
                extension=".wav",
                duration_seconds=1.5,
                provider="mock-tts",
            )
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
        created_thread = created["thread"]
        tid = created_thread["id"]
        assert created_thread["lastPreview"] == ""
        assert isinstance(created_thread["createdAt"], int) and created_thread["createdAt"] > 0
        assert isinstance(created_thread["updatedAt"], int) and created_thread["updatedAt"] > 0
        assert created_thread["lastMessageAt"] == 0

        # Normal chat conversation store remains untouched / unpolluted.
        assert stores.conversations.list_all() == ()

        status, sent = _http_json(
            f"{base}/api/im/threads/{tid}/messages",
            method="POST",
            token=token,
            body={"message": [{"type": "text", "data": {"text": "在吗"}}]},
        )
        assert status == HTTPStatus.OK
        sent_thread = sent["thread"]
        assert sent_thread["lastPreview"]
        assert isinstance(sent_thread["lastMessageAt"], int) and sent_thread["lastMessageAt"] > 0

        user_msg = sent["userMessage"]
        assert user_msg["sender"]
        assert user_msg["detailType"] == "private"
        assert user_msg["userId"] == user_msg["sender"]
        assert user_msg["message"] == [{"type": "text", "data": {"text": "在吗"}}]
        assert user_msg["altMessage"] == "在吗"
        assert isinstance(user_msg["createdAt"], int) and user_msg["createdAt"] > 0
        assert "speaker" not in user_msg and "content" not in user_msg and "timestampMs" not in user_msg
        assert "text" not in user_msg and "voiceUrl" not in user_msg and "attachments" not in user_msg

        assert tts_texts == ["ボイスメッセージ届いたよ！"]
        ai_msg = sent["appendedMessages"][0]
        assert ai_msg["sender"] == "七海"
        assert ai_msg["detailType"] == "private"
        assert ai_msg["altMessage"] == "语音条收到！"
        assert ai_msg["message"][0]["type"] == "voice"
        assert ai_msg["message"][0]["data"]["text"] == "语音条收到！"
        assert ai_msg["message"][0]["data"]["translate"] == "ボイスメッセージ届いたよ！"
        assert ai_msg["message"][0]["data"]["read"] is False
        assert isinstance(ai_msg["createdAt"], int) and ai_msg["createdAt"] > 0
        voice_url = ai_msg["message"][0]["data"]["url"]
        assert voice_url.startswith(f"/api/im/threads/{tid}/voice/")

        status, fetched = _http_json(
            f"{base}/api/im/threads/{tid}",
            method="GET",
            token=token,
        )
        assert status == HTTPStatus.OK
        assert fetched["thread"]["lastPreview"] == sent_thread["lastPreview"]
        assert len(fetched["messages"]) == 2
        assert fetched["messages"][0]["altMessage"] == "在吗"
        assert fetched["messages"][1]["sender"] == "七海"
        assert fetched["messages"][1]["message"][0]["data"]["url"] == voice_url

        req = Request(f"{base}{voice_url}", headers={"X-Shinsekai-Bridge-Token": token})
        with urlopen(req, timeout=5) as audio_resp:
            assert audio_resp.status == HTTPStatus.OK
            assert audio_resp.read(4) == b"RIFF"

        status, _warm = _http_json(f"{base}/api/im/voice/warmup", method="POST", token=token, body={"background": False})
        assert status == HTTPStatus.OK

        status, target_created = _http_json(
            f"{base}/api/im/threads",
            method="POST",
            token=token,
            body={"title": "Forward Target", "characters": ["七海"]},
        )
        assert status == HTTPStatus.OK
        target_tid = target_created["thread"]["id"]
        status, forwarded = _http_json(
            f"{base}/api/im/threads/{target_tid}/forward",
            method="POST",
            token=token,
            body={
                "sourceThreadId": tid,
                "messageIds": [user_msg["id"]],
                "mode": "merged",
                "comment": "看这条",
            },
        )
        assert status == HTTPStatus.OK
        assert len(forwarded["forwardedMessages"]) == 2
        assert forwarded["forwardedMessages"][0]["message"][0]["type"] == "shinsekai.forward"
        assert forwarded["forwardedMessages"][1]["altMessage"] == "看这条"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=3)
        stores.close()
