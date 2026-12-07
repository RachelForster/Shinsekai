"""Enforce the desktop-only import boundary for the mobile chat-runtime core.

The embedded mobile runtime must not import desktop-native facilities (pygame,
Qt, subprocess TTS servers, NumPy vector stores) at module level. Modules that
require such facilities declare ``__desktop_only__ = True``; the mobile core may
only reach them through deferred (function-body) imports, which this test cannot
yet close over transitively — it enforces the direct module-level edge.
"""

from __future__ import annotations

import ast
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]

# Source files that constitute the platform-neutral chat-runtime core. These are
# imported in-process on mobile and therefore must not module-level import a
# desktop-only dependency.
MOBILE_CORE_FILES = frozenset(
    {
        "application/runtime/workers/base.py",
        "application/runtime/workers/llm_worker.py",
        "application/runtime/workers/dialog_media_worker.py",
        "application/runtime/workers/headless_sink.py",
        "application/runtime/workers/presentation_worker.py",
        "application/runtime/provider_bindings.py",
        "application/runtime/workflow.py",
        "application/chat/capabilities/memory.py",
        "application/chat/capabilities/outfit.py",
        "application/chat/runtime/launch_args.py",
        "application/chat/runtime/plugin_bridge.py",
        "application/chat/runtime/provider_factories.py",
        "application/chat/runtime/runtime_builder.py",
        "application/chat/runtime/session.py",
        "application/chat/runtime/session_initialization.py",
        "application/chat/runtime/startup.py",
        "application/chat/runtime/stream_wiring.py",
        "application/plugins/session_behaviors.py",
        "frontend_bridge_core/mobile_server.py",
        "frontend_bridge_core/server.py",
        "frontend_bridge_core/transport/chat_session.py",
        "frontend_bridge_core/transport/in_process_chat.py",
        "ai/tts/adapters/local_http.py",
        "ai/tts/registry.py",
        "ai/tts/tts_manager.py",
        "ai/vision/prepared_input.py",
        "core/chat_history/storage.py",
        "core/chat_history/sqlite_session_store.py",
        "core/chat_history/in_memory.py",
        "core/chat_history/models.py",
        "core/chat_history/ports.py",
        "mobile_bridge.py",
    }
)

# Project modules that require desktop-native facilities.
DESKTOP_ONLY_MODULES = frozenset(
    {
        "ai.vision.service",
        "core.vector_store.sqlite_hybrid_store",
        "core.vector_store.in_memory",
        "ai.tts.server_process",
        "ai.asr.adapters.sherpa_onnx",
    }
)

# Third-party packages that are desktop/native-only on Android.
DESKTOP_ONLY_NATIVE_PACKAGES = frozenset(
    {
        "PySide6",
        "PyQt5",
        "av",
        "cv2",
        "fastembed",
        "mem0",
        "numpy",
        "onnxruntime",
        "pandas",
        "pygame",
        "pyaudio",
        "sherpa_onnx",
        "tiktoken",
        "torch",
        "transformers",
        "vosk",
    }
)

# Modules that self-declare the marker, mapped to their source path.
DESKTOP_ONLY_MARKED_MODULES = {
    "ai.vision.service": "ai/vision/service.py",
    "core.vector_store.sqlite_hybrid_store": (
        "core/vector_store/sqlite_hybrid_store.py"
    ),
    "core.vector_store.in_memory": "core/vector_store/in_memory.py",
    "ai.tts.server_process": "ai/tts/server_process.py",
    "ai.asr.adapters.sherpa_onnx": "ai/asr/adapters/sherpa_onnx.py",
}


def _module_level_import_paths(source: Path) -> set[str]:
    """Return imported module paths from module-level statements only.

    Function-body imports are deliberately excluded: deferring a desktop-only
    import into a function is the supported escape hatch, so it must not fail.
    """
    tree = ast.parse(source.read_text(encoding="utf-8"), filename=str(source))
    paths: set[str] = set()
    for node in tree.body:
        if isinstance(node, ast.Import):
            paths.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            paths.add(node.module)
            paths.update(f"{node.module}.{alias.name}" for alias in node.names)
    return paths


def _root_of(module: str) -> str:
    return module.partition(".")[0]


def test_mobile_core_does_not_module_level_import_desktop_only() -> None:
    offenders: list[tuple[str, str]] = []
    for relative in sorted(MOBILE_CORE_FILES):
        for imported in sorted(_module_level_import_paths(REPO_ROOT / relative)):
            if imported in DESKTOP_ONLY_MODULES:
                offenders.append((relative, imported))
            elif _root_of(imported) in DESKTOP_ONLY_NATIVE_PACKAGES:
                offenders.append((relative, imported))

    assert not offenders, (
        "Mobile chat-runtime core must not module-level import desktop-only "
        "modules or native packages; defer them into function bodies instead: "
        f"{offenders}"
    )


def _declares_desktop_only_marker(tree: ast.Module) -> bool:
    """Return True when the module assigns ``__desktop_only__ = True`` at top level."""
    for node in tree.body:
        if isinstance(node, ast.Assign):
            targets = node.targets
        elif isinstance(node, ast.AnnAssign):
            targets = [node.target]
        else:
            continue
        if (
            any(
                isinstance(target, ast.Name) and target.id == "__desktop_only__"
                for target in targets
            )
            and isinstance(node.value, ast.Constant)
            and node.value.value is True
        ):
            return True
    return False


def test_desktop_only_modules_declare_the_marker() -> None:
    missing = [
        module
        for module, relative in sorted(DESKTOP_ONLY_MARKED_MODULES.items())
        if not _declares_desktop_only_marker(
            ast.parse(
                (REPO_ROOT / relative).read_text(encoding="utf-8"),
                filename=relative,
            )
        )
    ]

    assert not missing, (
        "Desktop-only modules must self-declare `__desktop_only__ = True`: "
        f"{missing}"
    )


