"""Role-chat tools for handing work to the user's assistant.

Registered per chat by ``register_agent_tools``, never through ``@tool``: they
exist only when the chat holds a real delegation requester. The role model
supplies the job text and its weight; the request ID, source turn and the
context (the user's last words and the latest lines of dialogue) are attached
here from the chat's own history, never from model arguments.

No ``from __future__ import annotations``: ToolManager reads the parameter
annotations to build the tool schema.
"""

import uuid
from collections.abc import Callable, Mapping, Sequence
from typing import Any

from ai.llm.template.core import TemplateContext
from ai.llm.template.session import AGENT_REFUSED_OTHER_SPEC, AGENT_REFUSED_SPECS
from core.agent.external_agents import EXTERNAL_AGENTS, find_external_agent, require_executor
from core.chat_history.identity import CHAT_TURN_ID
from core.chat_history.models import is_real_user_turn_message
from core.chat_history.text import DEFAULT_USER_DISPLAY_NAME, chat_history_to_turns
from sdk.agent import (
    AGENT_CONTEXT_RECENT_DIALOGUE,
    AGENT_CONTEXT_USER_UTTERANCE,
    AgentDelegationRequest,
    AgentRequestError,
    AgentRequester,
    AgentTextContext,
    NullAgentRequester,
)
from sdk.tool_effects import DeclaredEffects, ToolEffects

AGENT_TOOL_GROUP = "default"
# In a chat, handing out a job asks first: the executor may spend model calls, reach
# the network and change files (its own approvals still apply on top). The small window
# hands over without asking, but only while it answers the user (talk_to_character.py).
# Cancelling or relaying the user's words only changes the job.
_AGENT_TASKS = "agent.tasks"
AGENT_DELEGATION_TOOL_EFFECTS: Mapping[str, DeclaredEffects] = {
    "request_agent": ToolEffects.of("write", "send", "cost", subject=_AGENT_TASKS),
    "cancel_agent_task": ToolEffects.of("state", subject=_AGENT_TASKS),
    "answer_agent_question": ToolEffects.of("state", subject=_AGENT_TASKS),
}
AGENT_TOOL_NAMES = tuple(AGENT_DELEGATION_TOOL_EFFECTS)
RECENT_DIALOGUE_LINES = 6
_LINE_CHARS = 600
_UTTERANCE_CHARS = 2000

HistorySource = Callable[[], Sequence[Mapping[str, Any]]]

_REQUEST_AGENT = (
    "Hand a job to the user's assistant, which works on this computer in the background: "
    "reading or changing files in folders the user authorized, looking things up, longer "
    "multi-step work. Use it only when the user asks for real work on their computer or "
    "files, not for chatting, opinions or what you can answer yourself. task: one "
    "self-contained instruction with every detail the job needs; the assistant sees only "
    "the user's last words and a few recent lines, not this whole chat. effort: 'light' for "
    "a quick look-up or one small edit, 'heavy' (default) for anything bigger. It returns "
    "at once with a taskId; the outcome is reported to you later, so do not wait, poll or "
    "claim it is done. The user may be asked to approve the hand-off first. The taskId is "
    "only for these tools: never say it to the user; call the job by what it does."
    " For a follow-up to a successful job, set continue_from to its latest taskId. "
    "The host keeps its executor, profile and working directory. Leave it empty for a separate job. "
    "Set project_dir only for an explicitly named project matching an authorized folder exactly. "
    "Otherwise leave it empty for an isolated workspace."
)


def _request_agent_description(executor_ids: Sequence[str] | None = None) -> str:
    """Use host discovery when available. A program on PATH says nothing about login."""
    if executor_ids is None:
        executor_ids = ("builtin", *(k for k in EXTERNAL_AGENTS if find_external_agent(k)))
    choices = []
    if "builtin" in executor_ids:
        choices.append("'builtin' for app tools, simple file work and lookups")
    for kind, spec in EXTERNAL_AGENTS.items():
        if kind in executor_ids:
            choices.append(f"'{kind}' ({spec.name}) with {spec.gate} checks")
    if not choices:
        return _REQUEST_AGENT + " No executor was verified at startup. Report unavailable choices."
    return _REQUEST_AGENT + " Leave executor empty unless the user explicitly names one. The host applies their preferred executor or checks usage, subscription and task fit. Choices: " + ", ".join(choices) + (
        ". External programs use their own accounts and can handle multi-file coding tasks. "
        "Their sign-in is unverified. They only receive the host plan tool. "
        "Honor a named executor and report any mismatch without switching. "
        "Only builtin can provide 'app_tools' for Shinsekai operations or 'native_checks' "
        "for a host check on every native tool call. Set requires accordingly or leave it empty."
    )


