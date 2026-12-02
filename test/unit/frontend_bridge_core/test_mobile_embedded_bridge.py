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
    finally:
        mobile_bridge.stop_bridge_server("test teardown")
        monkeypatch.undo()
        _restore_env(saved_env)
        try:
            os.chdir(previous_cwd)
        except OSError:
            pass
        from ai.memory.runtime import reset_memory_runtime_for_tests
        from ai.tts.registry import configure_builtin_tts_adapters

        reset_memory_runtime_for_tests()
        configure_builtin_tts_adapters()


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

