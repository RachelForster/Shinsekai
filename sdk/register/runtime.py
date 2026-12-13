"""Runtime tools, handlers, workflows, output contracts, session behaviors, and hooks mixin."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
from pathlib import Path

from sdk.chat_init import InitChatContext
from sdk.chat_lifecycle import (
    ChatProcessContext,
    ChatProcessEvent,
    ChatSessionContext,
    ChatSessionEvent,
)
from sdk.handlers import MessageHandler, UIOutputMessageHandler
from sdk.hooks import (
    BeforeChatContext,
    BeforeCompactContext,
    MessageAddedContext,
    PluginHookDispatcher,
)
from sdk.session_behavior import SessionBehaviorContribution
from sdk.tool_protocol import ToolManager
from sdk.types import OutputContractPatch, WorkflowContribution


class _RuntimeRegistrationMixin:
    """Runtime tool, message pipeline, workflow, behavior, and hook registration methods."""

    _llm_tool_registrars: list[Callable[[ToolManager], None]]
    _dialog_media_handlers: list[MessageHandler]
    _ui_handlers: list[UIOutputMessageHandler]
    _user_input_triggers: list[Callable[[Callable[[str], None]], None]]
    _user_input_trigger_owners: list[str]
    _user_input_processors: list[Callable[[str], str | None]]
    _workflow_contributions: list[WorkflowContribution]
    _output_contract_patches: list[OutputContractPatch]
    _session_behaviors: dict[str, SessionBehaviorContribution]
    _settings_ui_plugin_ctx: tuple[str, str] | None
    _hook_dispatcher: PluginHookDispatcher

    def register_llm_tool(self, registrar: Callable[[ToolManager], None]) -> None:
        self._llm_tool_registrars.append(registrar)

    def register_message_handler(
        self,
        *,
        dialog_media_handler: MessageHandler | None = None,
        tts_handler: MessageHandler | None = None,
        ui_handler: UIOutputMessageHandler | None = None,
    ) -> None:
        if dialog_media_handler is not None and tts_handler is not None:
            raise ValueError(
                "dialog_media_handler and legacy tts_handler cannot both be set"
            )
        media_handler = (
            dialog_media_handler
            if dialog_media_handler is not None
            else tts_handler
        )
        if media_handler is not None:
            self._dialog_media_handlers.append(media_handler)
        if ui_handler is not None:
            self._ui_handlers.append(ui_handler)

    def register_user_input_trigger(
        self,
        trigger: Callable[[Callable[[str], None]], None],
    ) -> None:
        self._user_input_triggers.append(trigger)
        # Remember which plugin registered the trigger (empty outside initialize()).
        ctx = self._settings_ui_plugin_ctx
        self._user_input_trigger_owners.append(ctx[0] if ctx else "")

    def register_user_input_processor(self, processor: Callable[[str], str | None]) -> None:
        self._user_input_processors.append(processor)

    def register_dag_yaml(self, path: str) -> None:
        """Register a workflow YAML path.

        .. note::
            Kept for compatibility. Prefer :meth:`register_workflow` when the
            workflow also owns an LLM output contract/schema.
        """
        cleaned = str(path).strip()
        if not cleaned:
            raise ValueError("Workflow YAML path cannot be empty")
        self.register_workflow(
            WorkflowContribution(
                id=cleaned,
                name=Path(cleaned).stem or cleaned,
                yaml_path=cleaned,
            )
        )

    def register_workflow(self, contribution: WorkflowContribution) -> None:
        """Register a selectable workflow and optional output contract/schema."""
        if not contribution.id.strip():
            raise ValueError("WorkflowContribution.id cannot be empty")
        if not contribution.yaml_path.strip():
            raise ValueError("WorkflowContribution.yaml_path cannot be empty")
        self._workflow_contributions.append(contribution)

    def register_output_contract_patch(self, patch: OutputContractPatch) -> None:
        """Patch a named output contract while reusing its workflow."""
        if not patch.id.strip():
            raise ValueError("OutputContractPatch.id cannot be empty")
        if not patch.target_contract.strip():
            raise ValueError("OutputContractPatch.target_contract cannot be empty")
        self._output_contract_patches.append(patch)

    def register_session_behavior(
        self,
        contribution: SessionBehaviorContribution,
    ) -> None:
        """Register a SessionBehavior controller contributed by a plugin."""
        from sdk.session_setup import validate_session_setup_spec

        behavior_id = str(contribution.behavior_id or "").strip()
        if not behavior_id:
            raise ValueError("SessionBehaviorContribution.behavior_id cannot be empty")
        if not callable(contribution.factory):
            raise TypeError("SessionBehaviorContribution.factory must be callable")
        validated_setup = (
            validate_session_setup_spec(contribution.setup)
            if contribution.setup is not None
            else None
        )
        ctx = self._settings_ui_plugin_ctx
        if ctx is not None:
            pid, ver = ctx
            contribution = replace(
                contribution,
                behavior_id=behavior_id,
                plugin_id=str(contribution.plugin_id or pid).strip(),
                plugin_version=str(contribution.plugin_version or ver).strip(),
                setup=validated_setup,
            )
        else:
            contribution = replace(
                contribution,
                behavior_id=behavior_id,
                plugin_id=str(contribution.plugin_id or "").strip(),
                setup=validated_setup,
            )
        if behavior_id in self._session_behaviors:
            raise ValueError(f"duplicate session behavior: {behavior_id}")
        self._session_behaviors[behavior_id] = contribution

    # [MemorySystem] 注册精简前回调钩子
    @property
    def hook_dispatcher(self) -> PluginHookDispatcher:
        return self._hook_dispatcher

    def register_compact_hook(self, hook: Callable[[list], None]) -> None:
        """注册精简前回调。回调接收即将被精简的完整消息列表，在 compact_messages() 执行前调用。"""

        def _legacy_context_adapter(context: BeforeCompactContext) -> None:
            hook(context.messages)

        self._hook_dispatcher.register_before_compact(
            _legacy_context_adapter,
            label=getattr(hook, "__name__", "") or "legacy_compact_hook",
            legacy_hook=hook,
        )

    def register_before_compact_hook(
        self,
        hook: Callable[[BeforeCompactContext], None],
    ) -> None:
        self._hook_dispatcher.register_before_compact(hook)

    def register_message_added_hook(
        self,
        hook: Callable[[MessageAddedContext], None],
    ) -> None:
        self._hook_dispatcher.register_message_added(hook)

    def register_before_chat_hook(
        self,
        hook: Callable[[BeforeChatContext], None],
    ) -> None:
        self._hook_dispatcher.register_before_chat(hook)

    def register_init_chat_hook(
        self,
        hook: Callable[[InitChatContext], None],
        *,
        label: str = "",
        weight: float = 1.0,
        critical: bool = False,
    ) -> None:
        """Register one-time work performed while a chat runtime starts.

        ``weight`` controls the hook's share of the dispatcher progress range.
        Non-critical hook failures are logged and skipped; ``critical=True``
        aborts chat initialization.
        """

        self._hook_dispatcher.register_init_chat(
            hook,
            label=label,
            weight=weight,
            critical=critical,
        )

    def register_chat_session_hook(
        self,
        event: ChatSessionEvent | str,
        hook: Callable[[ChatSessionContext], None],
        *,
        label: str = "",
    ) -> None:
        self._hook_dispatcher.register_chat_session(event, hook, label=label)

    def register_chat_process_hook(
        self,
        event: ChatProcessEvent | str,
        hook: Callable[[ChatProcessContext], None],
        *,
        label: str = "",
    ) -> None:
        """Observe bridge-owned process transitions without interfering with cleanup."""
        self._hook_dispatcher.register_chat_process(event, hook, label=label)

    @property
    def message_handlers(
        self,
    ) -> tuple[list[MessageHandler], list[UIOutputMessageHandler]]:
        return list(self._dialog_media_handlers), list(self._ui_handlers)

    @property
    def user_input_hooks(
        self,
    ) -> tuple[list[Callable[[Callable[[str], None]], None]], list[Callable[[str], str | None]]]:
        return list(self._user_input_triggers), list(self._user_input_processors)

    @property
    def user_input_trigger_owners(self) -> list[str]:
        """Plugin id that registered each entry of ``user_input_hooks[0]`` ("" if unknown)."""
        owners = list(getattr(self, "_user_input_trigger_owners", []))
        missing = len(self._user_input_triggers) - len(owners)
        return owners + [""] * max(missing, 0)

    @property
    def dag_yaml_paths(self) -> list[str]:
        return [c.yaml_path for c in self._workflow_contributions]

    @property
    def workflow_contributions(self) -> list[WorkflowContribution]:
        return list(self._workflow_contributions)

    @property
    def output_contract_patches(self) -> list[OutputContractPatch]:
        return sorted(self._output_contract_patches, key=lambda p: p.priority)

    @property
    def session_behaviors(self) -> list[SessionBehaviorContribution]:
        return sorted(
            self._session_behaviors.values(),
            key=lambda contribution: (contribution.order, contribution.behavior_id),
        )

    # [MemorySystem] 暴露已注册的精简前钩子列表
    @property
    def compact_hooks(self) -> list[Callable[[list], None]]:
        return list(self._hook_dispatcher.legacy_compact_hooks)

    def apply_llm_tools(self, tool_manager: ToolManager) -> None:
        for registrar in self._llm_tool_registrars:
            registrar(tool_manager)
