"""Session capability: the role hands jobs to the assistant and tells the user how they went.

Active only when the host launched this chat with a delegation client
(``transport.agent_delegation``, see ``application/chat/host/delegation_launch.py``). It then

- offers the role tools (``request_agent``, ``cancel_agent_task``, ``answer_agent_question``);
- keeps an :class:`AgentReporter` over the session database and a :class:`DeliveryPoller` that
  asks the host for this chat's tasks and reports only while there is something to hear;
- gives each main-chat request a ``[Shinsekai:skills]`` list (how to handle a job is read with
  ``read_skill`` when needed, not sent every time);
- gives each main-chat request a ``[Shinsekai:tasks]`` block with the latest tasks (stripped
  and rebuilt per request, so old copies never pile up);
- refuses earlier tasks' reports once the user reverts or clears the chat, holding the poller
  and the report store still while the history is edited;
- holds reports like do-not-disturb while a session behaviour (Novel Theater and the like)
  runs, and tells them once it has ended;
- tells a finished task's result again when the host asks for the user (the
  ``agent-report-replay`` command, sent only for a click on the task card).

Without a delegation client it withdraws the tools and stays out of the way.
"""

from __future__ import annotations

import threading
from collections.abc import Callable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from typing import TYPE_CHECKING, Any

from ai.llm.template.integrations.localization import resolve_template_locale
from ai.llm.template.session import (
    ALL_SKILLS_CONTEXT_MARKERS,
    ALL_TASKS_CONTEXT_MARKERS,
    HANDLE_TASKS_SKILL,
    TASKS_CONTEXT_SPEC,
    TasksContextPromptContext,
    strip_system_messages_with_markers,
)
from ai.llm.tool_session import READ_SKILL_TOOL
from ai.tools.agent_tools import register_agent_tools
from ai.tools.skill_tools import register_skill_tool
from application.chat.capabilities.contracts import (
    BaseSessionCapability,
    BaseTurnContextProvider,
    SessionRuntimeCapabilityContext,
    StartupCapabilityContext,
    StreamingWiringCapabilityContext,
    TurnAdmissionDecision,
    TurnAdmissionRequest,
    TurnContextProvider,
)
from application.runtime.extensions import RuntimeSlot

AGENT_REPORTS_SLOT: RuntimeSlot[Any] = RuntimeSlot(
    "agent_reports",
    legacy_attr="agent_reports",
)
from application.chat.delegation.report_poller import DeliveryPoller, PollingRequester
from application.chat.delegation.report_replay import REPLAY_COMMAND, ReplayUnavailable
from application.chat.delegation.reporter import AgentReporter, ReportStoreUnavailable
from application.chat.role_skills import RoleSkills
from config.models.common import is_self_persona_id
from core.chat_history.agent_report_store import AgentReportStore
from core.chat_history.storage import (
    legacy_active_history_branch,
    open_session_store,
    peek_open_session_store,
    session_id_for_history_path,
)
from core.storage.layout import StorageLayout
from core.storage.skill_files import SkillFolder
from sdk.agent import NullAgentRequester
from sdk.logging import get_logger

if TYPE_CHECKING:
    from sdk.hooks import BeforeChatContext

logger = get_logger(__name__)

_INVALIDATING_EDITS = frozenset({"revert", "clear"})
"""History edits that take back what the role asked for; a reroll keeps its jobs."""

DELEGATION_SKILLS = (HANDLE_TASKS_SKILL,)
"""Skills that only make sense while the role can hand out jobs."""


class SessionReportStore:
    """The report store of one chat history, reopened when clearing it replaced the database.

    During a history edit (:meth:`hold`) only the editing thread may open the session
    database: clearing closes it and then deletes its files, and a reopen from another thread
    in between would keep the file open (on Windows the delete then fails). Other threads
    get :class:`ReportStoreUnavailable` instead; they never wait, since the first-output gate
    asks under the turn service lock that the edit itself needs.
    """

    def __init__(self, history: str) -> None:
        self.history = history
        self._lock = threading.Lock()
        self._holder: int | None = None
        self._session_store: Any = None
        self._store: AgentReportStore | None = None

    @contextmanager
    def hold(self) -> Iterator[None]:
        with self._lock:  # waits for an open under way, which the edit then closes
            self._holder = threading.get_ident()
        try:
            yield
        finally:
            with self._lock:
                self._holder = None

    def __call__(self) -> AgentReportStore:
        with self._lock:  # check and open together, so a hold cannot start in between
            session_store = peek_open_session_store(self.history)
            if session_store is None:
                if self._holder not in (None, threading.get_ident()):
                    raise ReportStoreUnavailable("the chat history is being edited")
                session_store = open_session_store(self.history)
            if self._store is None or session_store is not self._session_store:
                self._store = AgentReportStore.for_session(session_store)
                self._session_store = session_store
            return self._store


