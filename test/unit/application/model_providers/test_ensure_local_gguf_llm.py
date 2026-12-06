"""Unit tests for desktop local GGUF LLM runtime readiness."""

from __future__ import annotations

from types import SimpleNamespace
import sys
from types import ModuleType

import pytest

from application.model_providers.ensure_local_gguf_llm import (
    ensure_local_gguf_llm_ready,
    is_local_gguf_llm_provider,
)
from sdk.exception.types import AppError


def _make_config(
    *,
    provider: str = "llama.cpp",
    base_url: str = "http://127.0.0.1:8091/v1",
    model: str = "Qwen/Qwen3-VL-2B-Instruct-GGUF:Q4_K_M",
):
    return SimpleNamespace(
        llm_provider=provider,
        llm_base_url=base_url,
        llm_base_urls={provider: base_url},
        llm_model={provider: model},
        llm_api_key={},
        perception_python_path="",
    )


def _install_fake_launcher(monkeypatch, *, manager, setup_result):
    module = ModuleType("application.perception.server_launcher")
    module.get_perception_server_manager = lambda: manager
    module.inspect_perception_setup = lambda **_kwargs: setup_result
    monkeypatch.setitem(sys.modules, "application.perception.server_launcher", module)


def test_non_local_mobile_and_remote_urls_skip_local_gguf(monkeypatch) -> None:
    assert is_local_gguf_llm_provider("llama.cpp") is True
    assert is_local_gguf_llm_provider("LLAMA.CPP") is True
    assert is_local_gguf_llm_provider("Deepseek") is False

    assert ensure_local_gguf_llm_ready(_make_config(provider="Deepseek")) is False

    monkeypatch.setattr(
        "application.model_providers.ensure_local_gguf_llm.is_mobile", lambda: True
    )
    assert ensure_local_gguf_llm_ready(_make_config()) is False

    monkeypatch.setattr(
        "application.model_providers.ensure_local_gguf_llm.is_mobile", lambda: False
    )
    assert (
        ensure_local_gguf_llm_ready(
            _make_config(base_url="https://remote.example.com/v1")
        )
        is False
    )


def test_returns_true_when_matching_local_server_already_running(monkeypatch) -> None:
    monkeypatch.setattr(
        "application.model_providers.ensure_local_gguf_llm.is_mobile", lambda: False
    )

    class _Manager:
        def __init__(self) -> None:
            self.started = False

        def status(self, explicit_python_path: str = ""):
            return {"running": True, "baseUrl": "http://127.0.0.1:8091/v1"}

        def start(self, **_kwargs):
            self.started = True
            return {"running": True}

    manager = _Manager()
    _install_fake_launcher(monkeypatch, manager=manager, setup_result={"modelCached": True})

    assert ensure_local_gguf_llm_ready(_make_config()) is True
    assert manager.started is False


def test_uncached_model_raises_local_gguf_not_ready(monkeypatch) -> None:
    monkeypatch.setattr(
        "application.model_providers.ensure_local_gguf_llm.is_mobile", lambda: False
    )

    class _Manager:
        def status(self, explicit_python_path: str = ""):
            return {"running": False, "starting": False}

    _install_fake_launcher(
        monkeypatch,
        manager=_Manager(),
        setup_result={
            "modelCached": False,
            "status": "not_started",
            "message": "weights missing",
        },
    )

    with pytest.raises(AppError) as exc_info:
        ensure_local_gguf_llm_ready(_make_config())

    assert exc_info.value.error_code == "local_gguf_not_ready"
    assert exc_info.value.http_status == 400
    assert exc_info.value.error_params == {"detail": "weights missing"}


def test_starts_local_gguf_and_polls_until_running(monkeypatch) -> None:
    monkeypatch.setattr(
        "application.model_providers.ensure_local_gguf_llm.is_mobile", lambda: False
    )
    monkeypatch.setattr("application.model_providers.ensure_local_gguf_llm.time.sleep", lambda _s: None)

    class _Manager:
        def __init__(self) -> None:
            self.calls = 0
            self.start_kwargs = None

        def status(self, explicit_python_path: str = ""):
            self.calls += 1
            if self.calls == 1:
                return {"running": False, "starting": False, "baseUrl": ""}
            return {"running": True, "starting": False, "baseUrl": "http://127.0.0.1:8091/v1"}

        def start(self, **kwargs):
            self.start_kwargs = kwargs
            return {"running": False, "starting": True, "baseUrl": kwargs["base_url"]}

    manager = _Manager()
    _install_fake_launcher(
        monkeypatch,
        manager=manager,
        setup_result={"modelCached": True, "status": "ready"},
    )

    assert ensure_local_gguf_llm_ready(_make_config(), timeout_sec=5.0) is True
    assert manager.start_kwargs is not None
    assert manager.start_kwargs["base_url"] == "http://127.0.0.1:8091/v1"


def test_failed_status_raises_local_gguf_start_failed(monkeypatch) -> None:
    monkeypatch.setattr(
        "application.model_providers.ensure_local_gguf_llm.is_mobile", lambda: False
    )

    class _Manager:
        def status(self, explicit_python_path: str = ""):
            return {"running": False, "starting": False}

        def start(self, **_kwargs):
            return {"running": False, "state": "failed", "error": "port busy"}

    _install_fake_launcher(
        monkeypatch,
        manager=_Manager(),
        setup_result={"modelCached": True, "status": "ready"},
    )

    with pytest.raises(AppError) as exc_info:
        ensure_local_gguf_llm_ready(_make_config(), timeout_sec=5.0)

    assert exc_info.value.error_code == "local_gguf_start_failed"
    assert exc_info.value.http_status == 500
    assert exc_info.value.error_params == {"detail": "port busy"}