PROJECT_ROOTS = frozenset(
    {
        "ai",
        "application",
        "config",
        "core",
        "frontend_bridge_core",
        "i18n",
        "live",
        "plugin_system",
        "sdk",
        "tools",
    }
)


def _module_level_module_paths(tree: ast.Module) -> set[str]:
    """Return module paths (not imported symbols) from module-level statements."""
    paths: set[str] = set()
    for node in tree.body:
        if isinstance(node, ast.Import):
            paths.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            paths.add(node.module)
    return paths


def _resolve_module_file(module: str) -> Path | None:
    relative = Path(*module.split("."))
    for candidate in (relative.with_suffix(".py"), relative / "__init__.py"):
        path = REPO_ROOT / candidate
        if path.is_file():
            return path
    return None


def test_mobile_core_import_closure_avoids_desktop_and_native() -> None:
    """Walk the transitive module-level import closure of the mobile core.

    Function-body (deferred) imports are excluded, matching module-load time.
    """
    native: set[str] = set()
    desktop: set[str] = set()
    seen: set[Path] = set()
    stack = [REPO_ROOT / relative for relative in MOBILE_CORE_FILES]

    while stack:
        source = stack.pop()
        if source in seen:
            continue
        seen.add(source)
        tree = ast.parse(source.read_text(encoding="utf-8"), filename=str(source))
        if _declares_desktop_only_marker(tree):
            desktop.add(source.relative_to(REPO_ROOT).as_posix())
        for imported in _module_level_module_paths(tree):
            root = imported.partition(".")[0]
            if root not in PROJECT_ROOTS:
                if root in DESKTOP_ONLY_NATIVE_PACKAGES:
                    native.add(root)
                continue
            resolved = _resolve_module_file(imported)
            if resolved is not None and resolved not in seen:
                stack.append(resolved)

    assert not desktop, (
        "Mobile chat-runtime core import closure must not reach a "
        f"`__desktop_only__` module: {sorted(desktop)}"
    )
    assert not native, (
        "Mobile chat-runtime core import closure must not reach desktop-native "
        f"packages: {sorted(native)}"
    )


def test_mobile_bridge_smoke_runs_under_mobile_target(monkeypatch, tmp_path) -> None:
    import os

    monkeypatch.setenv("SHINSEKAI_RUNTIME_TARGET", "mobile")
    monkeypatch.setenv("SHINSEKAI_PROJECT_ROOT", "")
    monkeypatch.delenv("SHINSEKAI_PROJECT_ROOT")
    monkeypatch.setenv("SHINSEKAI_SOURCE_ROOT", os.environ.get("SHINSEKAI_SOURCE_ROOT", ""))

    import mobile_bridge

    result = mobile_bridge.smoke(project_root=str(tmp_path))
    assert result == "mobile-runtime-ok input=True dialog=True presentation=True"
    assert mobile_bridge.os.environ["SHINSEKAI_PROJECT_ROOT"] == str(tmp_path)


def test_mobile_session_store_defaults_to_noop_memory_repo(monkeypatch) -> None:
    monkeypatch.setenv("SHINSEKAI_RUNTIME_TARGET", "mobile")

    from core.chat_history.sqlite_session_store import SqliteSessionStore
    from sdk.adapters.memory import NoopMemoryRepository

    store = SqliteSessionStore(":memory:")
    try:
        assert store._memory_store is None
        assert isinstance(store._save_repo, NoopMemoryRepository)
    finally:
        store.close()


def test_mobile_dialog_media_chain_skips_plugin_system(monkeypatch) -> None:
    import sys

    monkeypatch.setenv("SHINSEKAI_RUNTIME_TARGET", "mobile")
    monkeypatch.setitem(sys.modules, "plugin_system.host", None)

    from application.chat.presentation.handlers.registry import (
        default_dialog_media_handler_chain,
    )

    dispatcher = default_dialog_media_handler_chain()
    assert len(dispatcher.handlers) > 0


def test_mobile_tts_registry_registers_only_http_adapters(monkeypatch) -> None:
    import pytest

    monkeypatch.setenv("SHINSEKAI_RUNTIME_TARGET", "mobile")

    from ai.tts.registry import create_tts_adapter, create_tts_adapter_registry

    registry = create_tts_adapter_registry(include_builtins=True)
    keys = set(registry.keys())
    assert keys == {
        "openai-tts",
        "siliconflow-tts",
        "qwen-tts",
        "minimax-tts",
        "fish-audio-cloud",
        "elevenlabs-tts",
    }
    assert keys.isdisjoint(
        {
            "cosyvoice",
            "kaggle-gpt-sovits",
            "browser-speech",
            "gpt-sovits-api",
            "gpt-sovits",
            "genie-tts",
            "index-tts",
            "qwen3-tts-gguf",
            "fish-audio-gguf",
            "fish-audio-local",
            "fish-audio-s2-pro",
        }
    )
    for disallowed in ("cosyvoice", "kaggle-gpt-sovits", "browser-speech", "gpt-sovits-api", "gpt-sovits"):
        with pytest.raises(ValueError, match="not supported on mobile"):
            create_tts_adapter(disallowed, registry=registry)


def test_prepare_text_chat_input_matches_chat_vision_service() -> None:
    from ai.vision.prepared_input import prepare_text_chat_input
    from ai.vision.service import ChatVisionService

    pure = prepare_text_chat_input("hello", locale="en")
    service = ChatVisionService().prepare("hello", [], adapter=None, locale="en")
    assert pure == service