class AgentDelegationTurnContextProvider(BaseTurnContextProvider):
    """Check report turns at admission and show the role its delegated tasks."""

    capability_id = "agent_delegation"

    def __init__(self, reporter: AgentReporter, *, config: Any, skills: RoleSkills | None = None) -> None:
        self.reporter = reporter
        self.skills = skills
        self.config = config

    def admit_turn(self, request: TurnAdmissionRequest) -> TurnAdmissionDecision | None:
        return self.reporter.admit(request)

    def render_block(self) -> str:
        board = self.reporter.board()
        if not board:
            return ""
        return TASKS_CONTEXT_SPEC.render_system(
            TasksContextPromptContext(tasks=board, locale=resolve_template_locale(self.config))
        )

    def render_skills(self, tools: Sequence[Mapping[str, Any]] | None) -> str:
        """The skill list, only for a request that can read them."""
        offered = {(tool.get("function") or {}).get("name") for tool in tools or ()}
        if self.skills is None or READ_SKILL_TOOL not in offered:
            return ""
        return self.skills.render_list()

    def before_chat(self, context: BeforeChatContext) -> None:
        strip_system_messages_with_markers(
            context.messages, (*ALL_SKILLS_CONTEXT_MARKERS, *ALL_TASKS_CONTEXT_MARKERS)
        )
        for content in (self.render_skills(context.tools), self.render_block()):
            if content:
                context.messages.append({"role": "system", "content": content})


def _player_name(args: Any, config: Any) -> Callable[[], str]:
    def name() -> str:
        raw = str(getattr(args, "player_character", "") or "").strip()
        if raw and is_self_persona_id(raw):
            get_self = getattr(config, "get_self_persona", None)
            persona = get_self() if callable(get_self) else None
            return str(getattr(persona, "name", "") or "").strip()
        return raw

    return name


