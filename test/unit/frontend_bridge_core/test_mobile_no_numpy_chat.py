"""Tests proving mobile embedded chat startup and memory tools bypass NumPy."""

from __future__ import annotations

import subprocess
import sys
import textwrap
from pathlib import Path
from types import SimpleNamespace
from typing import Any

_REPO_ROOT = Path(__file__).resolve().parents[3]


def test_mobile_memory_capability_and_tools_bypass_numpy(
    monkeypatch,
) -> None:
    monkeypatch.setenv("SHINSEKAI_RUNTIME_TARGET", "mobile")
    for blocked in ("numpy", "ai.memory.operations", "ai.memory.media_assets"):
        monkeypatch.setitem(sys.modules, blocked, None)

    from application.chat.capabilities.contracts import (
        SessionRuntimeCapabilityContext,
        StartupCapabilityContext,
    )
    from application.chat.capabilities.memory import (
        MemorySessionCapability,
        is_memory_auto_enabled,
    )
    from ai.tools.memory_tools import (
        _tool_memory_forget,
        _tool_memory_remember,
        _tool_memory_search,
    )

    assert is_memory_auto_enabled() is False

    cap = MemorySessionCapability()
    assert cap.init_chat_flags() == {"memory_enabled": False}
    cap.on_llm_ready(
        StartupCapabilityContext(
            args=SimpleNamespace(),
            config=SimpleNamespace(),
            llm_adapter=None,
            llm_manager=None,
            plugin_manager=None,
            hook_dispatcher=None,
            character_names=("星奈",),
        )
    )
    assert cap.turn_context_providers() == ()

    emitted: list[dict[str, Any]] = []
    cap.configure_session_runtime(
        SessionRuntimeCapabilityContext(
            mode="stream",
            args=SimpleNamespace(),
            config=SimpleNamespace(),
            startup=SimpleNamespace(),
            runtime=SimpleNamespace(),
            transport=SimpleNamespace(emit=emitted.append),
            ui_updates=None,
            chat_turn_service=None,
            app_runtime=None,
        )
    )
    assert emitted == []

    cap.command_handlers()["set-memory-mode"]({"memoryMode": "isolated"})
    cap.on_shutdown()

    assert _tool_memory_search("hello")["status"] == "unavailable"
    assert _tool_memory_remember("fact")["status"] == "unavailable"
    assert _tool_memory_forget("id-1")["status"] == "unavailable"


