from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from application.chat import generate_chat_theme as mod
from frontend_bridge_core.routes.chat_routes import CHAT_ROUTES
from frontend_bridge_core.routes.router import ApiRequest, Router
from sdk.exception.types import AppError


class _FakeConfigStore:
    def __init__(
        self,
        *,
        provider: str = "openai",
        model: str = "gpt-4o-mini",
        base_url: str = "https://api.example.com/v1",
        api_key: str = "sk-test",
    ) -> None:
        self._tuple = (provider, model, base_url, api_key)

    def get_llm_api_config(self) -> tuple[str, str, str, str]:
        return self._tuple

    def merged_llm_factory_kwargs(self, _provider: str, base_kwargs: dict) -> dict:
        return dict(base_kwargs)


def test_generate_chat_theme_rejects_blank_prompt_and_missing_config() -> None:
    store = _FakeConfigStore()
    with pytest.raises(AppError) as blank_exc:
        mod.generate_chat_theme(store, prompt="   ")
    assert blank_exc.value.error_code == "chat_theme_ai_prompt_required"
    assert blank_exc.value.http_status == 400

    empty_store = _FakeConfigStore(provider="", model="", api_key="")
    with pytest.raises(AppError) as cfg_exc:
        mod.generate_chat_theme(empty_store, prompt="Hoshina observatory")
    assert cfg_exc.value.error_code == "llm_config_incomplete"
    assert cfg_exc.value.http_status == 400


def test_generate_chat_theme_refine_preserves_assets_strips_logs_and_clamps(monkeypatch) -> None:
    captured: dict[str, str] = {}

    class _FakeManager:
        def __init__(self, *, adapter, user_template: str, tools_enabled: bool) -> None:
            captured["system"] = user_template

        def chat(self, user_prompt: str, **_kwargs) -> str:
            captured["user"] = user_prompt
            return (
                '```json\n'
                + json.dumps(
                    {
                        "summary": "Starlight observatory palette for Hoshina",
                        "tokens": {
                            "logs": {"panel": {"background": "#000000"}},
                            "global": {"themeColor": "#f472b6", "scrimOpacity": 1.6},
                            "dialog": {
                                "background": "rgba(18, 17, 38, 0.9)",
                                "backgroundImage": "evil.png",
                                "backdropBlurPx": 99,
                                "color": "#fff4fb",
                                "ctcColor": "url(https://bad.example/x.png)",
                            },
                            "name": {"decoration": "line-dots", "background": "#f472b6", "color": "#ffffff"},
                        },
                    },
                    ensure_ascii=False,
                )
                + "\n```"
            )

    monkeypatch.setattr(mod.LLMAdapterFactory, "create_adapter", lambda **_kw: object())
    monkeypatch.setattr(mod, "LLMManager", _FakeManager)

    current = {
        "schema": 1,
        "id": "my-theme",
        "name": {"zh_CN": "星奈的主题", "en": "Hoshina Theme"},
        "preview": "preview.png",
        "tokens": {
            "global": {"themeColor": "#d4788e"},
            "dialog": {"backgroundImage": "assets/frame-dialog.svg", "padding": 20},
        },
    }
    res = mod.generate_chat_theme(
        _FakeConfigStore(),
        prompt="Make it darker observatory indigo",
        mode="refine",
        current_manifest=current,
        locale="en",
    )

    assert "tokens.logs" in captured["system"]
    assert "Make it darker observatory indigo" in captured["user"]
    assert res.summary == "Starlight observatory palette for Hoshina"
    assert res.manifest["id"] == "my-theme"
    assert res.manifest["preview"] == "preview.png"
    assert "logs" not in res.manifest["tokens"]
    assert res.manifest["tokens"]["dialog"]["backgroundImage"] == "assets/frame-dialog.svg"
    assert res.manifest["tokens"]["dialog"]["backdropBlurPx"] == 32
    assert "ctcColor" not in res.manifest["tokens"]["dialog"]
    assert res.manifest["tokens"]["global"]["scrimOpacity"] == 1.0


def test_generate_chat_theme_fresh_and_route_dispatch(monkeypatch) -> None:
    class _FakeManager:
        def __init__(self, **_kwargs) -> None:
            pass

        def chat(self, _prompt: str, **_kwargs) -> str:
            return json.dumps(
                {
                    "summary": "Cyber blue theme",
                    "name": {"zh_CN": "赛博蓝", "en": "Cyber Blue", "ja": "サイバーブルー"},
                    "tokens": {
                        "global": {"themeColor": "#00f5ff"},
                        "dialog": {"background": "#040b18", "color": "#e9fbff"},
                    },
                }
            )

    monkeypatch.setattr(mod.LLMAdapterFactory, "create_adapter", lambda **_kw: object())
    monkeypatch.setattr(mod, "LLMManager", _FakeManager)

    router = Router(list(CHAT_ROUTES))
    matched = router.match("POST", "/api/chat/themes/generate")
    assert matched is not None
    req = ApiRequest(
        state=SimpleNamespace(config_manager=_FakeConfigStore()),
        method="POST",
        path="/api/chat/themes/generate",
        query={},
        params={},
        body={"prompt": "Cyber blue HUD", "mode": "fresh"},
    )
    resp = matched.route.handler(req)
    assert resp.data["summary"] == "Cyber blue theme"
    assert resp.data["manifest"]["id"] == "cyber-blue"
    assert resp.data["manifest"]["tokens"]["global"]["themeColor"] == "#00f5ff"