class AgentDelegationSessionCapability(BaseSessionCapability):
    """Own the session's task reporter, its poller and the role's delegation tools."""

    capability_id = "agent_delegation"
    poll_interval: float | None = None
    """Seconds between polls while something is under way; replaced only by tests."""

    def __init__(self, *, behavior: Any = None) -> None:
        """``behavior``: the session's behaviour capability; its attached ``behavior`` holds reports."""
        self._behavior = behavior
        self._llm_manager: Any = None
        self._args: Any = None
        self._config: Any = None
        self.reporter: AgentReporter | None = None
        self.poller: DeliveryPoller | None = None
        self._stores: SessionReportStore | None = None
        self._provider: AgentDelegationTurnContextProvider | None = None
        self._app_runtime: Any = None
        self._removers: list[Callable[[], None]] = []
        self._closed = False

    def on_llm_ready(self, context: StartupCapabilityContext) -> None:
        self._llm_manager = context.llm_manager
        self._args = context.args
        self._config = context.config

    def configure_session_runtime(self, context: SessionRuntimeCapabilityContext) -> None:
        if self.reporter is not None:
            return
        llm_manager = self._llm_manager = self._llm_manager or getattr(context.startup, "llm_manager", None)
        tools = getattr(llm_manager, "tools_manager", None)
        client = getattr(context.transport, "agent_delegation", None)
        history = str(getattr(context.args, "history", "") or "").strip()
        turn_service = context.chat_turn_service
        if client is None or not history or turn_service is None or tools is None:
            if tools is not None:
                register_agent_tools(tools, None)  # a client of an earlier chat must not linger
                register_skill_tool(tools, None)
            return
        config = context.config
        playback = getattr(context.app_runtime, "playback", None)
        self._stores = SessionReportStore(history)
        reporter = AgentReporter(
            self._stores,
            turn_service=turn_service,
            branch_id=legacy_active_history_branch(history),
            locale=lambda: resolve_template_locale(config),
            settlement_bound=lambda: bool(getattr(playback, "bound", False)),
            held=self.behaviour_running,
            on_work=lambda: self.poller.wake() if self.poller is not None else None,
        )
        options = {"interval": self.poll_interval} if self.poll_interval is not None else {}
        self.poller = DeliveryPoller(
            requester=client, inbox=client, reporter=reporter,
            conversation_id=session_id_for_history_path(history), **options,
        )
        self.reporter = reporter
        requester = PollingRequester(client, on_change=self._task_changed)
        register_agent_tools(
            tools, requester, history=llm_manager.get_messages,
            executor_ids=client.executor_ids() if hasattr(client, "executor_ids") else None,
            user_display_name=_player_name(self._args or context.args, config),
            locale=lambda: resolve_template_locale(config),
        )
        skills = RoleSkills(
            DELEGATION_SKILLS, SkillFolder(StorageLayout.from_env().skills_dir),
            locale=lambda: resolve_template_locale(config),
        )
        register_skill_tool(tools, skills)
        self._removers.append(turn_service.add_turn_listener(on_end=reporter.on_turn_end))
        subscribe = getattr(playback, "subscribe", None)
        if callable(subscribe):
            self._removers.append(subscribe(reporter.on_settlement))
        self._ensure_hook_dispatcher(llm_manager)
        self._provider = AgentDelegationTurnContextProvider(reporter, config=config, skills=skills)
        self._app_runtime = context.app_runtime
        if context.app_runtime is not None:
            context.app_runtime.agent_requester = requester
            AGENT_REPORTS_SLOT.set(context.app_runtime, reporter)
        logger.info("Agent delegation enabled for this chat", extra={"event": "chat.agent_delegation.enabled"})

    @staticmethod
    def _ensure_hook_dispatcher(llm_manager: Any) -> None:
        """The tasks block is added in ``before_chat``, which needs a hook dispatcher."""
        if hasattr(llm_manager, "hook_dispatcher") and llm_manager.hook_dispatcher is None:
            from sdk.hooks import PluginHookDispatcher

            llm_manager.hook_dispatcher = PluginHookDispatcher()

    def behaviour_running(self) -> bool:
        """A session behaviour (Novel Theater and the like) owns the stage; reports wait for it."""
        return getattr(self._behavior, "behavior", None) is not None

    def _task_changed(self, task_id: str) -> None:
        if self.reporter is not None:
            self.reporter.note_submitted(task_id)
        if self.poller is not None:
            self.poller.wake(poll=True)

    def bind_streaming_session(self, context: StreamingWiringCapabilityContext) -> None:
        if self.reporter is None:
            return
        dispatcher = getattr(context.bindings, "command_dispatcher", None)
        add_listener = getattr(dispatcher, "add_history_mutated_listener", None)
        if callable(add_listener):
            add_listener(self.on_history_mutated)
        add_guard = getattr(getattr(dispatcher, "history_edit_guards", None), "add", None)
        if callable(add_guard):
            add_guard(self.hold_for_history_edit)

    @contextmanager
    def hold_for_history_edit(self, reason: str) -> Iterator[None]:
        """Revert or clear: no polling, and no reopening of the session database, until done."""
        poller, stores = self.poller, self._stores
        if self._closed or poller is None or stores is None:
            yield
            return
        poller.pause()
        try:
            with stores.hold():
                yield
        finally:
            poller.resume()

    def on_history_mutated(self, reason: str) -> None:
        if self._closed or self.reporter is None or reason not in _INVALIDATING_EDITS:
            return
        dropped = self.reporter.invalidate(reason=reason)
        if self.poller is not None:
            self.poller.invalidate_origin(reason)
        logger.info("Agent reports of this context dropped", extra={
            "event": "chat.agent_delegation.invalidated", "reason": reason, "dropped": len(dropped)})

    def on_session_ready(self) -> None:
        if self.reporter is None or self.poller is None:
            return
        messages = self._llm_manager.get_messages() if self._llm_manager is not None else []
        try:
            self.reporter.recover(messages)
        except Exception:  # noqa: BLE001 - a damaged record must not keep reports from coming in
            logger.exception("Agent report recovery failed", extra={"event": "chat.agent_report.recover_failed"})
        self.poller.start()

    def turn_context_providers(self) -> Sequence[TurnContextProvider]:
        return (self._provider,) if self._provider is not None else ()

    def command_handlers(self) -> Mapping[str, Callable[[object], None]]:
        return {REPLAY_COMMAND: self._replay_report}

    def _replay_report(self, payload: object) -> None:
        reporter = None if self._closed else self.reporter
        if reporter is None:
            raise ReplayUnavailable()
        try:
            reporter.replays.request(payload)
        except ReportStoreUnavailable as error:  # the history is being cleared right now
            raise ReplayUnavailable() from error

    def on_shutdown(self) -> None:
        self._closed = True
        if self.poller is not None:
            self.poller.stop()
        for remove in self._removers:
            remove()
        self._removers.clear()
        tools = getattr(self._llm_manager, "tools_manager", None)
        if self.reporter is not None and tools is not None:
            register_agent_tools(tools, None)
            register_skill_tool(tools, None)
        runtime, self._app_runtime = self._app_runtime, None
        if runtime is not None and AGENT_REPORTS_SLOT.clear(runtime, only_if=self.reporter):
            runtime.agent_requester = NullAgentRequester()


__all__ = [
    "AgentDelegationSessionCapability",
    "AgentDelegationTurnContextProvider",
    "SessionReportStore",
]