def test_mobile_in_process_chat_startup_succeeds_without_numpy_in_isolated_subprocess(
    tmp_path: Path,
) -> None:
    script = textwrap.dedent(
        f"""
        import json
        import os
        import sys
        import time
        from pathlib import Path

        sys.path.insert(0, {str(_REPO_ROOT)!r})
        for blocked in (
            "cv2",
            "fastembed",
            "mem0",
            "numpy",
            "onnxruntime",
            "plugin_system",
            "plugin_system.host",
            "pygame",
            "sherpa_onnx",
            "torch",
        ):
            sys.modules[blocked] = None

        root = Path({str(tmp_path)!r})
        os.environ["SHINSEKAI_RUNTIME_TARGET"] = "mobile"
        os.environ["SHINSEKAI_PROJECT_ROOT"] = str(root)
        os.environ["EASYAI_PROJECT_ROOT"] = str(root)
        (root / "data" / "character_templates").mkdir(parents=True, exist_ok=True)
        (root / "data" / "character_templates" / "_temp.txt").write_text("测试", encoding="utf-8")

        from application.chat.runtime.launch_args import CHAT_LAUNCH_CONFIG_ENV
        from application.runtime.stores import build_app_stores
        from config.config_manager import ConfigManager
        from frontend_bridge_core.chat_stream import ChatStreamService
        from frontend_bridge_core.transport.in_process_chat import (
            spawn_in_process_chat,
            stop_in_process_chat,
        )
        import ai.llm.llm_manager as llm_manager_mod
        from sdk.adapters.llm import LLMAdapter

        class _StubAdapter(LLMAdapter):
            def chat(self, messages, stream=False, **kwargs):
                del messages, kwargs
                payload = json.dumps({{"dialog": [{{"character_name": "NARR", "speech": "ok", "sprite": "-1", "is_system_message": True}}]}})
                return iter([{{"choices": [{{"delta": {{"content": payload}}}}]}}]) if stream else {{"choices": [{{"message": {{"content": payload}}}}]}}

            def supports_native_image_input(self) -> bool:
                return False

        llm_manager_mod.LLMAdapterFactory.create_adapter = staticmethod(lambda **_kw: _StubAdapter())
        stores = build_app_stores(root)
        stream = ChatStreamService(host="127.0.0.1", bridge_port=0, auth_token="tok-iso")
        stream.start()
        try:
            cfg = ConfigManager()
            cfg.config.api_config = cfg.config.api_config.model_copy(
                update={{"llm_provider": "openai", "tts_provider": "none", "t2i_provider": ""}}
            )
            cfg.save_api_config()
            session = stream.create_session()
            handle, _ = spawn_in_process_chat(
                ["in-process-mobile-chat"],
                cwd=root,
                env={{
                    CHAT_LAUNCH_CONFIG_ENV: json.dumps(
                        {{
                            "template": "_temp",
                            "t2i": "",
                            "tts": "none",
                            "media_selection_mode": "semantic",
                            "stream_endpoint": session["producerEndpoint"],
                        }}
                    )
                }},
            )
            assert stream.wait_for_producer(session["sessionId"], timeout=15.0)
            deadline = time.monotonic() + 15.0
            while time.monotonic() < deadline:
                snap = stream.get_snapshot(session["sessionId"]) or {{}}
                if (snap.get("initTask") or {{}}).get("status") == "succeeded":
                    break
                time.sleep(0.05)
            else:
                raise AssertionError(f"Init did not succeed: {{stream.get_snapshot(session['sessionId'])}}")
            stop_in_process_chat(handle, wait_timeout=5.0)
            assert handle.poll() == 0
        finally:
            stream.stop()
            stores.close()
        print("ISOLATED_NO_NUMPY_CHAT_OK")
        """
    )
    result = subprocess.run(
        [sys.executable, "-X", "utf8", "-E", "-c", script],
        capture_output=True,
        encoding="utf-8",
        errors="replace",
        timeout=30,
        check=False,
    )
    assert result.returncode == 0, (
        f"Isolated no-numpy chat subprocess failed:\nSTDOUT:\n{result.stdout}\nSTDERR:\n{result.stderr}"
    )
    assert "ISOLATED_NO_NUMPY_CHAT_OK" in result.stdout


