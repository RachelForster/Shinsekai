#!/usr/bin/env python3
"""Determine module-scoped presubmit checks from modified repository paths."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path, PurePosixPath


REMOTE_ERROR_I18N_CONTRACT_TEST = "test/unit/architecture/test_remote_error_i18n_contract.py"
RUNTIME_MANIFEST_CONTRACT_TEST = "test/unit/core/runtime_env/test_runtime_manifest_contract.py"
FRONTEND_RUNTIME_CHECK_TEST = "test/unit/frontend_bridge_core/test_frontend_runtime_check.py"
RELEASE_VERSION_CONTRACT_TEST = "test/unit/scripts/test_release_version_contract.py"
WINDOWS_INSTALLER_CONTRACT_TEST = "test/unit/scripts/test_windows_installer_contract.py"
ANDROID_RELEASE_WORKFLOW_TEST = "test/unit/scripts/test_android_release_workflow.py"
PORTABLE_CI_TEST = "test/unit/tools/test_portable_ci_and_upload.py"
PORTABLE_REVIEW_FIXES_TEST = "test/unit/tools/test_portable_review_fixes.py"

IGNORED_PREFIXES = ("docs/", "notebooks/", ".github/ISSUE_TEMPLATE/")
IGNORED_EXACT_PATHS = frozenset({"AGENTS.md", "CHANGELOG.md", "CONTRIBUTING.md", "LICENSE", "README.md", "design.md", ".gitignore", ".env.local.example"})
PYTHON_FULL_EXACT_PATHS = frozenset({"pytest.ini", ".coveragerc", "environment.yml", "test/conftest.py", "test/mocks.py", "test/__init__.py"})
PYTHON_LAYERED_SOURCE_DIRS = frozenset({"ai", "application", "config", "core", "frontend_bridge_core", "i18n", "live", "plugin_system", "sdk", "tools"})
PYTHON_SIMPLE_DIR_TESTS: dict[str, tuple[str, ...]] = {
    "config": ("test/unit/config", "test/unit/managers/test_config_manager.py"),
    "frontend_bridge_core": ("test/unit/frontend_bridge_core",),
    "i18n": ("test/unit/i18n",),
    "live": ("test/unit/live",),
    "plugin_system": ("test/unit/plugin_system", "test/unit/application/plugins", "test/unit/application/test_plugin_catalog.py"),
    "sdk": ("test/unit/sdk",), "tools": ("test/unit/tools",), "scripts": ("test/unit/scripts",),
    ".husky": ("test/unit/scripts/test_presubmit.py",),
}
PYTHON_ROOT_FILE_TESTS: dict[str, tuple[str, ...]] = {
    "main.py": ("test/unit/application/runtime",),
    "frontend_bridge.py": ("test/unit/frontend_bridge_core",), "mobile_bridge.py": ("test/unit/frontend_bridge_core",),
    "webui_react.py": ("test/unit/ui_helpers",), "VERSION": (RELEASE_VERSION_CONTRACT_TEST,),
}
PYTHON_SUBMODULE_LAYERS = frozenset({"ai", "application", "core"})
PYTHON_SUBMODULE_EXTRA_TESTS: dict[tuple[str, str], tuple[str, ...]] = {
    ("ai", "agent"): ("test/unit/application/agent", "test/unit/core/agent"),
    ("ai", "asr"): ("test/unit/adapters/test_*asr*.py", "test/unit/adapters/test_pcm_decode_worker.py", "test/unit/adapters/test_sherpa_onnx_adapter.py"),
    ("ai", "llm"): ("test/unit/llm", "test/unit/adapters/test_llm_*.py", "test/unit/managers/test_llm_manager*.py", "test/unit/managers/test_tool_*.py"),
    ("ai", "perception"): ("test/unit/test_perception.py", "test/unit/application/perception"),
    ("ai", "t2i"): ("test/unit/managers/test_t2i_*.py", "test/unit/managers/test_comfyui_connection.py"),
    ("ai", "tools"): ("test/unit/ai/test_*.py", "test/unit/llm", "test/unit/managers/test_tool_*.py"),
    ("ai", "tts"): ("test/unit/adapters/test_*tts*.py", "test/unit/adapters/test_fish_audio_*.py", "test/unit/adapters/test_gpt_sovits_adapter.py", "test/unit/managers/test_tts_manager.py"),
    ("application", "ai_gateway"): ("test/unit/application/test_ai_gateway*.py", "test/unit/frontend_bridge_core/test_ai_*routes.py"),
    ("application", "chat"): (
        "test/unit/application/test_chat_*.py", "test/unit/application/test_session_*.py",
        "test/unit/application/test_dialog_media_*.py", "test/unit/application/test_presentation_handlers.py",
        "test/unit/application/test_audio_playback_controller.py", "test/unit/application/test_initial_sprite.py",
        "test/unit/application/test_ui_updates.py", "test/unit/application/test_event_sink.py", "test/integration",
    ),
    ("application", "diagnostics"): ("test/unit/frontend_bridge_core/test_frontend_bridge_logs.py",),
    ("application", "documents"): ("test/unit/application/test_reclaim_documents.py", "test/unit/core/document"),
    ("application", "knowledge"): ("test/unit/application/test_manage_knowledge.py",),
    ("application", "localization"): ("test/unit/i18n",),
    ("application", "media"): ("test/unit/application/test_auto_annotation.py", "test/unit/application/test_video_annotation_frames.py"),
    ("application", "memory"): ("test/unit/application/test_memory_export.py", "test/unit/ai/memory"),
    ("application", "model_providers"): ("test/unit/application/test_model_providers.py",),
    ("application", "novel_theater"): ("test/unit/application/test_novel_theater_*.py",),
    ("application", "perception"): ("test/unit/test_perception.py",),
    ("application", "plugins"): ("test/unit/application/test_plugin_catalog.py",),
    ("application", "reminders"): ("test/unit/application/test_reminder*.py",),
    ("application", "remote"): ("test/unit/application/test_remote_*.py", "test/unit/application/test_mobile_access.py"),
    ("application", "runtime"): ("test/unit/application/test_runtime_*.py", "test/unit/application/test_stop_managed_services.py", "test/unit/application/test_tts_project_root.py"),
    ("application", "session_behavior"): ("test/unit/application/test_session_behavior_*.py", "test/unit/application/test_workers_behavior.py", "test/integration"),
    ("core", "bootstrap"): ("test/unit/core/test_project_root_paths.py", "test/unit/core/runtime_env", "test/unit/application/runtime"),
    ("core", "chat_history"): ("test/unit/core/test_chat_history.py",),
    ("core", "effects"): ("test/unit/application/effects", "test/unit/frontend_bridge_core/test_effects_adapter.py"),
    ("core", "packaging"): ("test/unit/tools/test_package_roundtrip_contracts.py", "test/unit/tools/test_character_import.py", "test/unit/tools/test_background_import.py"),
    ("core", "perception"): ("test/unit/test_perception.py", "test/unit/application/perception"),
    ("core", "runtime_env"): ("test/unit/core/test_runtime_*.py",),
    ("core", "security"): ("test/unit/frontend_bridge_core/test_security.py", "test/unit/frontend_bridge_core/test_history_path_policy.py"),
    ("core", "vector_store"): ("test/unit/ai/memory", "test/unit/core/knowledge"),
}

FRONTEND_PRETTIER_FULL_FILES = frozenset({".prettierrc.json", ".prettierignore", "package.json", "pnpm-lock.yaml"})
FRONTEND_PRETTIER_EXTENSIONS = frozenset({".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".css", ".scss", ".less", ".html", ".json", ".md", ".yaml", ".yml"})
FRONTEND_PRETTIER_EXCLUDED_PREFIXES = ("coverage/", "dist/", "dist-toy/", "node_modules/", "vendor/", "src-tauri/gen/", "src-tauri/resources/", "src-tauri/target/", "public/live2d/")
MAX_SCOPED_PRETTIER_FILES = 100
FRONTEND_BUILD_CONFIG_FILES = frozenset({"package.json", "pnpm-lock.yaml", "vite.config.ts", "tsconfig.json", "tsconfig.app.json", "tsconfig.node.json"})
FRONTEND_TYPECHECK_CONFIG_FILES = FRONTEND_BUILD_CONFIG_FILES | frozenset({"vite.toy.config.ts"})
FRONTEND_TEST_FULL_FILES = FRONTEND_BUILD_CONFIG_FILES | frozenset({"src/test/setup.ts", "src/main.tsx", "src/vite-env.d.ts"})
FRONTEND_TEST_FILE_SUFFIXES = (".test.ts", ".test.tsx", ".spec.ts", ".spec.tsx")
FRONTEND_SOURCE_LAYERS = frozenset({"app", "entities", "features", "modules", "shared"})

FRONTEND_ENTITY_FEATURE_TESTS: dict[str, tuple[str, ...]] = {
    "agent": ("src/test/features/agent",), "background": ("src/test/features/background-manager",),
    "character": ("src/test/features/character-editor",), "character-relation": ("src/test/features/character-relation",),
    "chat": ("src/test/features/chat-stage", "src/test/features/chat-workspace"),
    "config": ("src/test/features/api-settings", "src/test/features/system-settings"),
    "effect": ("src/test/features/effect-manager",), "files": ("src/test/shared/platform",),
    "im": ("src/test/features/instant-message",),
    "knowledge": ("src/test/features/knowledge-manager",), "logs": ("src/test/features/logs",),
    "model-assets": ("src/test/shared/platform",), "music-cover": ("src/test/features/music-cover",),
    "novel": ("src/test/features/novel-theater",), "perception": ("src/test/features/chat-stage",),
    "plugin": ("src/test/features/plugin-manager",), "reminder": ("src/test/features/reminders",),
    "story": ("src/test/features/story-generator",), "template": ("src/test/features/template-editor",),
    "tools": ("src/test/features/tools",),
}
FRONTEND_TO_PYTHON_CONTRACTS: dict[str, tuple[str, ...]] = {
    "src/shared/platform/p2pConnectionTypes.ts": (REMOTE_ERROR_I18N_CONTRACT_TEST,),
    "src-tauri/src/p2p/protocol.rs": (REMOTE_ERROR_I18N_CONTRACT_TEST,),
    "src/shared/platform/slices/generatedImTypes.ts": ("test/unit/architecture/test_im_contract.py",),
    "src/shared/platform/slices/imTypes.ts": ("test/unit/architecture/test_im_contract.py",),
    "src/shared/config/generatedProviderSpecs.json": ("test/unit/config/test_provider_specs.py",),
    "src/shared/config/generatedConfigTypes.ts": ("test/unit/config/test_config_models_sync.py",),
    "src/shared/config/generatedConfigDefaults.json": ("test/unit/config/test_config_models_sync.py",),
    "src/shared/platform/standalone/ai/generatedTemplateLocales.json": ("test/unit/ai/llm/template/test_catalog_integrity.py",),
    "src-tauri/runtime_manifest.json": (RUNTIME_MANIFEST_CONTRACT_TEST, FRONTEND_RUNTIME_CHECK_TEST, RELEASE_VERSION_CONTRACT_TEST),
    "src-tauri/src/runtime/manifest.rs": (RUNTIME_MANIFEST_CONTRACT_TEST,),
    "src-tauri/src/runtime/manifest_network.rs": (RUNTIME_MANIFEST_CONTRACT_TEST,),
    "src-tauri/runtime_sources.json": (PORTABLE_CI_TEST,),
    "src-tauri/tauri.conf.json": (RELEASE_VERSION_CONTRACT_TEST, WINDOWS_INSTALLER_CONTRACT_TEST),
    "src-tauri/Cargo.toml": (RELEASE_VERSION_CONTRACT_TEST,),
    "src-tauri/Cargo.lock": (RELEASE_VERSION_CONTRACT_TEST,),
    "src-tauri/windows/installer.nsi": (WINDOWS_INSTALLER_CONTRACT_TEST,),
    "scripts/test-msi-nsis-migration.ps1": (WINDOWS_INSTALLER_CONTRACT_TEST,),
    "pnpm-lock.yaml": (WINDOWS_INSTALLER_CONTRACT_TEST,),
    "package.json": (RELEASE_VERSION_CONTRACT_TEST,),
    "src-tauri/tauri.android.conf.json": (ANDROID_RELEASE_WORKFLOW_TEST,),
}
WORKFLOW_TESTS: dict[str, tuple[str, ...]] = {
    "android-release.yml": (ANDROID_RELEASE_WORKFLOW_TEST,),
    "portable-artifacts.yml": (PORTABLE_CI_TEST, PORTABLE_REVIEW_FIXES_TEST),
    "tauri-desktop.yml": (WINDOWS_INSTALLER_CONTRACT_TEST, RELEASE_VERSION_CONTRACT_TEST),
}


@dataclass(frozen=True)
class PresubmitPlan:
    """Checks selected for a pre-push invocation."""

    python_full: bool = False
    python_targets: tuple[str, ...] = ()
    frontend_format_full: bool = False
    frontend_format_files: tuple[str, ...] = ()
    frontend_typecheck: bool = False
    frontend_test_full: bool = False
    frontend_test_targets: tuple[str, ...] = ()

    @property
    def has_python_checks(self) -> bool:
        return self.python_full or bool(self.python_targets)

    @property
    def has_frontend_checks(self) -> bool:
        return (
            self.frontend_format_full
            or bool(self.frontend_format_files)
            or self.frontend_typecheck
            or self.frontend_test_full
            or bool(self.frontend_test_targets)
        )


def full_presubmit_plan(*, has_frontend: bool) -> PresubmitPlan:
    """Return a plan running the full Python and optional Frontend suites."""
    return PresubmitPlan(
        python_full=True,
        frontend_format_full=has_frontend,
        frontend_typecheck=has_frontend,
        frontend_test_full=has_frontend,
    )


class _PlanBuilder:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.frontend_root = root / "frontend"
        self.has_frontend = (self.frontend_root / "package.json").exists()
        self.python_full = False
        self.python_targets: set[str] = set()
        self.frontend_format_full = False
        self.frontend_format_files: set[str] = set()
        self.frontend_typecheck = False
        self.frontend_test_full = False
        self.frontend_test_targets: set[str] = set()

    def add_path(self, raw_path: str) -> None:
        path = _normalize_repo_path(raw_path)
        if not path or _is_ignored_path(path):
            return
        if path.startswith("frontend/"):
            self._plan_frontend_path(path[len("frontend/") :])
            return
        self._plan_python_or_shared_path(path)

    def build(self) -> PresubmitPlan:
        python_targets = () if self.python_full else _prune_nested_targets(self.python_targets)
        use_full_prettier = self.frontend_format_full or len(self.frontend_format_files) > MAX_SCOPED_PRETTIER_FILES
        format_files = () if use_full_prettier else tuple(sorted(self.frontend_format_files))
        test_targets = () if self.frontend_test_full else _prune_nested_targets(self.frontend_test_targets)
        return PresubmitPlan(
            python_full=self.python_full,
            python_targets=python_targets,
            frontend_format_full=use_full_prettier,
            frontend_format_files=format_files,
            frontend_typecheck=self.frontend_typecheck,
            frontend_test_full=self.frontend_test_full,
            frontend_test_targets=test_targets,
        )

    def _add_python_target(self, rel_path: str) -> bool:
        if not _has_test_files(self.root / rel_path, ("test_*.py", "*_test.py")):
            return False
        self.python_targets.add(rel_path)
        return True

    def _add_python_pattern(self, pattern: str) -> bool:
        if "*" not in pattern and "?" not in pattern and "[" not in pattern:
            return self._add_python_target(pattern)
        matched = False
        for candidate in sorted(self.root.glob(pattern)):
            if _has_test_files(candidate, ("test_*.py", "*_test.py")):
                self.python_targets.add(candidate.relative_to(self.root).as_posix())
                matched = True
        return matched

    def _add_frontend_test(self, rel_path: str) -> bool:
        if not self.has_frontend:
            return False
        patterns = tuple(f"*{suffix}" for suffix in FRONTEND_TEST_FILE_SUFFIXES)
        if not _has_test_files(self.frontend_root / rel_path, patterns):
            return False
        self.frontend_test_targets.add(rel_path)
        return True

    def _plan_python_or_shared_path(self, path: str) -> None:
        if _is_python_full_trigger(path):
            self.python_full = True
            return
        if path.startswith("test/"):
            if not _resolve_direct_test(
                path,
                root=self.root,
                is_test_file=_is_python_test_file,
                min_parts=2,
                expected_prefix=("test",),
                add_target=self._add_python_target,
                targets=self.python_targets,
            ):
                self.python_full = True
            return

        top = path.split("/", 1)[0]
        if top in PYTHON_LAYERED_SOURCE_DIRS or path in {"main.py", "frontend_bridge.py", "mobile_bridge.py"}:
            self._add_python_target("test/unit/architecture")

        if top in PYTHON_SIMPLE_DIR_TESTS:
            for target in PYTHON_SIMPLE_DIR_TESTS[top]:
                self._add_python_pattern(target)
            if path.startswith("scripts/portable") or path == "scripts/build_portable_bundle.py":
                self._add_python_pattern("test/unit/tools/test_portable_*.py")
            return
        if top in PYTHON_SUBMODULE_LAYERS:
            self._plan_python_submodule(top, path)
            return
        if self._plan_root_or_workflow_path(path):
            return
        if path.endswith(".py"):
            self.python_full = True

    def _plan_python_submodule(self, layer: str, path: str) -> None:
        if path.startswith("ai/llm/template/"):
            if not self._add_python_target("test/unit/ai/llm/template"):
                self._add_python_target("test/unit/ai/llm")
            return
        if path.startswith("ai/llm/formats/"):
            matched = self._add_python_target("test/unit/ai/llm/formats")
            matched |= self._add_python_target("test/unit/ai/llm/template/test_dialog_format_hooks.py")
            matched |= self._add_python_target("test/unit/ai/llm/template/test_renpy_dsl_hooks.py")
            if not matched:
                self._add_python_target("test/unit/ai/llm")
            return

        parts = path.split("/")
        if len(parts) == 2:
            stem = PurePosixPath(parts[1]).stem
            matched = self._add_python_pattern(f"test/unit/{layer}/test_{stem}.py")
            matched |= self._add_python_pattern(f"test/unit/{layer}/test_{stem}_*.py")
            if not matched:
                self._add_python_target(f"test/unit/{layer}")
            return

        submod = parts[1]
        matched = False
        for pattern in PYTHON_SUBMODULE_EXTRA_TESTS.get((layer, submod), ()):
            matched |= self._add_python_pattern(pattern)
        matched |= self._add_python_target(f"test/unit/{layer}/{submod}")
        matched |= self._add_python_pattern(f"test/unit/{layer}/test_{submod}.py")
        matched |= self._add_python_pattern(f"test/unit/{layer}/test_{submod}_*.py")
        if not matched:
            self._add_python_target(f"test/unit/{layer}")

    def _plan_root_or_workflow_path(self, path: str) -> bool:
        if path in PYTHON_ROOT_FILE_TESTS:
            for target in PYTHON_ROOT_FILE_TESTS[path]:
                self._add_python_target(target)
            return True
        if path.startswith(".github/workflows/"):
            name = PurePosixPath(path).name
            if name in WORKFLOW_TESTS:
                for target in WORKFLOW_TESTS[name]:
                    self._add_python_target(target)
            elif name.startswith("release"):
                self._add_python_target(RELEASE_VERSION_CONTRACT_TEST)
                self._add_python_target("test/unit/scripts/test_release_cherry_pick_command.py")
                self._add_python_target(WINDOWS_INSTALLER_CONTRACT_TEST)
            elif name.endswith((".yml", ".yaml")):
                self._add_python_target("test/unit/scripts")
            return True
        if path.startswith("assets/chat_ui_themes/"):
            self._add_python_target("test/unit/frontend_bridge_core/test_chat_themes.py")
            self._add_python_target("test/unit/sdk/test_sdk_chat_ui_theme_extra.py")
            self._add_frontend_test("src/test/features/chat-stage/chatTheme.test.tsx")
            return True
        return False

    def _plan_frontend_path(self, rel: str) -> None:
        self._plan_frontend_cross_stack_python(rel)
        if not self.has_frontend:
            return

        suffix = PurePosixPath(rel).suffix.lower()
        if rel in FRONTEND_PRETTIER_FULL_FILES:
            self.frontend_format_full = True
        elif (
            not rel.startswith(FRONTEND_PRETTIER_EXCLUDED_PREFIXES)
            and suffix in FRONTEND_PRETTIER_EXTENSIONS
            and (self.frontend_root / rel).is_file()
        ):
            self.frontend_format_files.add(rel)

        if rel in FRONTEND_TYPECHECK_CONFIG_FILES or (rel.startswith("src/") and suffix in {".ts", ".tsx", ".json"}):
            self.frontend_typecheck = True

        if rel in FRONTEND_TEST_FULL_FILES or rel.startswith("src/test/fixtures/"):
            self.frontend_test_full = True
        elif rel.startswith("src/test/"):
            if not _resolve_direct_test(
                rel,
                root=self.frontend_root,
                is_test_file=lambda p: p.endswith(FRONTEND_TEST_FILE_SUFFIXES),
                min_parts=3,
                expected_prefix=("src", "test"),
                add_target=self._add_frontend_test,
                targets=self.frontend_test_targets,
            ):
                self.frontend_test_full = True
        elif rel.startswith("src/"):
            self._plan_frontend_source(rel, suffix)

    def _plan_frontend_cross_stack_python(self, rel: str) -> None:
        for target in FRONTEND_TO_PYTHON_CONTRACTS.get(rel, ()):
            self._add_python_target(target)
        if rel.startswith("src/shared/i18n/messages/") and rel.endswith("/remote.ts"):
            self._add_python_target(REMOTE_ERROR_I18N_CONTRACT_TEST)
        if rel.startswith("src-tauri/android/"):
            self._add_python_target(ANDROID_RELEASE_WORKFLOW_TEST)
        if rel.startswith("scripts/") and "runtime" in rel:
            self._add_python_target(RUNTIME_MANIFEST_CONTRACT_TEST)
            self._add_python_target(FRONTEND_RUNTIME_CHECK_TEST)

    def _plan_frontend_source(self, rel: str, suffix: str) -> None:
        parts = rel.split("/")
        layer = parts[1] if len(parts) >= 2 else ""
        if layer == "assets":
            return
        if layer not in FRONTEND_SOURCE_LAYERS:
            self.frontend_test_full = True
            return

        if suffix in {".ts", ".tsx"}:
            self._add_frontend_test("src/test/architecture")

        submod = parts[2] if len(parts) >= 4 else None
        if layer in {"features", "modules"}:
            self._add_frontend_test(f"src/test/{layer}/{submod}" if submod else f"src/test/{layer}")
            return
        if layer == "app":
            if rel == "src/app/avatarFormats.ts":
                self._add_frontend_test("src/test/modules/character-visual")
                self._add_frontend_test("src/test/architecture")
                return
            if not (submod and self._add_frontend_test(f"src/test/app/{submod}")):
                self._add_frontend_test("src/test/app")
            return
        if layer == "entities":
            self._add_frontend_test("src/test/entities/repositories")
            if submod:
                self._add_frontend_test(f"src/test/entities/{submod}")
                for feature_dir in FRONTEND_ENTITY_FEATURE_TESTS.get(submod, ()):
                    self._add_frontend_test(feature_dir)
            return
        self._plan_frontend_shared(rel, submod)

    def _plan_frontend_shared(self, rel: str, submod: str | None) -> None:
        if rel.startswith("src/shared/platform/standalone/") and self._add_frontend_test("src/test/shared/platform/standalone"):
            return
        if submod and self._add_frontend_test(f"src/test/shared/{submod}"):
            return
        if rel == "src/shared/form-schema.ts":
            self._add_frontend_test("src/test/entities/config")
            self._add_frontend_test("src/test/shared/ui")
            return
        if rel == "src/shared/playerCharacterOptions.ts":
            self._add_frontend_test("src/test/shared/playerCharacterOptions.test.ts")
            return
        if submod == "hooks":
            stem = PurePosixPath(rel).stem
            shared_test_dir = self.frontend_root / "src/test/shared"
            if shared_test_dir.is_dir():
                matches = [p for p in sorted(shared_test_dir.glob(f"{stem}.test.*")) if p.is_file()]
                if matches:
                    for candidate in matches:
                        self._add_frontend_test(candidate.relative_to(self.frontend_root).as_posix())
                    return
        self._add_frontend_test("src/test/shared")


def build_presubmit_plan(changed_files: Sequence[str], *, root: Path) -> PresubmitPlan:
    """Build a module-scoped presubmit plan from repository-relative paths."""
    builder = _PlanBuilder(root)
    for raw_path in changed_files:
        builder.add_path(raw_path)
    return builder.build()


def _resolve_direct_test(
    rel_path: str,
    *,
    root: Path,
    is_test_file: Callable[[str], bool],
    min_parts: int,
    expected_prefix: tuple[str, ...],
    add_target: Callable[[str], bool],
    targets: set[str],
) -> bool:
    if is_test_file(rel_path) and (root / rel_path).is_file():
        targets.add(rel_path)
        return True

    current = PurePosixPath(rel_path).parent
    while len(current.parts) >= min_parts and current.parts[: len(expected_prefix)] == expected_prefix:
        if add_target(current.as_posix()):
            return True
        current = current.parent
    return False


def _normalize_repo_path(raw_path: str) -> str:
    path = raw_path.strip().replace("\\", "/")
    while path.startswith("./"):
        path = path[2:]
    return path.lstrip("/")


def _is_ignored_path(path: str) -> bool:
    return path in IGNORED_EXACT_PATHS or path.startswith(IGNORED_PREFIXES)


def _is_python_full_trigger(path: str) -> bool:
    if path in PYTHON_FULL_EXACT_PATHS or path.startswith("test/fixtures/"):
        return True
    return "/" not in path and path.startswith("requirements") and path.endswith(".txt")


def _is_python_test_file(path: str) -> bool:
    name = PurePosixPath(path).name
    return name.endswith(".py") and (name.startswith("test_") or name.endswith("_test.py"))


def _has_test_files(candidate: Path, patterns: tuple[str, ...]) -> bool:
    if candidate.is_file():
        return True
    if not candidate.is_dir():
        return False
    return any(any(candidate.rglob(pattern)) for pattern in patterns)


def _prune_nested_targets(targets: set[str]) -> tuple[str, ...]:
    kept: list[str] = []
    for path in sorted(targets):
        if any(path.startswith(f"{parent}/") for parent in kept):
            continue
        kept.append(path)
    return tuple(kept)
