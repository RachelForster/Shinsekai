"""Compatibility gate guarding all public plugin SDK imports and registry surfaces."""

from __future__ import annotations

import ast
import importlib
from pathlib import Path

import pytest

import sdk
import sdk.agent as sdk_agent
from sdk.register import PluginCapabilityRegistry, PluginDiscoveryRegistry, PluginRegister

REPO_ROOT = Path(__file__).resolve().parents[3]


def test_root_sdk_all_and_lazy_exports_resolve_cleanly() -> None:
    assert set(sdk.__all__) == set(sdk._LAZY_EXPORTS)
    assert "AgentActivityUpdated" in sdk.__all__

    for symbol_name in sdk.__all__:
        value = getattr(sdk, symbol_name)
        assert value is not None, f"sdk.{symbol_name} resolved to None"

    assert set(dir(sdk)) >= set(sdk.__all__)


def test_agent_package_all_exports_resolve_cleanly() -> None:
    assert "AgentActivityUpdated" in sdk_agent.__all__
    for symbol_name in sdk_agent.__all__:
        assert getattr(sdk_agent, symbol_name) is not None


@pytest.mark.parametrize(
    ("module_path", "symbol_names"),
    [
        ("sdk.plugin", ("PluginBase",)),
        ("sdk.plugin_host_context", ("PluginHostContext", "PluginSettingsUIContext")),
        ("sdk.register", ("PluginCapabilityRegistry", "PluginDiscoveryRegistry", "PluginRegister")),
        (
            "sdk.types",
            (
                "ChatOutputContract",
                "ChatUIContribution",
                "FieldPatch",
                "FrontendActionContext",
                "FrontendActionContribution",
                "FrontendChatUIContribution",
                "FrontendConfigAction",
                "FrontendConfigContribution",
                "FrontendPageContribution",
                "FrontendSectionContext",
                "FrontendSectionContribution",
                "OutputContractPatch",
                "OutputFieldSpec",
                "PluginDescriptor",
                "RequirementPatch",
                "RequirementSpec",
                "SettingsUIContribution",
                "ToolsTabContribution",
                "WorkflowContribution",
                "load_plugin_locales",
            ),
        ),
        (
            "sdk.adapters",
            (
                "ASRAdapter",
                "AvatarFormatContribution",
                "DEFAULT_DIALOG_FORMAT_ID",
                "DialogFormatContribution",
                "DialogOutputFormat",
                "LLMAdapter",
                "ModelAssetAdapter",
                "ModelCapabilities",
                "ModelFiles",
                "RENPY_DIALOG_FORMAT_ID",
                "T2IAdapter",
                "TTSAdapter",
                "TranscriptionCallback",
                "VisionAdapter",
                "VisionFallbackContribution",
                "XML_DIALOG_FORMAT_ID",
            ),
        ),
        ("sdk.adapters.llm", ("LLMAdapter",)),
        ("sdk.adapters.tts", ("TTSAdapter",)),
        ("sdk.adapters.asr", ("ASRAdapter", "TranscriptionCallback")),
        ("sdk.adapters.t2i", ("T2IAdapter",)),
        ("sdk.adapters.vision", ("VisionAdapter", "VisionFallbackContribution")),
        ("sdk.adapters.avatar", ("AvatarFormatContribution", "ModelAssetAdapter", "ModelCapabilities", "ModelFiles")),
        ("sdk.adapters.dialog_format", ("DialogOutputFormat", "DialogStreamParser")),
        ("sdk.tool_registry", ("ToolNotReady", "apply_registered_tools", "notify_tool_ready", "registered_tool_entries", "tool")),
        ("sdk.tool_protocol", ("ToolManager",)),
        ("sdk.hooks", ("BeforeChatContext", "BeforeCompactContext", "MessageAddedContext", "PluginHookDispatcher", "PluginHookEvent")),
        ("sdk.chat_init", ("ChatInitService", "InitChatCancellationToken", "InitChatCancelled", "InitChatContext")),
        ("sdk.chat_lifecycle", ("ChatProcessContext", "ChatProcessEvent", "ChatSessionContext", "ChatSessionEvent")),
        ("sdk.messages", ("LLMDialogMessage", "PresentationMessage", "TTSOutputMessage", "UserInputMessage")),
        ("sdk.handlers", ("MessageHandler", "UIOutputMessageHandler")),
        ("sdk.graph", ("DagNode", "Edge", "Port")),
        ("sdk.frontend_ui", ("FrontendUIController",)),
        ("sdk.frontend_user_input", ("FrontendUserInputController",)),
        (
            "sdk.ui_extensions",
            (
                "FrontendActionContext",
                "FrontendSectionContext",
                "FrontendSectionContribution",
                "PLUGIN_ACTION_SLOTS",
                "PLUGIN_CHAT_ACTION_SLOTS",
                "PLUGIN_SECTION_PAGE_SLOTS",
                "PLUGIN_UI_ICONS",
                "PLUGIN_WORKSPACE_ACTION_SLOTS",
                "load_plugin_locales",
            ),
        ),
        (
            "sdk.session_behavior",
            (
                "BaseSessionBehavior",
                "BehaviorCommand",
                "BehaviorOption",
                "BehaviorStateEnvelope",
                "BehaviorTransition",
                "CommandResolution",
                "InteractionPolicy",
                "SessionBehavior",
                "SessionBehaviorContribution",
                "SessionRuntimePort",
                "UserInputInterceptResult",
            ),
        ),
        ("sdk.casting", ("CastBinding", "CastingMap")),
        (
            "sdk.model_assets",
            (
                "ModelAssetContribution",
                "ModelAssetsController",
                "download_huggingface_model",
                "download_registered_model_asset",
                "inspect_huggingface_model",
                "inspect_registered_model_asset",
            ),
        ),
        ("sdk.perception", ("PerceptionController",)),
        ("sdk.asset_tags", ("tag_contents",)),
        ("sdk.chat_ui_context", ("ChatUIContext", "get_chat_ui_context", "set_chat_ui_context", "try_get_chat_ui_context")),
        ("sdk.lang", ("SUPPORTED_LANGS", "normalize_lang")),
        ("sdk.logging", ("get_logger", "log_context", "new_log_id", "stopwatch")),
        ("sdk.logging.timing", ("tracker",)),
    ],
)
def test_public_plugin_submodule_import_paths(module_path: str, symbol_names: tuple[str, ...]) -> None:
    module = importlib.import_module(module_path)
    for symbol in symbol_names:
        resolved = getattr(module, symbol)
        assert resolved is not None
        if symbol in sdk.__all__:
            assert getattr(sdk, symbol) is resolved


