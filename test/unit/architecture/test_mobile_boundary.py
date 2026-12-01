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
        "application/chat/capabilities/memory.py",
        "application/chat/capabilities/outfit.py",
        "core/chat_history/storage.py",
        "core/chat_history/sqlite_session_store.py",
        "core/chat_history/in_memory.py",
        "core/chat_history/models.py",
        "core/chat_history/ports.py",
    }
)

# Project modules that require desktop-native facilities.
DESKTOP_ONLY_MODULES = frozenset(
    {
        "ai.vision.service",
        "application.runtime.workers.presentation_worker",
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
    "application.runtime.workers.presentation_worker": (
        "application/runtime/workers/presentation_worker.py"
    ),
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


def test_desktop_only_modules_declare_the_marker() -> None:
    missing = [
        module
        for module, relative in sorted(DESKTOP_ONLY_MARKED_MODULES.items())
        if "__desktop_only__ = True"
        not in (REPO_ROOT / relative).read_text(encoding="utf-8")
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


def _module_level_module_paths(source: Path) -> set[str]:
    """Return module paths (not imported symbols) from module-level statements."""
    tree = ast.parse(source.read_text(encoding="utf-8"), filename=str(source))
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
        text = source.read_text(encoding="utf-8")
        if "__desktop_only__ = True" in text:
            desktop.add(source.relative_to(REPO_ROOT).as_posix())
        for imported in _module_level_module_paths(source):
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