def test_mobile_launch_preparation_requires_embedded_launcher(
    monkeypatch, tmp_path,
) -> None:
    from application.chat.host.launch_preparation import ChatLaunchPreparation
    from application.chat.host.ports import LaunchPlan, LaunchRejected

    monkeypatch.setenv("SHINSEKAI_RUNTIME_TARGET", "mobile")
    template_dir = tmp_path / "data" / "character_templates"
    template_dir.mkdir(parents=True, exist_ok=True)
    def _make_sys_cfg():
        return SimpleNamespace(
            ui_language="zh_CN",
            live_room_id="",
            model_copy=lambda deep=False: _make_sys_cfg(),
        )

    sys_cfg = _make_sys_cfg()
    config = SimpleNamespace(
        config=SimpleNamespace(
            api_config=SimpleNamespace(tts_provider="none"),
            system_config=sys_cfg,
            characters=[],
        ),
        get_llm_api_config=lambda: ("openai", "gpt-4o-mini", "https://api.example/v1", "sk-test"),
        get_tts_api_config=lambda: ("none", "", "", ""),
        get_t2i_api_config=lambda: ("", "", "", ""),
        get_character_by_name=lambda _name: None,
        save_system_config=lambda: None,
    )
    state = SimpleNamespace(
        config_manager=config,
        chat_session={"playerCharacter": ""},
        app_root_dir=str(tmp_path),
        template_dir_path=str(template_dir),
        history_dir=str(tmp_path / "data" / "chat_history"),
        auth_token="tok-launch",
        chat_stream=None,
    )
    common_kwargs = {
        "character_names": ["星奈"],
        "history_file": str(tmp_path / "data" / "chat_history" / "sess"),
        "init_sprite_path": "",
        "room_id": "",
        "selected_bg": "",
        "system_template": "hi",
        "use_cg": False,
        "user_scenario": "",
    }
    unready = ChatLaunchPreparation(
        project_root=lambda: tmp_path,
        app_root=lambda _s: tmp_path,
        exe_candidates=lambda _s: [],
        main_py=lambda: tmp_path / "main.py",
        mobile_launcher_ready=lambda: False,
    )
    rejected = unready.prepare(state, **common_kwargs)
    assert isinstance(rejected, LaunchRejected)

    ready = ChatLaunchPreparation(
        project_root=lambda: tmp_path,
        app_root=lambda _s: tmp_path,
        exe_candidates=lambda _s: [],
        main_py=lambda: tmp_path / "main.py",
        mobile_launcher_ready=lambda: True,
    )
    plan = ready.prepare(state, **common_kwargs)
    assert isinstance(plan, LaunchPlan)
    assert plan.command == ["in-process-mobile-chat"]

    from application.chat import composition

    composition.reset_chat_launcher()
    assert composition.has_custom_chat_launcher() is False
    assert isinstance(
        composition._launch_preparation.prepare(state, **common_kwargs),
        LaunchRejected,
    )
    composition.configure_chat_launcher(spawn=lambda cmd, **_kw: (cmd, tmp_path))
    try:
        assert composition.has_custom_chat_launcher() is True
        wired = composition._launch_preparation.prepare(state, **common_kwargs)
        assert isinstance(wired, LaunchPlan)
        assert wired.command == ["in-process-mobile-chat"]
    finally:
        composition.reset_chat_launcher()


def test_create_chat_session_downgrades_semantic_mode_before_startup(
    monkeypatch,
) -> None:
    import application.chat.runtime.session as session_mod

    monkeypatch.setenv("SHINSEKAI_RUNTIME_TARGET", "mobile")
    seen_modes: list[str] = []

    def fake_startup(args, **_kwargs):
        seen_modes.append(str(getattr(args, "media_selection_mode", "")))
        return SimpleNamespace(
            plugin_manager=None,
            character_names=("星奈",),
            llm_manager=SimpleNamespace(),
            tts_manager=None,
            t2i_manager=None,
        )

    monkeypatch.setattr(session_mod, "create_chat_startup_context", fake_startup)
    monkeypatch.setattr(session_mod, "StreamingChatSession", lambda *a, **kw: ("streaming", a[0].args.media_selection_mode))

    options = SimpleNamespace(
        args=SimpleNamespace(
            media_selection_mode="semantic",
            stream_endpoint="ws://127.0.0.1:9999/ws",
            headless=False,
        ),
        config=SimpleNamespace(),
        translate=lambda k, **_kw: k,
    )
    monkeypatch.setattr(session_mod, "_active_initialization", None)
    transport = SimpleNamespace(
        streaming=True,
        emit_initialization=lambda _ev: None,
        emit=lambda _ev: None,
    )
    capabilities = SimpleNamespace(on_plugins_loaded=lambda _ctx: None)
    try:
        result = session_mod.create_chat_session(options, transport, capabilities=capabilities)
    finally:
        monkeypatch.setattr(session_mod, "_active_initialization", None)
    assert seen_modes == ["indexed"]
    assert options.args.media_selection_mode == "indexed"
    assert result == ("streaming", "indexed")
