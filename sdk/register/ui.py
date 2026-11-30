"""Frontend UI, runtime UI controller, and legacy Qt compatibility registration mixin."""

from __future__ import annotations

from dataclasses import replace

from sdk.frontend_ui import (
    MAX_FRONTEND_UI_IDENTIFIER_LENGTH,
    FrontendUIController,
    _controller_for_plugin,
)
from sdk.frontend_user_input import (
    FrontendUserInputController,
    _controller_for_plugin as _frontend_user_input_controller_for_plugin,
)
from sdk.types import (
    ChatUIContribution,
    FrontendChatUIContribution,
    FrontendConfigContribution,
    FrontendPageContribution,
    SettingsUIContribution,
    ToolsTabContribution,
)
from sdk.ui_extensions import (
    FrontendSectionContribution,
    validate_frontend_action_contribution,
    validate_frontend_page_contribution,
    validate_frontend_section_contribution,
)


class _UIRegistrationMixin:
    """UI contribution registration and frontend controller accessors."""

    _settings_contributions: list[SettingsUIContribution]
    _settings_ui_plugin_ctx: tuple[str, str] | None
    _tools_tab_contributions: list[ToolsTabContribution]
    _frontend_config_contributions: list[FrontendConfigContribution]
    _frontend_chat_ui_contributions: list[FrontendChatUIContribution]
    _frontend_page_contributions: list[FrontendPageContribution]
    _frontend_section_contributions: list[FrontendSectionContribution]
    _chat_ui_contributions: list[ChatUIContribution]

    def set_settings_ui_plugin_context(self, plugin_id: str, plugin_version: str) -> None:
        """Host-only: while a plugin's ``initialize`` runs, attach id/version to settings contributions."""
        self._settings_ui_plugin_ctx = (plugin_id, plugin_version)

    def clear_settings_ui_plugin_context(self) -> None:
        self._settings_ui_plugin_ctx = None

    def frontend_ui(self) -> FrontendUIController:
        """Return a runtime page controller bound to the plugin being initialized."""
        ctx = self._settings_ui_plugin_ctx
        if ctx is None:
            raise RuntimeError(
                "frontend_ui() is only available during PluginBase.initialize"
            )
        return _controller_for_plugin(ctx[0])

    def frontend_user_input(self) -> FrontendUserInputController:
        """Return a bridge transport for submitting user text from frontend actions."""
        ctx = self._settings_ui_plugin_ctx
        if ctx is None:
            raise RuntimeError(
                "frontend_user_input() is only available during PluginBase.initialize"
            )
        return _frontend_user_input_controller_for_plugin(ctx[0])

    def register_settings_ui(self, contribution: SettingsUIContribution) -> None:
        """Register deprecated Qt settings metadata for load compatibility.

        The current host deliberately ignores this metadata and never calls
        ``contribution.build``. Use :meth:`register_frontend_config_page` or
        :meth:`register_frontend_page` for rendered UI.
        """
        ctx = self._settings_ui_plugin_ctx
        if ctx is not None:
            pid, ver = ctx
            contribution = replace(
                contribution,
                plugin_id=contribution.plugin_id or pid,
                plugin_version=contribution.plugin_version or ver,
            )
        self._settings_contributions.append(contribution)

    def register_tools_tab(self, contribution: ToolsTabContribution) -> None:
        """Register deprecated Qt tools metadata for load compatibility.

        The current host deliberately ignores this metadata and never calls
        ``contribution.build``. Use :meth:`register_frontend_config_page` with
        ``kind="tools"`` or :meth:`register_frontend_page`.
        """
        ctx = self._settings_ui_plugin_ctx
        if ctx is not None:
            pid, ver = ctx
            contribution = replace(
                contribution,
                plugin_id=contribution.plugin_id or pid,
                plugin_version=contribution.plugin_version or ver,
            )
        self._tools_tab_contributions.append(contribution)

    def register_frontend_config_page(self, contribution: FrontendConfigContribution) -> None:
        ctx = self._settings_ui_plugin_ctx
        if ctx is not None:
            pid, ver = ctx
            contribution = replace(
                contribution,
                plugin_id=contribution.plugin_id or pid,
                plugin_version=contribution.plugin_version or ver,
            )
        self._frontend_config_contributions.append(contribution)

    def register_frontend_page(self, contribution: FrontendPageContribution) -> None:
        contribution = validate_frontend_page_contribution(
            contribution, MAX_FRONTEND_UI_IDENTIFIER_LENGTH
        )
        ctx = self._settings_ui_plugin_ctx
        if ctx is not None:
            pid, ver = ctx
            contribution = replace(
                contribution,
                plugin_id=contribution.plugin_id or pid,
                plugin_version=contribution.plugin_version or ver,
            )
        plugin_id = str(contribution.plugin_id or "").strip()
        if len(plugin_id) > MAX_FRONTEND_UI_IDENTIFIER_LENGTH:
            raise ValueError(
                "FrontendPageContribution plugin_id cannot exceed "
                f"{MAX_FRONTEND_UI_IDENTIFIER_LENGTH} characters"
            )
        self._frontend_page_contributions.append(contribution)

    def register_frontend_chat_ui(self, contribution: FrontendChatUIContribution) -> None:
        """Register a JSON-only host UI action rendered by the React host."""
        contribution = validate_frontend_action_contribution(
            contribution, MAX_FRONTEND_UI_IDENTIFIER_LENGTH
        )
        ctx = self._settings_ui_plugin_ctx
        if ctx is not None:
            pid, ver = ctx
            contribution = replace(
                contribution,
                plugin_id=contribution.plugin_id or pid,
                plugin_version=contribution.plugin_version or ver,
            )
        plugin_id = str(contribution.plugin_id or "").strip()
        if len(plugin_id) > MAX_FRONTEND_UI_IDENTIFIER_LENGTH:
            raise ValueError(
                "FrontendChatUIContribution plugin_id cannot exceed "
                f"{MAX_FRONTEND_UI_IDENTIFIER_LENGTH} characters"
            )
        self._frontend_chat_ui_contributions.append(contribution)

    register_frontend_action = register_frontend_chat_ui

    def register_frontend_section(self, contribution: FrontendSectionContribution) -> None:
        """Register a declarative Schema or iframe Section inside a workspace page."""
        contribution = validate_frontend_section_contribution(
            contribution, MAX_FRONTEND_UI_IDENTIFIER_LENGTH
        )
        ctx = self._settings_ui_plugin_ctx
        if ctx is not None:
            pid, ver = ctx
            contribution = replace(
                contribution,
                plugin_id=contribution.plugin_id or pid,
                plugin_version=contribution.plugin_version or ver,
            )
        plugin_id = str(contribution.plugin_id or "").strip()
        if len(plugin_id) > MAX_FRONTEND_UI_IDENTIFIER_LENGTH:
            raise ValueError(
                "FrontendSectionContribution plugin_id cannot exceed "
                f"{MAX_FRONTEND_UI_IDENTIFIER_LENGTH} characters"
            )
        self._frontend_section_contributions.append(contribution)

    def register_chat_ui_widget(self, contribution: ChatUIContribution) -> None:
        """Register deprecated Qt chat metadata for load compatibility.

        The current host deliberately ignores this metadata and never calls
        ``contribution.build``. Use :meth:`register_frontend_chat_ui` or
        :meth:`register_frontend_page` for rendered UI.
        """
        ctx = self._settings_ui_plugin_ctx
        if ctx is not None:
            pid, ver = ctx
            contribution = replace(
                contribution,
                plugin_id=contribution.plugin_id or pid,
                plugin_version=contribution.plugin_version or ver,
            )
        self._chat_ui_contributions.append(contribution)

    @property
    def settings_contributions(self) -> list[SettingsUIContribution]:
        return sorted(self._settings_contributions, key=lambda c: c.order)

    @property
    def tools_tab_contributions(self) -> list[ToolsTabContribution]:
        return sorted(self._tools_tab_contributions, key=lambda c: c.order)

    @property
    def frontend_config_contributions(self) -> list[FrontendConfigContribution]:
        return sorted(self._frontend_config_contributions, key=lambda c: c.order)

    @property
    def frontend_page_contributions(self) -> list[FrontendPageContribution]:
        return sorted(self._frontend_page_contributions, key=lambda c: c.order)

    @property
    def frontend_chat_ui_contributions(self) -> list[FrontendChatUIContribution]:
        return sorted(self._frontend_chat_ui_contributions, key=lambda c: c.order)

    @property
    def frontend_section_contributions(self) -> list[FrontendSectionContribution]:
        return sorted(self._frontend_section_contributions, key=lambda c: c.order)

    @property
    def chat_ui_contributions(self) -> list[ChatUIContribution]:
        return sorted(self._chat_ui_contributions, key=lambda c: c.order)