def test_legacy_message_and_registry_aliases_match() -> None:
    from sdk.messages import PresentationMessage, TTSOutputMessage

    assert TTSOutputMessage is PresentationMessage
    assert PluginRegister is PluginCapabilityRegistry
    assert PluginCapabilityRegistry.register_frontend_action is PluginCapabilityRegistry.register_frontend_chat_ui
    assert PluginDiscoveryRegistry is not None


def test_plugin_capability_registry_surface_methods_exist() -> None:
    expected_methods = (
        "register_llm_adapter",
        "register_tts_adapter",
        "register_asr_adapter",
        "register_t2i_adapter",
        "register_vision_fallback",
        "register_avatar_format",
        "register_dialog_format",
        "register_llm_tool",
        "register_message_handler",
        "register_user_input_trigger",
        "register_user_input_processor",
        "register_frontend_config_page",
        "register_frontend_page",
        "register_frontend_chat_ui",
        "register_frontend_action",
        "register_frontend_section",
        "register_workflow",
        "register_dag_yaml",
        "register_output_contract_patch",
        "register_session_behavior",
        "register_model_asset",
        "register_init_chat_hook",
        "register_before_chat_hook",
        "register_message_added_hook",
        "register_before_compact_hook",
        "register_chat_session_hook",
        "register_chat_process_hook",
        "register_compact_hook",
        "register_settings_ui",
        "register_tools_tab",
        "register_chat_ui_widget",
        "frontend_ui",
        "frontend_user_input",
        "model_assets",
        "perception",
        "apply_llm_tools",
    )
    registry = PluginCapabilityRegistry()
    for method_name in expected_methods:
        assert callable(getattr(registry, method_name))


