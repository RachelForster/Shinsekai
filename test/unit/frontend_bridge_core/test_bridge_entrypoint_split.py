"""Structural guards and StorageLayout.agent_dir checks for the slim bridge entrypoint."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

from application.runtime.services import ApplicationServices
from core.storage.layout import StorageLayout

REPO_ROOT = Path(__file__).resolve().parents[3]


def test_frontend_bridge_entrypoint_and_extracted_modules_stay_compact() -> None:
    entrypoint_lines = len((REPO_ROOT / "frontend_bridge.py").read_text(encoding="utf-8").splitlines())
    assert entrypoint_lines <= 150, f"frontend_bridge.py grew to {entrypoint_lines} lines"

    extracted = (
        "application/runtime/bridge_lifecycle.py",
        "application/runtime/requirements_check.py",
        "application/runtime/bridge_bootstrap.py",
        "frontend_bridge_core/runtime_context.py",
        "frontend_bridge_core/watchdog.py",
        "frontend_bridge_core/lifecycle.py",
        "frontend_bridge_core/runtime_check.py",
        "frontend_bridge_core/server.py",
    )
    for relative in extracted:
        line_count = len((REPO_ROOT / relative).read_text(encoding="utf-8").splitlines())
        assert line_count <= 250, f"{relative} grew to {line_count} lines"


def test_agent_dir_uses_storage_layout_and_has_no_hardcode_in_bridge(tmp_path, monkeypatch) -> None:
    layout = StorageLayout(tmp_path)
    assert layout.agent_dir == tmp_path / "data" / "agent"

    captured: list[tuple[object, object]] = []
    folders: list[object] = []

    class FakeAgentRuntime:
        def __init__(self, cfg, root, *, tools=(), app_folders=None) -> None:
            captured.append((root, tools))
            folders.append(app_folders)

        def start(self) -> None:
            pass

    monkeypatch.setattr("application.agent.runtime.AgentRuntime", FakeAgentRuntime)
    stores = SimpleNamespace(layout=layout, hub=SimpleNamespace())
    services = ApplicationServices(stores=stores)
    services.start_agent(SimpleNamespace(), tools=())

    assert captured == [(layout.agent_dir, ())]
    # Character references resolve where the bridge works; the library is the layout's.
    assert folders[0].root == str(layout.project_root)
    assert folders[0].library == tuple(
        str(layout.media_dir(category)) for category in ("sprite", "speech", "models")
    )

    for relative in ("frontend_bridge.py", "frontend_bridge_core/server.py"):
        source = (REPO_ROOT / relative).read_text(encoding="utf-8")
        assert '"data" / "agent"' not in source
        assert "data/agent" not in source


def test_start_plugin_loader_binds_load_bridge_plugins_signature(monkeypatch) -> None:
    import inspect
    import threading
    from application.runtime import bridge_bootstrap, bridge_lifecycle, state as runtime_state
    from frontend_bridge_core import lifecycle

    done = threading.Event()
    statuses: list[tuple[str, str]] = []
    recorded_kwargs: dict[str, object] = {}
    orig_signature = inspect.signature(bridge_bootstrap.load_bridge_plugins)

    def fake_load_bridge_plugins(config_manager, **kwargs):
        orig_signature.bind(config_manager, **kwargs)
        recorded_kwargs.update(kwargs)

    def track_status(_state, status: str, error: str = "") -> None:
        statuses.append((status, error))
        if status in {"ready", "error"}:
            done.set()

    monkeypatch.setattr(bridge_lifecycle.time, "sleep", lambda _seconds: None)
    monkeypatch.setattr(runtime_state, "set_plugin_load_status", track_status)
    monkeypatch.setattr(bridge_bootstrap, "load_bridge_plugins", fake_load_bridge_plugins)

    lifecycle.start_plugin_loader(
        SimpleNamespace(config_manager=object()),
        SimpleNamespace(exception=lambda *_a, **_kw: None, info=lambda *_a, **_kw: None),
    )
    assert done.wait(timeout=2.0)
    assert statuses[-1] == ("ready", "")
    assert set(recorded_kwargs) == {
        "get_hf_token",
        "get_configured_models",
        "on_user_input",
        "on_perception",
        "on_ui_event",
    }


def test_bridge_transport_lifecycle_delegates_application_orchestration() -> None:
    import ast

    forbidden_prefixes = (
        "application.characters",
        "application.chat",
        "application.knowledge",
        "application.memory",
        "application.perception",
        "application.runtime.bridge_bootstrap",
        "application.runtime.state",
        "application.runtime.tasks",
        "application.story",
        "sdk.host.process_guard",
    )
    for relative in ("frontend_bridge_core/lifecycle.py", "frontend_bridge_core/server.py"):
        source = (REPO_ROOT / relative).read_text(encoding="utf-8")
        tree = ast.parse(source, filename=relative)
        imported: list[str] = []
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                imported.extend(alias.name for alias in node.names)
            elif isinstance(node, ast.ImportFrom) and node.module:
                imported.append(node.module)
        assert "application.runtime.bridge_lifecycle" in imported, relative
        for target in imported:
            assert not any(
                target == prefix or target.startswith(f"{prefix}.") for prefix in forbidden_prefixes
            ), f"{relative} should delegate {target} via application.runtime.bridge_lifecycle"