_CANCEL_AGENT_TASK = (
    "Stop a job you handed to the assistant (the taskId request_agent returned) when the "
    "user no longer wants it. This cancels the background work itself; it is not for "
    "interrupting or skipping what you are saying. A finished job cannot be cancelled."
)
_ANSWER_AGENT_QUESTION = (
    "Pass the user's answer to a question the assistant asked about a job (taskId and "
    "questionId exactly as they were reported to you). Use the user's own words and never "
    "invent an answer. Approvals (permission to read, change or run something) cannot be "
    "given here: tell the user to approve or decline on the task card."
)


def _clip(text: str, limit: int) -> str:
    text = " ".join(str(text or "").split())
    return text if len(text) <= limit else text[: limit - 3] + "..."


def _user_words(message: Mapping[str, Any]) -> str:
    for key in ("input_text", "display_content", "content"):
        value = message.get(key)
        if isinstance(value, str) and value.strip():
            return value
    return ""


def last_user_words(messages: Sequence[Mapping[str, Any]]) -> str:
    """What the user last said in the chat, without task reports and injected context."""
    last = next(
        (
            message
            for message in reversed(messages)
            if isinstance(message, Mapping) and is_real_user_turn_message(message)
        ),
        None,
    )
    return _clip(_user_words(last), _UTTERANCE_CHARS) if last is not None else ""


def delegation_context(
    messages: Sequence[Mapping[str, Any]],
    *,
    user_display_name: str = DEFAULT_USER_DISPLAY_NAME,
    recent: int = RECENT_DIALOGUE_LINES,
) -> tuple[tuple[AgentTextContext, ...], str | None]:
    """The user's last words and the latest dialogue lines, plus the user turn's ID.

    Only real user turns and the role's spoken lines count: task reports,
    summaries, tool and system messages are skipped.
    """
    dialogue = [
        message
        for message in messages
        if isinstance(message, Mapping)
        and (message.get("role") == "assistant" or is_real_user_turn_message(message))
    ]
    last_user = next(
        (message for message in reversed(dialogue) if message.get("role") == "user"), None
    )
    context: list[AgentTextContext] = []
    turn_id = None
    if last_user is not None:
        words = _clip(_user_words(last_user), _UTTERANCE_CHARS)
        raw_turn = last_user.get(CHAT_TURN_ID)
        turn_id = raw_turn if isinstance(raw_turn, str) and raw_turn.strip() else None
        if words:
            context.append(
                AgentTextContext(
                    source=AGENT_CONTEXT_USER_UTTERANCE,
                    text=words,
                    purpose="What the user last said, verbatim.",
                )
            )
    # A stored user message may carry injected context; keep what the user said.
    spoken = [
        {"role": "user", "content": _user_words(message)} if message.get("role") == "user" else message
        for message in dialogue
    ]
    turns = chat_history_to_turns(spoken, user_display_name=user_display_name)
    lines = [
        f"{turn['speaker']}: {_clip(turn['content'], _LINE_CHARS)}"
        for turn in turns[-recent:]
        if turn["content"].strip()
    ]
    if lines:
        context.append(
            AgentTextContext(
                source=AGENT_CONTEXT_RECENT_DIALOGUE,
                text="\n".join(lines),
                purpose="The latest lines of the conversation, oldest first.",
            )
        )
    return tuple(context), turn_id


def _failure(error: AgentRequestError) -> dict[str, Any]:
    return {"ok": False, "errorCode": error.error.code, "error": error.error.message}