def test_split_sdk_packages_respect_500_line_limit() -> None:
    for pkg in ("register", "agent", "host"):
        pkg_dir = REPO_ROOT / "sdk" / pkg
        assert pkg_dir.is_dir()
        assert not (REPO_ROOT / "sdk" / f"{pkg}.py").exists()
        py_files = sorted(pkg_dir.glob("*.py"))
        assert py_files
        for path in py_files:
            line_count = len(path.read_text(encoding="utf-8").splitlines())
            assert line_count <= 500, f"{path} exceeded 500 lines ({line_count})"


def test_retired_internal_top_level_sdk_paths_are_removed_and_unused() -> None:
    retired_paths = (
        "sdk/runtime_errors.py",
        "sdk/llm_response.py",
        "sdk/ui",
        "sdk/file_io.py",
        "sdk/path_utils.py",
        "sdk/url_safety.py",
        "sdk/process_guard.py",
        "sdk/process_platform.py",
        "sdk/llm_runtime.py",
        "sdk/voice_lang.py",
    )
    for rel_path in retired_paths:
        assert not (REPO_ROOT / rel_path).exists(), f"Retired SDK path still present: {rel_path}"

    canonical_paths = (
        "sdk/adapters/llm_response.py",
        "sdk/host/__init__.py",
        "sdk/host/file_io.py",
        "sdk/host/path_utils.py",
        "sdk/host/url_safety.py",
        "sdk/host/process_guard.py",
        "sdk/host/process_platform.py",
        "sdk/host/llm_runtime.py",
        "sdk/host/voice_lang.py",
        "sdk/host/validators.py",
    )
    for rel_path in canonical_paths:
        assert (REPO_ROOT / rel_path).is_file(), f"Canonical SDK path missing: {rel_path}"

    retired_members = {
        "file_io",
        "path_utils",
        "url_safety",
        "process_guard",
        "process_platform",
        "llm_runtime",
        "voice_lang",
        "llm_response",
        "runtime_errors",
        "ui",
    }
    scan_roots = ("ai", "application", "config", "core", "frontend_bridge_core", "live", "plugin_system", "sdk", "tools", "test")
    violations: list[str] = []
    for root_name in scan_roots:
        root_dir = REPO_ROOT / root_name
        if not root_dir.is_dir():
            continue
        for py_path in sorted(root_dir.rglob("*.py")):
            tree = ast.parse(py_path.read_text(encoding="utf-8-sig"))
            for node in ast.walk(tree):
                if isinstance(node, ast.Import):
                    for alias in node.names:
                        parts = alias.name.split(".")
                        if parts[0] == "sdk" and len(parts) >= 2 and parts[1] in retired_members:
                            violations.append(f"{py_path.relative_to(REPO_ROOT)}:{node.lineno} import {alias.name}")
                elif isinstance(node, ast.ImportFrom):
                    mod = node.module or ""
                    parts = mod.split(".")
                    if mod == "sdk":
                        for alias in node.names:
                            if alias.name in retired_members:
                                violations.append(f"{py_path.relative_to(REPO_ROOT)}:{node.lineno} from sdk import {alias.name}")
                    elif parts[0] == "sdk" and len(parts) >= 2 and parts[1] in retired_members:
                        violations.append(f"{py_path.relative_to(REPO_ROOT)}:{node.lineno} from {mod} import ...")
    assert violations == [], f"Found imports of retired top-level sdk modules: {violations}"


def test_dialog_format_prompt_context_preserves_positional_field_order() -> None:
    from sdk.adapters.dialog_format import DialogFormatPromptContext

    translate_fn = lambda key, **kwargs: key  # noqa: E731
    ctx = DialogFormatPromptContext(
        "en",
        "vibe",
        True,
        True,
        True,
        True,
        False,
        False,
        False,
        True,
        True,
        True,
        "Japanese",
        "Alice, Bob",
        80,
        5,
        ("effect",),
        translate_fn,
    )
    assert ctx.locale == "en"
    assert ctx.media_field == "vibe"
    assert ctx.use_llm_translation is True
    assert ctx.target_voice_name == "Japanese"
    assert ctx.names == "Alice, Bob"
    assert ctx.max_speech_chars == 80
    assert ctx.max_dialog_items == 5
    assert ctx.removed_optional_fields == ("effect",)
    assert ctx.translate is translate_fn
    assert ctx.translation_mandatory is False
