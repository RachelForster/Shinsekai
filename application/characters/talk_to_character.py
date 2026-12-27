"""The small window: a character to talk to without starting a chat.

It runs the chat's own model manager with the chat's own hand-over: the ``handle_tasks``
skill, the agent tools, the ``[Shinsekai:tasks]`` block and the report turn that tells how a
job went. What the app's manual (``app_guide``) says is answered from there, without a job.
The character knows what the chats remember, but learns nothing here unless asked to
(``use_memory``). Stage and voice stay out, and the history lives only as long as the app.
"""

from __future__ import annotations

import threading
from collections.abc import Callable
from dataclasses import replace
from typing import Any

from ai.llm.llm_manager import LLMManager
from ai.llm.template.integrations.localization import resolve_template_locale
from ai.llm.template.session import HANDLE_TASKS_SKILL
from ai.llm.template.session.app_guide import APP_GUIDE_SKILL
from ai.llm.template.session.character_talk import CHARACTER_TALK_SPEC, CharacterTalkPromptContext
from ai.tools.agent_tools import register_agent_tools
from ai.tools.remember_tool import register_remember_tool
from ai.tools.skill_tools import register_skill_tool
from ai.tools.tool_executor import ToolExecutor
from ai.tools.tool_manager import ToolManager
from application.agent.delegation.delegate_task import DelegationGrant
from application.agent.delegation.list_chat_tasks import ChatTaskScope
from application.characters.read_app_guide import read_app_guide
from application.characters.use_memory import CharacterMemory, memory_status
from application.chat.capabilities.agent_delegation import (
    DELEGATION_SKILLS,
    AgentDelegationTurnContextProvider,
)
from application.chat.delegation.report_text import TURN_SOURCE_BY_KIND, report_turn_text, task_board
from application.chat.role_skills import RoleSkills
from config.providers.llm import (
    llm_provider_requires_api_key,
    resolve_llm_api_credentials,
    resolve_llm_factory_kwargs,
)
from core.storage.layout import StorageLayout
from core.storage.skill_files import SkillFolder
from sdk.agent import AgentError, AgentErrorCode, AgentRequestError, AgentTask
from sdk.exception import AppError
from sdk.hooks import PluginHookDispatcher
from sdk.logging import get_logger
from sdk.logging.redaction import redact_text

logger = get_logger(__name__)

SCOPE = ChatTaskScope("quick-talk", "main")
"""The window's jobs are told apart from every chat's by this conversation."""
_GRANT = DelegationGrant(SCOPE.conversation_id, SCOPE.branch_id)
_RECENT_TASKS = 10
_FIRST_TURN_TOOL_CALLS = 6
"""A chat's first answer may use one tool. Here the first line often holds the whole errand."""


class _OwnTools(ToolManager):
    """A registry of its own; the shared one holds the tools of the whole app."""

    def __new__(cls) -> _OwnTools:
        tools = object.__new__(cls)
        tools._initialized = False
        return tools


class _WindowHost:
    """Handing a job over needs no yes here; the job itself asks before it changes anything."""

    def notify_tool_call(self, tool_name: str) -> None: ...

    def confirm_risky_tool(self, tool_name: str, risk: str, args_text: str) -> bool:
        return True

    def post_context_token_estimate(self, estimate: dict[str, int]) -> None: ...


class _Assistant:
    """The Agent as the window's character may use it: requester and task board in one."""

    def __init__(self, delegations: Any) -> None:
        self._delegations = delegations
        self.handed_over = 0
        """How many jobs were taken so far; a turn that adds one has done something."""
        self.user_spoke = False
        """Whether this turn answers the user. The other turns tell how a job went, and what stands in
        its result must not start the next one."""

    def request_agent(self, request):
        if not self.user_spoke:
            raise AgentRequestError(AgentError(
                code=AgentErrorCode.INVALID_REQUEST,
                message="This turn reports a finished job; the user has not asked for another one.",
                details={"reason": "report_turn"},
            ))
        # Only the built-in assistant has the app's own tools. Left open, the user's preferred
        # assistant would be asked and refuse.
        if request.requires and not request.executor and not request.continue_from:
            request = request.model_copy(update={"executor": "builtin"})
        receipt = self._delegations.submit(_GRANT, request)
        self.handed_over += 1
        return receipt

    def cancel_agent_task(self, task_id: str):
        return self._delegations.cancel(_GRANT, task_id)

    def answer_agent_question(self, task_id: str, question_id: str, answer: str):
        return self._delegations.answer(_GRANT, task_id, question_id, answer)

    def tasks(self):
        return self._delegations.list(_GRANT, recent=_RECENT_TASKS).tasks

    def board(self):
        try:
            return task_board(self.tasks())
        except AgentRequestError:
            return ()

    def result(self, task_id: str):
        found = self._delegations.read_deliveries(_GRANT)
        return next((item for item in found if item.kind == "result" and item.task_id == task_id), None)

    def told(self, delivery_id: str) -> None:
        self._delegations.ack(_GRANT, delivery_id)

    def executor_ids(self) -> list[str]:
        return self._delegations.executor_ids(_GRANT)

    def start_over(self) -> None:
        """Stop what is still running for the old conversation and drop its reports."""
        try:
            self._delegations.invalidate(SCOPE.conversation_id, SCOPE.branch_id, reason="New conversation")
        except AgentRequestError:
            logger.info("The assistant is not up; nothing to stop", extra={"event": "character_talk.no_agent"})