class AgentDelegationTools:
    """The three delegation tools of one chat, bound to its requester."""

    def __init__(
        self,
        requester: AgentRequester,
        *,
        history: HistorySource | None = None,
        user_display_name: Callable[[], str] | None = None,
        locale: Callable[[], str] | None = None,
    ) -> None:
        self._requester = requester
        self._locale = locale
        self._history = history
        self._user_display_name = user_display_name

    def _context(self) -> tuple[tuple[AgentTextContext, ...], str | None]:
        if self._history is None:
            return (), None
        name = self._user_display_name() if self._user_display_name else ""
        return delegation_context(
            list(self._history()), user_display_name=name or DEFAULT_USER_DISPLAY_NAME
        )

    def _refused(self, error: AgentRequestError, *, continuing: bool = False) -> dict[str, Any]:
        """The job was not taken: what went wrong and what to tell the user now."""
        reason = error.error.details.get("reason")
        # A continuation keeps its executor, so picking another one cannot help here.
        if continuing and (reason == "executor_unknown" or reason not in AGENT_REFUSED_SPECS):
            reason = "continuation_unavailable"
        spec = AGENT_REFUSED_SPECS.get(reason, AGENT_REFUSED_OTHER_SPEC)
        context = TemplateContext(locale=self._locale()) if self._locale else TemplateContext()
        return {**_failure(error), "note": spec.render_system(context)}

    def request_agent(
        self, task: str, effort: str = "heavy", executor: str = "", requires: str = "",
        continue_from: str = "", project_dir: str = "",
    ) -> dict[str, Any]:
        if effort not in ("light", "heavy"):
            return {"ok": False, "error": "effort must be 'light' or 'heavy'"}
        executor = str(executor or "").strip().casefold()
        if executor:
            try:
                require_executor(executor)
            except AgentRequestError as error:
                return self._refused(error)
        if requires not in ("", "app_tools", "native_checks"):
            return {"ok": False, "error": "requires must be empty, app_tools or native_checks"}
        context, turn_id = self._context()
        try:
            request = AgentDelegationRequest(
                task=str(task or "").strip(),
                effort=effort,
                executor=executor or None,
                requires=requires or None,
                continue_from=continue_from or None,
                project_dir=project_dir or None,
                request_id=f"rq_{uuid.uuid4().hex}",
                source_turn_id=turn_id,
                context=context,
            )
        except ValueError:
            return {"ok": False, "error": "Check task (1–4000 characters), continue_from and project_dir"}
        try:
            receipt = self._requester.request_agent(request)
        except AgentRequestError as error:
            return self._refused(error, continuing=bool(request.continue_from))
        return {
            "ok": True,
            "taskId": receipt.task_id,
            "status": receipt.status.value,
            "note": "The assistant is working on it in the background; you will be told how it went.",
        }

    def cancel_agent_task(self, task_id: str) -> dict[str, Any]:
        try:
            task = self._requester.cancel_agent_task(str(task_id or "").strip())
        except AgentRequestError as error:
            return _failure(error)
        return {"ok": True, "taskId": task.task_id, "status": task.status.value}

    def answer_agent_question(self, task_id: str, question_id: str, answer: str) -> dict[str, Any]:
        try:
            task = self._requester.answer_agent_question(
                str(task_id or "").strip(), str(question_id or "").strip(), str(answer or "")
            )
        except AgentRequestError as error:
            return _failure(error)
        return {"ok": True, "taskId": task.task_id, "status": task.status.value}


def register_agent_tools(
    tool_manager: Any,
    requester: AgentRequester | None,
    *,
    history: HistorySource | None = None,
    executor_ids: Sequence[str] | None = None,
    user_display_name: Callable[[], str] | None = None,
    locale: Callable[[], str] | None = None,
) -> bool:
    """Offer the delegation tools only with a real requester; otherwise withdraw them."""
    if requester is None or isinstance(requester, NullAgentRequester):
        for name in AGENT_TOOL_NAMES:
            tool_manager.unregister_function(name)
        return False
    tools = AgentDelegationTools(
        requester, history=history, user_display_name=user_display_name, locale=locale
    )
    for function, description in (
        (tools.request_agent, _request_agent_description(executor_ids)),
        (tools.cancel_agent_task, _CANCEL_AGENT_TASK),
        (tools.answer_agent_question, _ANSWER_AGENT_QUESTION),
    ):
        name = function.__name__
        tool_manager.register_function(
            function,
            name=name,
            description=description,
            group=AGENT_TOOL_GROUP,
            effects=AGENT_DELEGATION_TOOL_EFFECTS[name],
        )
    return True


__all__ = [
    "AGENT_DELEGATION_TOOL_EFFECTS",
    "AGENT_TOOL_NAMES",
    "AgentDelegationTools",
    "delegation_context",
    "register_agent_tools",
]
