"""Integration tests for the embedded loopback bridge & in-process mobile chat runtime."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import textwrap
from pathlib import Path
from queue import Queue
from typing import Any
from urllib.request import Request, urlopen

from application.runtime.context import AppRuntime, app_runtime_scope
from sdk.messages import PresentationMessage

_REPO_ROOT = Path(__file__).resolve().parents[3]


def _http_get_json(url: str, token: str) -> tuple[int, Any]:
    req = Request(url, headers={"X-Shinsekai-Bridge-Token": token}, method="GET")
    with urlopen(req, timeout=5.0) as resp:
        return int(resp.status), json.loads(resp.read().decode("utf-8"))


def _snapshot_env() -> dict[str, str]:
    return dict(os.environ)


def _restore_env(snapshot: dict[str, str]) -> None:
    os.environ.clear()
    os.environ.update(snapshot)


def test_mobile_bridge_starts_loopback_http_and_serves_routes(
    monkeypatch, tmp_path: Path
) -> None:
    saved_env = _snapshot_env()
    previous_cwd = Path.cwd()
    monkeypatch.setenv("SHINSEKAI_RUNTIME_TARGET", "mobile")
    monkeypatch.delenv("SHINSEKAI_PROJECT_ROOT", raising=False)
    monkeypatch.delenv("EASYAI_PROJECT_ROOT", raising=False)
    monkeypatch.setitem(sys.modules, "plugin_system", None)
    monkeypatch.setitem(sys.modules, "plugin_system.host", None)

    import mobile_bridge
    from ai.tts.registry import get_tts_adapter_registry

    get_tts_adapter_registry().reset_for_tests(restore_builtins=False)

    try:
        info = mobile_bridge.start_bridge_server(
            str(tmp_path),
            start_agent=False,
        )
        assert info["host"] == "127.0.0.1"
        assert int(info["port"]) > 0
        assert len(info["token"]) >= 16
        assert mobile_bridge.start_bridge_server(str(tmp_path), start_agent=False) == info

        base = info["url"]
        token = info["token"]
        for route in (
            "/api/health",
            "/api/config",
            "/api/characters",
            "/api/plugins",
            "/api/plugins/chat-ui-contributions",
            "/api/plugins/session-behaviors",
            "/api/plugins/sidebar-pages",
            "/api/plugins/sections",
            "/api/plugins/status",
        ):
            status, body = _http_get_json(f"{base}{route}", token)
            assert status == 200, route
            assert body is not None

        _, cfg_payload = _http_get_json(f"{base}/api/config", token)
        assert cfg_payload["api_config"]["tts_provider"] == "none"
        tts_values = {item["value"] for item in cfg_payload["adapter_catalog"]["tts"]}
        assert tts_values == {
            "none",
            "siliconflow-tts",
            "openai-tts",
            "qwen-tts",
            "minimax-tts",
            "fish-audio-cloud",
            "elevenlabs-tts",
        }
        assert tts_values.isdisjoint({"cosyvoice", "kaggle-gpt-sovits", "gpt-sovits", "genie-tts"})
    finally:
        mobile_bridge.stop_bridge_server("test teardown")
        monkeypatch.undo()
        _restore_env(saved_env)
        try:
            os.chdir(previous_cwd)
        except OSError:
            pass
        from ai.memory.runtime import reset_memory_runtime_for_tests

        reset_memory_runtime_for_tests()
        get_tts_adapter_registry().reset_for_tests(restore_builtins=True)


def test_mobile_bridge_starts_in_isolated_subprocess_without_desktop_packages(
    tmp_path: Path,
) -> None:
    """Block all desktop/native packages and prove mobile_bridge starts and serves HTTP."""
    script = textwrap.dedent(
        f"""
        import json
        import os
        import sys
        from urllib.request import Request, urlopen

        sys.path.insert(0, {str(_REPO_ROOT)!r})
        for blocked in (
            "PyQt5",
            "PySide6",
            "av",
            "cv2",
            "fastembed",
            "mem0",
            "numpy",
            "onnxruntime",
            "pandas",
            "plugin_system",
            "plugin_system.host",
            "pyaudio",
            "pygame",
            "sherpa_onnx",
            "tiktoken",
            "torch",
            "transformers",
            "vosk",
        ):
            sys.modules[blocked] = None

        os.environ["SHINSEKAI_RUNTIME_TARGET"] = "mobile"
        import mobile_bridge
        import application.chat.runtime.session  # noqa: F401
        import application.runtime.workers.presentation_worker  # noqa: F401

        info = mobile_bridge.start_bridge_server({str(tmp_path)!r}, start_agent=False)
        try:
            req = Request(
                info["url"] + "/api/config",
                headers={{"X-Shinsekai-Bridge-Token": info["token"]}},
                method="GET",
            )
            with urlopen(req, timeout=5.0) as resp:
                assert resp.status == 200
                payload = json.loads(resp.read().decode("utf-8"))
                assert "api_config" in payload or "apiConfig" in payload
        finally:
            mobile_bridge.stop_bridge_server("subprocess test teardown")
        print("SUBPROCESS_MOBILE_BRIDGE_OK")
        """
    )
    result = subprocess.run(
        [sys.executable, "-c", script],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert result.returncode == 0, (
        f"Isolated mobile bridge subprocess failed:\nSTDOUT:\n{result.stdout}\nSTDERR:\n{result.stderr}"
    )
    assert "SUBPROCESS_MOBILE_BRIDGE_OK" in result.stdout


def test_presentation_worker_runs_on_mobile_without_pygame(
    monkeypatch,
) -> None:
    monkeypatch.setenv("SHINSEKAI_RUNTIME_TARGET", "mobile")
    monkeypatch.setitem(sys.modules, "pygame", None)
    monkeypatch.setitem(sys.modules, "plugin_system.host", None)

    from application.runtime.workers.presentation_worker import PresentationWorker

    presented: list[tuple[str, str]] = []

    class _StubUiUpdates:
        audio_playback_owner = "frontend"
        bg_group: list[Any] = []
        replay_recorder = None

        def hide_busy_bar(self) -> None:
            pass

        def update_dialog(self, name: str, text: str, _color: str, **_kwargs: Any) -> None:
            presented.append((name, text))

        def resolve_effect(self, **_kwargs: Any) -> None:
            pass

    presentation_queue: Queue[Any] = Queue()
    ui_updates = _StubUiUpdates()
    runtime = AppRuntime(
        config=None,
        ui_update_manager=ui_updates,
        llm_manager=None,
        tts_manager=None,
        t2i_manager=None,
        bgm_list=[],
        user_input_queue=Queue(),
        dialog_queue=Queue(),
        presentation_queue=presentation_queue,
        text_processor=None,
        opencc=None,
    )
    worker = PresentationWorker(input_queue=presentation_queue)
    with app_runtime_scope(runtime):
        worker._init_app()
        assert worker.dialog_channel is None
        worker.ui_out_dispatcher.init_handlers()
        worker.ui_out_dispatcher.dispatch(
            PresentationMessage(
                audio_path="",
                character_name="NARR",
                speech="雨夜里的霓虹微微闪烁。",
                sprite="-1",
                is_system_message=True,
                timeout=0.0,
            )
        )

    assert presented == [("NARR", "雨夜里的霓虹微微闪烁。")]


def test_in_process_chat_runs_and_stops_cleanly(
    monkeypatch, tmp_path: Path
) -> None:
    saved_env = _snapshot_env()
    monkeypatch.setenv("SHINSEKAI_RUNTIME_TARGET", "mobile")
    monkeypatch.setenv("SHINSEKAI_PROJECT_ROOT", str(tmp_path))
    monkeypatch.setenv("EASYAI_PROJECT_ROOT", str(tmp_path))
    monkeypatch.setitem(sys.modules, "plugin_system", None)
    monkeypatch.setitem(sys.modules, "plugin_system.host", None)
    monkeypatch.setitem(sys.modules, "pygame", None)

    from application.chat.runtime.launch_args import CHAT_LAUNCH_CONFIG_ENV
    from frontend_bridge_core.chat_stream import ChatStreamService
    from frontend_bridge_core.transport.in_process_chat import (
        spawn_in_process_chat,
        stop_in_process_chat,
    )
    from sdk.adapters.llm import LLMAdapter

    class _StubLlmAdapter(LLMAdapter):
        def _payload(self) -> str:
            return json.dumps(
                {
                    "dialog": [
                        {
                            "character_name": "NARR",
                            "speech": "python-mobile-backend-ok",
                            "sprite": "-1",
                            "is_system_message": True,
                        }
                    ]
                },
                ensure_ascii=False,
            )

        def chat(self, messages: list, stream: bool = False, **kwargs: Any) -> Any:
            del messages, kwargs
            payload = self._payload()
            if stream:
                return iter([{"choices": [{"delta": {"content": payload}}]}])
            return {"choices": [{"message": {"content": payload}}]}

        def supports_native_image_input(self) -> bool:
            return False

    template_dir = tmp_path / "data" / "character_templates"
    template_dir.mkdir(parents=True, exist_ok=True)
    (template_dir / "_temp.txt").write_text("你是一个测试助手。", encoding="utf-8")

    from application.runtime.stores import build_app_stores
    from config.config_manager import ConfigManager

    stores = build_app_stores(tmp_path)
    stream = ChatStreamService(host="127.0.0.1", bridge_port=0, auth_token="tok-test")
    stream.start()
    try:
        cfg = ConfigManager()
        api_cfg = cfg.config.api_config.model_copy(
            update={"llm_provider": "openai", "tts_provider": "none", "t2i_provider": ""}
        )
        cfg.config.api_config = api_cfg
        cfg.save_api_config()

        import ai.llm.llm_manager as llm_manager_mod

        monkeypatch.setattr(
            llm_manager_mod.LLMAdapterFactory,
            "create_adapter",
            staticmethod(lambda **_kw: _StubLlmAdapter()),
        )

        session_info = stream.create_session()
        session_id = session_info["sessionId"]
        launch_cfg = {
            "template": "_temp",
            "t2i": "",
            "tts": "none",
            "stream_endpoint": session_info["producerEndpoint"],
        }
        handle, log_path = spawn_in_process_chat(
            ["in-process-mobile-chat"],
            cwd=tmp_path,
            env={CHAT_LAUNCH_CONFIG_ENV: json.dumps(launch_cfg)},
        )
        assert log_path.name == "main.log"
        assert stream.wait_for_producer(session_id, timeout=15.0)

        import time

        ready_deadline = time.monotonic() + 15.0
        while time.monotonic() < ready_deadline:
            snap = stream.get_snapshot(session_id) or {}
            if (snap.get("initTask") or {}).get("status") == "succeeded":
                break
            time.sleep(0.05)
        else:
            raise AssertionError(
                f"Chat initialization did not succeed: {stream.get_snapshot(session_id)}"
            )

        ack = stream.send_command_and_wait_ack(
            session_id,
            {
                "cmdId": "cmd-1",
                "type": "send-message",
                "payload": {"text": "你好", "attachments": []},
            },
            timeout=5.0,
        )
        assert ack["ok"] is True, f"send-message ack failed: {ack}"

        deadline = time.monotonic() + 10.0
        found_narration = False
        while time.monotonic() < deadline:
            snap = stream.get_snapshot(session_id) or {}
            lines = json.dumps(snap, ensure_ascii=False)
            if "python-mobile-backend-ok" in lines:
                found_narration = True
                break
            time.sleep(0.05)

        assert found_narration, (
            f"Expected Python narration in stream snapshot, got: {stream.get_snapshot(session_id)}"
        )
        stop_in_process_chat(handle, wait_timeout=5.0)
        assert handle.poll() == 0
    finally:
        stream.stop()
        stores.close()
        monkeypatch.undo()
        _restore_env(saved_env)
        from ai.tts.registry import configure_builtin_tts_adapters

        configure_builtin_tts_adapters()


def test_in_process_chat_propagates_wait_timeout_and_blocks_overlap(
    monkeypatch, tmp_path: Path
) -> None:
    import pytest
    import frontend_bridge_core.transport.in_process_chat as ipc_mod

    blocked_handle = ipc_mod.InProcessChatHandle(["in-process-mobile-chat"])
    with pytest.raises(subprocess.TimeoutExpired):
        ipc_mod.stop_in_process_chat(blocked_handle, wait_timeout=0.05)
    assert blocked_handle.stop_requested is True
    blocked_handle.finish(0)

    live_handle = ipc_mod.InProcessChatHandle(["in-process-mobile-chat"])
    monkeypatch.setattr(ipc_mod, "_active_session_handle", live_handle)
    with pytest.raises(RuntimeError, match="already running"):
        ipc_mod.spawn_in_process_chat(
            ["in-process-mobile-chat"],
            cwd=tmp_path,
            env={},
        )

    monkeypatch.setattr(ipc_mod, "_active_session_handle", None)

    def _boom_start(self) -> None:
        raise RuntimeError("thread start failed")

    monkeypatch.setattr(ipc_mod.threading.Thread, "start", _boom_start)
    with pytest.raises(RuntimeError, match="thread start failed"):
        ipc_mod.spawn_in_process_chat(
            ["in-process-mobile-chat"],
            cwd=tmp_path,
            env={},
        )
    assert ipc_mod._active_session_handle is None


def test_mobile_bridge_defaults_agent_off_and_serializes_stop_with_start(
    monkeypatch, tmp_path: Path
) -> None:
    import threading
    import time

    saved_env = _snapshot_env()
    previous_cwd = Path.cwd()
    monkeypatch.setenv("SHINSEKAI_RUNTIME_TARGET", "mobile")
    monkeypatch.delenv("SHINSEKAI_PROJECT_ROOT", raising=False)
    monkeypatch.delenv("EASYAI_PROJECT_ROOT", raising=False)
    monkeypatch.setitem(sys.modules, "plugin_system", None)
    monkeypatch.setitem(sys.modules, "plugin_system.host", None)

    import frontend_bridge_core.mobile_server as mobile_server
    import mobile_bridge
    from application.chat.composition import has_custom_chat_launcher
    from frontend_bridge_core.lifecycle import get_bridge_state

    agent_calls: list[tuple[str, int]] = []
    monkeypatch.setattr(
        mobile_server,
        "_start_agent_services_async",
        lambda _state, *, host, port, **_kw: agent_calls.append((host, port)),
    )

    try:
        info1 = mobile_bridge.start_bridge_server(str(tmp_path))
        assert agent_calls == []
        assert info1["port"] > 0

        real_shutdown = mobile_server.shutdown_bridge_runtime
        shutdown_entered = threading.Event()
        shutdown_release = threading.Event()
        shutdown_calls: list[str] = []

        def _slow_shutdown(reason: str = "shutdown") -> None:
            shutdown_calls.append(reason)
            shutdown_entered.set()
            assert shutdown_release.wait(timeout=5.0)
            real_shutdown(reason)

        monkeypatch.setattr(mobile_server, "shutdown_bridge_runtime", _slow_shutdown)

        stop_thread = threading.Thread(
            target=lambda: mobile_server.stop_embedded_bridge("serialized stop"),
        )
        stop_thread.start()
        assert shutdown_entered.wait(timeout=5.0)

        restarted: list[dict[str, Any]] = []
        start_done = threading.Event()

        def _restart() -> None:
            restarted.append(
                mobile_server.start_embedded_bridge(str(tmp_path), start_agent=False)
            )
            start_done.set()

        start_thread = threading.Thread(target=_restart)
        start_thread.start()
        time.sleep(0.1)
        assert start_done.is_set() is False

        shutdown_release.set()
        stop_thread.join(timeout=5.0)
        start_thread.join(timeout=5.0)
        assert start_done.is_set() is True
        assert len(restarted) == 1
        assert get_bridge_state() is not None
        assert has_custom_chat_launcher() is True
        assert mobile_server.get_embedded_bridge_info() == restarted[0]

        shutdown_calls.clear()
        mobile_server.stop_embedded_bridge("teardown")
        mobile_server.stop_embedded_bridge("noop second stop")
        assert len(shutdown_calls) == 1

        from sdk.logging import configure as logging_configure

        assert logging_configure._listener is None
    finally:
        mobile_bridge.stop_bridge_server("test cleanup")
        monkeypatch.undo()
        _restore_env(saved_env)
        try:
            os.chdir(previous_cwd)
        except OSError:
            pass
        from ai.memory.runtime import reset_memory_runtime_for_tests
        from ai.tts.registry import get_tts_adapter_registry

        reset_memory_runtime_for_tests()
        get_tts_adapter_registry().reset_for_tests(restore_builtins=True)