class CharacterTalk:
    """The one conversation of the window."""

    def __init__(
        self,
        config: Any,
        find_character: Callable[[str], Any | None],
        delegations: Any | None,
        *,
        skills: SkillFolder | None = None,
        adapter_factory: Any = None,
    ) -> None:
        self._config = config
        self._find_character = find_character
        self._assistant = _Assistant(delegations) if delegations is not None else None
        self._skills = RoleSkills(
            DELEGATION_SKILLS, skills or SkillFolder(StorageLayout.from_env().skills_dir), locale=self._locale,
            documents={APP_GUIDE_SKILL: lambda: read_app_guide(config, locale=self._locale())},
        )
        self._adapter_factory = adapter_factory
        self._tools = _OwnTools()
        self._executor = ToolExecutor(self._tools)
        self._lock = threading.Lock()
        self._name = ""
        self._adapter: Any = None
        self._adapter_kwargs: dict[str, Any] = {}
        self._manager: LLMManager | None = None
        self._memory: CharacterMemory | None = None
        self._profile = CharacterTalkPromptContext()
        self._has_memory = False

    def say(self, name: str, text: str, *, typed: str | None = None, fresh: bool = False) -> str:
        """The character's answer; ``fresh`` or another name starts a new conversation.

        ``typed`` is what the user wrote themself, where ``text`` holds more, such as what is
        written on a picture.
        """
        if fresh:
            self.leave()
        with self._lock:
            if self._manager is None or name != self._name:
                self._start(name)
            return self._ask(text, typed=text if typed is None else typed)

    def leave(self) -> None:
        """End the conversation: an answer still on its way is dropped and the jobs stop."""
        manager, self._manager = self._manager, None
        if manager is None:
            return
        self._memory.leave()
        manager.cancel_current_chat()  # it hands nothing over any more
        self._lock = threading.Lock()  # the next line does not wait for the dropped answer
        if self._assistant is not None:
            self._assistant.start_over()

    def tell_result(self, task_id: str) -> str:
        """Let the character tell how this finished job went; empty when that was told."""
        with self._lock:
            delivery = self._assistant.result(task_id) if self._manager and self._assistant else None
            if delivery is None:
                return ""
            reply = self._ask(
                report_turn_text(delivery, locale=self._locale()), typed=None,
                user_source=TURN_SOURCE_BY_KIND[delivery.kind],
            )
            self._assistant.told(delivery.delivery_id)
            return reply

    def tasks(self) -> list[AgentTask]:
        """The jobs of this conversation; those of an earlier run of the app are not shown."""
        if self._manager is None or self._assistant is None:
            return []
        return [item.task for item in self._assistant.tasks()]

    def _locale(self) -> str:
        return resolve_template_locale(self._config)

    def _start(self, name: str) -> None:
        character = self._find_character(name)
        if character is None:
            raise AppError("no_valid_characters", fallback_message="Unknown character.", http_status=404)
        adapter = self._current_adapter()
        assistant = self._assistant
        hooks = PluginHookDispatcher()
        if assistant is not None:
            assistant.start_over()
            hooks.register_before_chat(
                AgentDelegationTurnContextProvider(assistant, config=self._config, skills=self._skills).before_chat
            )
        memory = CharacterMemory(self._config, str(character.name), locale=self._locale)
        hooks.register_before_chat(memory.before_chat)
        profile = CharacterTalkPromptContext(
            locale=self._locale(),
            name=str(character.name),
            setting=str(getattr(character, "character_setting", "") or ""),
            handoff_skill=(self._skills.read(HANDLE_TASKS_SKILL) or "") if assistant is not None else "",
        )
        system = CHARACTER_TALK_SPEC.render_system(profile)
        limits = self._config.config.api_config
        manager = LLMManager(
            adapter, user_template=system, tools=self._tools, executor=self._executor, host=_WindowHost(),
            hook_dispatcher=hooks, locale=self._locale,
            max_tokens=int(limits.max_context_tokens),
            compact_threshold=float(limits.compact_threshold),
            compact_target_ratio=float(limits.compact_target_ratio),
            history_recent_messages=int(limits.history_recent_messages),
            max_tool_result_chars=int(limits.max_tool_result_chars),
            first_turn_tool_call_limit=_FIRST_TURN_TOOL_CALLS,
        )
        register_agent_tools(
            self._tools, assistant, history=manager.get_messages,
            # None known yet is not none there: the call itself says when the assistant is not up.
            executor_ids=(assistant.executor_ids() or None) if assistant is not None else None,
            locale=self._locale,
        )
        register_skill_tool(self._tools, self._skills if assistant is not None else None)
        register_remember_tool(self._tools, None)
        self._profile, self._has_memory = profile, False
        self._name, self._manager, self._memory = name, manager, memory

    def _tell_of_memory(self, manager: LLMManager, memory: CharacterMemory, there: bool) -> None:
        """The memory can be switched on and off while the window is open; the character has to know."""
        if there == self._has_memory:
            return
        self._has_memory = there
        system = CHARACTER_TALK_SPEC.render_system(replace(self._profile, has_memory=there))
        manager.user_template = system
        manager.llm_adapter.set_user_template(system)
        manager.messages = [{"role": "system", "content": system}, *manager.messages[1:]]
        register_remember_tool(self._tools, memory.remember if there else None)

    def _current_adapter(self) -> Any:
        """The main chat model as it is set up now; the settings may change while the window is open."""
        provider, model, base_url, api_key = resolve_llm_api_credentials(self._config)
        if not provider or not model or (not api_key and llm_provider_requires_api_key(provider)):
            raise AppError("llm_config_incomplete", fallback_message="The model is not set up.", http_status=409)
        kwargs = resolve_llm_factory_kwargs(
            self._config, provider,
            {"llm_provider": provider, "api_key": api_key, "base_url": base_url, "model": model},
        )
        if self._adapter is not None and kwargs == self._adapter_kwargs:
            return self._adapter
        factory = self._adapter_factory
        if factory is None:
            from ai.llm.adapter_factory import LLMAdapterFactory
            from application.runtime.provider_bindings import configure_builtin_runtime_adapters

            configure_builtin_runtime_adapters()
            factory = LLMAdapterFactory
        self._adapter = factory.create_adapter(**kwargs)
        self._adapter_kwargs = kwargs
        return self._adapter

    def _ask(self, text: str, *, typed: str | None, **options: Any) -> str:
        manager, memory = self._manager, self._memory
        adapter = self._current_adapter()
        if adapter is not manager.llm_adapter:
            manager.llm_adapter = manager.compact_manager.llm_adapter = adapter
        memory.heard(typed)
        there = memory.is_there()
        if manager is not self._manager:
            raise AppError("character_talk_failed", params={"reason": "left"}, fallback_message="left", http_status=502)
        self._tell_of_memory(manager, memory, there)
        before = list(manager.get_messages())
        assistant = self._assistant
        jobs = assistant.handed_over if assistant is not None else 0
        if assistant is not None:
            assistant.user_spoke = typed is not None
        try:
            reply = str(manager.chat(text, stream=False, response_format={"type": "text"}, **options) or "").strip()
            if not reply and (assistant is None or assistant.handed_over == jobs):
                raise ValueError("The model returned no text")
        except Exception as error:
            if assistant is not None and assistant.handed_over > jobs:
                logger.warning("No words came with the hand-over", extra={"event": "character_talk.silent_handover"})
                return ""  # the job is under way and stands in the window; said again, it would go out twice
            if not memory.saved:  # else the character has to see that it is saved, or it would save it twice
                manager.messages = before  # said again, it must not stand there twice
            memory.unheard()
            reason = redact_text(str(error).strip() or type(error).__name__)[:300]
            raise AppError(
                "character_talk_failed", params={"reason": reason}, fallback_message=reason, http_status=502
            ) from error
        return reply


_creating = threading.Lock()


def character_talk(state: Any) -> CharacterTalk:
    """The window's conversation, kept on the bridge state."""
    with _creating:
        if state.character_talk is None:
            config = state.config_manager
            characters = getattr(state.stores, "characters", None)
            # The window asks for its jobs as soon as it opens; by the first line the memory is there.
            threading.Thread(target=memory_status, args=(config,), name="open-talk-memory", daemon=True).start()
            state.character_talk = CharacterTalk(
                config,
                characters.get_by_name if characters is not None else config.get_character_by_name,
                getattr(state.services.agent, "delegations", None),
            )
        return state.character_talk


__all__ = ["SCOPE", "CharacterTalk", "character_talk"]
