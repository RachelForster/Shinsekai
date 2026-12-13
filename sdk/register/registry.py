"""Capability registry passed into :meth:`sdk.plugin.PluginBase.initialize`."""

from __future__ import annotations

from collections.abc import Callable
from typing import Type

from sdk.adapters import (
    ASRAdapter,
    AvatarFormatContribution,
    DialogFormatContribution,
    LLMAdapter,
    T2IAdapter,
    TTSAdapter,
    VisionFallbackContribution,
)
from sdk.handlers import MessageHandler, UIOutputMessageHandler
from sdk.hooks import PluginHookDispatcher
from sdk.model_assets import ModelAssetContribution
from sdk.register.providers import _ProviderRegistrationMixin
from sdk.register.runtime import _RuntimeRegistrationMixin
from sdk.register.ui import _UIRegistrationMixin
from sdk.session_behavior import SessionBehaviorContribution
from sdk.tool_protocol import ToolManager
from sdk.types import (
    ChatUIContribution,
    FrontendChatUIContribution,
    FrontendConfigContribution,
    FrontendPageContribution,
    OutputContractPatch,
    SettingsUIContribution,
    ToolsTabContribution,
    WorkflowContribution,
)
from sdk.ui_extensions import FrontendSectionContribution


class PluginCapabilityRegistry(
    _ProviderRegistrationMixin,
    _UIRegistrationMixin,
    _RuntimeRegistrationMixin,
):
    """
    Object passed to :meth:`PluginBase.initialize`; hosts read merged results via :class:`PluginManager`.

    **LLM tools:** prefer ``from sdk.tool_registry import tool`` and ``@tool`` on module-level functions;
    the host calls :func:`sdk.tool_registry.apply_registered_tools` before legacy
    :meth:`register_llm_tool` callbacks. You may still use :meth:`register_llm_tool` for imperative registration.
    """

    def __init__(self, hook_dispatcher: PluginHookDispatcher | None = None) -> None:
        self._llm_adapters: dict[str, Type[LLMAdapter]] = {}
        self._tts_adapters: dict[str, Type[TTSAdapter]] = {}
        self._asr_adapters: dict[str, Type[ASRAdapter]] = {}
        self._t2i_adapters: dict[str, Type[T2IAdapter]] = {}
        self._vision_fallbacks: dict[str, VisionFallbackContribution] = {}
        self._avatar_formats: dict[str, AvatarFormatContribution] = {}
        self._dialog_formats: dict[str, DialogFormatContribution] = {}
        self._model_assets: dict[str, ModelAssetContribution] = {}
        self._llm_tool_registrars: list[Callable[[ToolManager], None]] = []
        self._dialog_media_handlers: list[MessageHandler] = []
        self._ui_handlers: list[UIOutputMessageHandler] = []
        self._user_input_triggers: list[Callable[[Callable[[str], None]], None]] = []
        self._user_input_trigger_owners: list[str] = []
        self._user_input_processors: list[Callable[[str], str | None]] = []
        self._settings_contributions: list[SettingsUIContribution] = []
        self._settings_ui_plugin_ctx: tuple[str, str] | None = None
        self._tools_tab_contributions: list[ToolsTabContribution] = []
        self._frontend_config_contributions: list[FrontendConfigContribution] = []
        self._frontend_chat_ui_contributions: list[FrontendChatUIContribution] = []
        self._frontend_page_contributions: list[FrontendPageContribution] = []
        self._frontend_section_contributions: list[FrontendSectionContribution] = []
        self._chat_ui_contributions: list[ChatUIContribution] = []
        self._workflow_contributions: list[WorkflowContribution] = []
        self._output_contract_patches: list[OutputContractPatch] = []
        self._session_behaviors: dict[str, SessionBehaviorContribution] = {}
        # [MemorySystem] 精简前钩子存储列表
        self._hook_dispatcher = hook_dispatcher or PluginHookDispatcher()


# Backward-compatible name: plugins should type-hint this in ``initialize(register, ...)``.
PluginRegister = PluginCapabilityRegistry
