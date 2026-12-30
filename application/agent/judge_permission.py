"""The 'auto' approval level's check: one small request to the fast model per step.

It runs on the model of the ``permission_check`` feature (the fast tier by default)
and answers allow or ask. No model, a failed or slow request and any answer
that is not a plain allow all mean: ask the user.
"""

from __future__ import annotations

import json
from typing import Any

from ai.llm.template.session.permission_check import PERMISSION_CHECK_SPEC, PermissionCheckPromptContext
from application.agent.apply_approval_level import ApprovalStep
from sdk.logging import get_logger
from sdk.logging.redaction import redact_text

logger = get_logger(__name__)

JUDGE_FEATURE = "permission_check"
JUDGE_TIMEOUT_SEC = 15.0
_REQUEST_CHARS = 4000


def allows(answer: str) -> bool:
    """Only ``{"verdict": "allow"}`` lets a step through, fenced or not."""
    start, end = answer.find("{"), answer.rfind("}")
    if start < 0 or end < start:
        return False
    try:
        data = json.loads(answer[start : end + 1])
    except ValueError:
        return False
    return isinstance(data, dict) and data.get("verdict") == "allow"


class FastModelJudge:
    """Judges steps with the model ``config_manager`` routes ``permission_check`` to."""

    def __init__(self, config_manager: Any, *, requests: Any = None) -> None:
        self._config_manager = config_manager
        self._requests = requests

    def _sender(self) -> Any:
        if self._requests is None:
            # Imported on first use: the package loads the whole media pipeline.
            from application.chat.dialog_media.director_requests import DirectorRequests

            self._requests = DirectorRequests(
                name="agent_permission_check",
                feature=JUDGE_FEATURE,
                call_event="agent_permission_check.call",
                timeout=JUDGE_TIMEOUT_SEC,
            )
        return self._requests

    def _prompts(self, step: ApprovalStep) -> tuple[str, str]:
        system = getattr(getattr(self._config_manager, "config", None), "system_config", None)
        context = PermissionCheckPromptContext(
            locale=getattr(system, "ui_language", None) or "zh_CN",
            # This model may be another provider than the chat's: pasted keys stay behind.
            request=redact_text(step.request)[:_REQUEST_CHARS],
            user_words=redact_text(step.user_words)[:_REQUEST_CHARS],
            step_json=step.as_json(),
        )
        return PERMISSION_CHECK_SPEC.render_system(context), PERMISSION_CHECK_SPEC.render_user(context)

    def __call__(self, step: ApprovalStep) -> bool:
        try:
            answer = self._sender().ask(self._config_manager, lambda: self._prompts(step))
        except Exception:  # noqa: BLE001 - the user decides instead
            logger.warning("The step check failed; the user is asked", exc_info=True)
            return False
        allowed = answer.outcome == "ok" and allows(answer.text)
        logger.info(
            "The fast model judged an assistant step",
            extra={
                "event": "agent.step_judged",
                "tool": str(step.details.get("tool", "")),
                "outcome": answer.outcome,
                "allowed": allowed,
            },
        )
        return allowed


__all__ = ["JUDGE_FEATURE", "FastModelJudge", "allows"]
