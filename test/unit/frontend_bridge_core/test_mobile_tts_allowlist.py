"""Integration tests enforcing the shared mobile TTS allowlist across bridge, startup, and save."""

from __future__ import annotations

from contextlib import nullcontext
import json
import os
from pathlib import Path
import sys
from types import SimpleNamespace
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from application.runtime.stores import build_app_stores
from config.models import ApiConfig


def _http_post_json(url: str, token: str, payload: dict) -> tuple[int, dict]:
    data = json.dumps(payload).encode("utf-8")
    req = Request(
        url,
        data=data,
        headers={
            "Content-Type": "application/json",
            "X-Shinsekai-Bridge-Token": token,
        },
        method="POST",
    )
    try:
        with urlopen(req, timeout=5.0) as resp:
            return int(resp.status), json.loads(resp.read().decode("utf-8"))
    except HTTPError as err:
        return int(err.code), json.loads(err.read().decode("utf-8"))


def _http_get_json(url: str, token: str) -> tuple[int, dict]:
    req = Request(url, headers={"X-Shinsekai-Bridge-Token": token}, method="GET")
    with urlopen(req, timeout=5.0) as resp:
        return int(resp.status), json.loads(resp.read().decode("utf-8"))


def test_mobile_bridge_migrates_persisted_disallowed_tts_and_rejects_save(
    monkeypatch, tmp_path: Path
) -> None:
    saved_env = dict(os.environ)
    previous_cwd = Path.cwd()
    monkeypatch.setenv("SHINSEKAI_RUNTIME_TARGET", "mobile")
    monkeypatch.delenv("SHINSEKAI_PROJECT_ROOT", raising=False)
    monkeypatch.delenv("EASYAI_PROJECT_ROOT", raising=False)
    monkeypatch.setitem(sys.modules, "plugin_system", None)
    monkeypatch.setitem(sys.modules, "plugin_system.host", None)

    stores = build_app_stores(tmp_path)
    stores.api_settings.save(
        ApiConfig(
            llm_provider="Deepseek",
            llm_api_key={"Deepseek": "sk-test"},
            llm_model={"Deepseek": "deepseek-chat"},
            tts_provider="cosyvoice",
        )
    )
    stores.close()

    import mobile_bridge
    from ai.tts.registry import get_tts_adapter_registry

    get_tts_adapter_registry().reset_for_tests(restore_builtins=False)

    try:
        info = mobile_bridge.start_bridge_server(str(tmp_path), start_agent=False)
        base = info["url"]
        token = info["token"]

        status, cfg_payload = _http_get_json(f"{base}/api/config", token)
        assert status == 200
        assert cfg_payload["api_config"]["tts_provider"] == "none"

        for disallowed in ("cosyvoice", "kaggle-gpt-sovits", "browser-speech", "gpt-sovits-api"):
            post_status, err_body = _http_post_json(
                f"{base}/api/config/api",
                token,
                {
                    **cfg_payload["api_config"],
                    "tts_provider": disallowed,
                },
            )
            assert post_status == 400, disallowed
            assert err_body.get("errorCode") == "tts_mobile_provider_unavailable"
    finally:
        mobile_bridge.stop_bridge_server("test teardown")
        monkeypatch.undo()
        os.environ.clear()
        os.environ.update(saved_env)
        try:
            os.chdir(previous_cwd)
        except OSError:
            pass
        from ai.memory.runtime import reset_memory_runtime_for_tests

        reset_memory_runtime_for_tests()
        get_tts_adapter_registry().reset_for_tests(restore_builtins=True)


def test_mobile_chat_startup_skips_disallowed_tts_providers(monkeypatch) -> None:
    monkeypatch.setenv("SHINSEKAI_RUNTIME_TARGET", "mobile")

    from application.chat.runtime.provider_factories import build_tts_manager

    for provider in ("cosyvoice", "kaggle-gpt-sovits", "browser-speech", "gpt-sovits"):
        reports: list[dict] = []
        created: list[dict] = []
        cfg = SimpleNamespace(
            config=SimpleNamespace(
                api_config=ApiConfig(tts_provider=provider),
                system_config=SimpleNamespace(voice_language="zh"),
            ),
            get_gpt_sovits_config=lambda p=provider: ("", "", p),
            merged_tts_factory_kwargs=lambda _p, base=None: dict(base or {}),
        )
        runtime = SimpleNamespace(
            TTSAdapterFactory=SimpleNamespace(
                create_adapter=lambda **kw: (created.append(kw), object())[1]
            ),
            TTSManager=lambda **_kw: object(),
        )
        mgr, name = build_tts_manager(
            SimpleNamespace(tts=""),
            cfg,  # type: ignore[arg-type]
            SimpleNamespace(report=lambda **kw: reports.append(kw)),  # type: ignore[arg-type]
            runtime,
            phase=lambda _name: nullcontext(),
        )
        assert mgr is None
        assert name == provider
        assert created == []
        assert any(r.get("message_key") == "error.tts_mobile_provider_unavailable" for r in reports)
