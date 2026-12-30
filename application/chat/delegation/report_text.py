"""What the role is told about a delegated task: the report turn's text and the tasks block.

Pure functions over the delivery and task contracts. The wording lives in the session
prompt catalog; task text (request, result, question) only travels as JSON data.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any

from ai.llm.template.session import (
    AGENT_CONFIRM_PENDING_SPEC,
    AGENT_QUESTION_SPEC,
    AGENT_REPORT_LONG_SPEC,
    AGENT_REPORT_SHORT_SPEC,
    MAX_TASKS_IN_CONTEXT,
    AgentReportPromptContext,
)
from sdk.agent import AgentDelegatedTask, AgentDelivery, AgentTaskCompletion
from sdk.messages import AGENT_QUESTION_SOURCE, AGENT_REPORT_SOURCE

SHORT_RESULT_MAX_CHARS = 200
"""A result told in a sentence or two: at most this long, one paragraph and no files."""
_REQUEST_CHARS = 600
_SUMMARY_CHARS = 4000
_BOARD_REQUEST_CHARS = 160
_BOARD_RESULT_CHARS = 160

TURN_SOURCE_BY_KIND = {
    "result": AGENT_REPORT_SOURCE,
    "question": AGENT_QUESTION_SOURCE,
    "confirmation": AGENT_QUESTION_SOURCE,
}


def is_short_result(text: str, *, files: int = 0) -> bool:
    """Short: at most 200 characters, a single paragraph (one non-empty line) and no files."""
    body = str(text or "").strip()
    lines = [line for line in body.splitlines() if line.strip()]
    return files == 0 and len(body) <= SHORT_RESULT_MAX_CHARS and len(lines) <= 1


def _clip(text: object, limit: int) -> str:
    value = str(text or "").strip()
    return value if len(value) <= limit else value[: limit - 1].rstrip() + "…"


def _one_line(text: object, limit: int) -> str:
    return _clip(" ".join(str(text or "").split()), limit)


def _outcome(completion: AgentTaskCompletion) -> tuple[str, int]:
    """The text a result report tells, and how many files the task produced."""
    result = completion.result
    if result is not None:
        return result.summary, len(result.artifacts)
    error = completion.error
    return (error.message if error is not None else ""), 0


def report_payload(delivery: AgentDelivery) -> dict[str, Any]:
    """The task data the role reads, keyed like the tools' ``taskId`` / ``questionId``."""
    payload: dict[str, Any] = {
        "taskId": delivery.root_task_id or delivery.task_id,
        "request": _clip(delivery.request_text, _REQUEST_CHARS),
    }
    completion = delivery.completion
    if delivery.kind == "result" and completion is not None:
        payload["status"] = completion.status.value
        result = completion.result
        if result is not None:
            payload["summary"] = _clip(result.summary, _SUMMARY_CHARS)
            if result.warnings:
                payload["warnings"] = [_one_line(item, _BOARD_RESULT_CHARS) for item in result.warnings]
            if result.artifacts:
                payload["artifacts"] = len(result.artifacts)
        if completion.error is not None:
            payload["error"] = _clip(completion.error.message, _SUMMARY_CHARS)
        return payload
    request = delivery.input_request
    if request is not None:
        payload["questionId"] = request.input_request_id
        payload["question"] = _clip(request.question, _SUMMARY_CHARS)
        if request.options:
            payload["options"] = [option.label for option in request.options]
    return payload


def report_turn_text(delivery: AgentDelivery, *, locale: str) -> str:
    """The synthetic prompt of the turn that tells the user about ``delivery``."""
    if delivery.kind == "question":
        spec = AGENT_QUESTION_SPEC
    elif delivery.kind == "confirmation":
        spec = AGENT_CONFIRM_PENDING_SPEC
    else:
        text, files = _outcome(delivery.completion) if delivery.completion else ("", 0)
        spec = AGENT_REPORT_SHORT_SPEC if is_short_result(text, files=files) else AGENT_REPORT_LONG_SPEC
    return spec.render_user(AgentReportPromptContext(payload=report_payload(delivery), locale=locale))


def task_board(tasks: Iterable[AgentDelegatedTask]) -> tuple[dict[str, Any], ...]:
    """The latest few delegated tasks for the ``[Shinsekai:tasks]`` block, oldest first."""
    ordered = sorted(tasks, key=lambda item: item.task.updated_at)[-MAX_TASKS_IN_CONTEXT:]
    board = []
    for item in ordered:
        task = item.task
        status = "waiting_input" if item.pending_input is not None else task.status.value
        entry: dict[str, Any] = {
            "taskId": task.root_task_id or task.task_id,
            "request": _one_line(task.input.text, _BOARD_REQUEST_CHARS),
            "status": status,
        }
        asked = item.pending_input
        if asked is not None and asked.kind == "question":
            entry["questionId"] = asked.input_request_id
            entry["question"] = _one_line(asked.question, _BOARD_RESULT_CHARS)
            if asked.options:
                entry["options"] = [option.label for option in asked.options]
        if task.result is not None:
            entry["result"] = _one_line(task.result.summary, _BOARD_RESULT_CHARS)
        elif task.error is not None:
            entry["result"] = _one_line(task.error.message, _BOARD_RESULT_CHARS)
        board.append(entry)
    return tuple(board)


__all__ = [
    "SHORT_RESULT_MAX_CHARS",
    "TURN_SOURCE_BY_KIND",
    "is_short_result",
    "report_payload",
    "report_turn_text",
    "task_board",
]
