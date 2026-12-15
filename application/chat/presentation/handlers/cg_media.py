"""CG dialog items: an event illustration made from the reply's text.

Two paths, chosen per item:

* The stage director is off (``ApiConfig.stage_director_enabled``), or the item is a Novel
  Theater script line: exactly as before. The reply's text is the image prompt and the media
  pipeline waits for the picture.
* The director is on: the reply's text describes the picture. The item is handed to a background
  job and the handler returns at once, so the following lines are voiced and played while the
  picture is made. The job asks the director for the image prompt (falling back to the
  description), makes the picture and shows it, also when the user interrupted or a newer turn
  began meanwhile (a slow picture still arrives). Its output is not bound to the turn
  (``PresentationMessage.session_epoch``), so neither an interrupt nor the media stage's turn
  cancellation drops it. It is dropped when the session was closed, reverted, rerolled or cleared
  since the request (:class:`CgRequest`), or when the scheduler discarded its turn before the turn
  showed anything; the picture, its failure notices and its busy indicator go together. One
  picture is made at a time; a newer CG replaces one still waiting its turn.

Failures show the same structured notices on both paths (``chat.cg.*``).
"""

from __future__ import annotations

from collections.abc import Callable
import dataclasses
import itertools
import threading
from typing import Any

from application.chat.dialog_media.cg_prompt_director import CgPromptDirector
from application.chat.dialog_media.stage_director import stage_director_enabled
from application.chat.presentation.handlers.character_media import (
    _hide_media_busy,
    _post_media_busy,
    _resolve_app_runtime,
)
from application.runtime.context import app_runtime_scope, emit_presentation_message
from application.runtime.turn_cancel import CancelToken, cancel_scope
from application.runtime.turn_output import detached_queue
from core.messaging.dialog_tokens import match_cg_name
from i18n import tr as tr_i18n
from sdk.exception.types import AppError
from sdk.handlers import MessageHandler
from sdk.logging import get_logger
from sdk.logging.redaction import redact_text
from sdk.messages import LLMDialogMessage

logger = get_logger(__name__)

GENERATE_FAILED_TEXT = "Failed to generate CG. Check your T2I settings and network connection."


@dataclasses.dataclass(frozen=True)
class CgRequest:
    """One background picture: its number, its turn and the session epoch it was asked in.

    The epoch (``ChatTurnService.epoch``) moves on with close, revert, reroll and clear, so it
    stands for the session generation, the active branch and the history revision at once.
    """

    number: int
    turn: Any = None
    turn_id: int | None = None
    session_epoch: int | None = None
    epoch_reader: Callable[[], int] | None = dataclasses.field(default=None, compare=False, repr=False)

    def output_fields(self) -> dict[str, Any]:
        """What its presentation messages carry so they outlive the turn (see the module doc)."""
        return {"turn_id": self.turn_id, "session_epoch": self.session_epoch}

    def still_wanted(self) -> bool:
        """The session was not closed, reverted or cleared, and the scheduler kept its turn.

        Interrupted and superseded turns keep their picture; only a turn the scheduler discarded
        before it showed anything (``TurnHandle.discarded``) drops it.
        """
        if self.epoch_reader is not None and self.epoch_reader() != self.session_epoch:
            return False
        discarded = getattr(self.turn, "discarded", None)
        return discarded is None or not discarded.is_set()


def _log_dropped(stage: str) -> None:
    logger.info(
        "CG dropped: its session moved on or its turn was discarded (%s)",
        stage,
        extra={"event": "cg.stale_dropped", "stage": stage},
    )


def _emit_notice(text: str, message_key: str, **fields: Any) -> None:
    emit_presentation_message(
        "SYSTEM",
        text,
        "-1",
        "",
        is_system_message=True,
        message_key=message_key,
        record_history=False,
        **fields,
    )


def generate_cg(
    runtime: Any,
    msg: LLMDialogMessage,
    prompt: str,
    *,
    deliver: Callable[[], bool] | None = None,
    output: dict[str, Any] | None = None,
) -> None:
    """Make the picture for ``msg`` from ``prompt`` and show it, or show why it failed.

    ``deliver()`` is asked right before anything is shown; ``False`` drops the outcome.
    ``output`` goes to every message shown (``CgRequest.output_fields``).
    """
    extra = dict(output or {})

    def wanted() -> bool:
        if deliver is None or deliver():
            return True
        _log_dropped("generated")
        return False

    t2i_manager = getattr(runtime, "t2i_manager", None)
    if t2i_manager is None:
        logger.warning(
            "CG generation skipped: T2I manager unavailable",
            extra={"event": "cg.unavailable"},
        )
        if wanted():
            _emit_notice(
                "Image generation (T2I) is unavailable. Check your API settings; skipped CG generation.",
                "chat.cg.unavailable",
                **extra,
            )
        return
    try:
        cg_path = t2i_manager.t2i(prompt=prompt, prompt_processor=None)
    except AppError as exc:
        logger.warning(
            "CG generation failed",
            extra={"event": "cg.generate_failed", "error_code": exc.error_code},
        )
        fallback_detail = redact_text(str(exc)).strip()
        fallback_text = (
            f"Failed to generate CG: {fallback_detail}"
            if fallback_detail and fallback_detail != exc.error_code
            else GENERATE_FAILED_TEXT
        )
        if wanted():
            _emit_notice(
                fallback_text,
                "chat.cg.generateFailedDetail",
                error_code=exc.error_code,
                error_params=dict(exc.error_params),
                **extra,
            )
        return
    except Exception as exc:
        logger.warning(
            "CG generation failed",
            extra={
                "event": "cg.generate_failed",
                "error_type": type(exc).__name__,
                "detail": redact_text(str(exc))[:160],
            },
        )
        if wanted():
            _emit_notice(GENERATE_FAILED_TEXT, "chat.cg.generateFailed", **extra)
        return
    if not cg_path:
        logger.warning(
            "CG generation returned no image path",
            extra={"event": "cg.empty_result"},
        )
        if wanted():
            _emit_notice(GENERATE_FAILED_TEXT, "chat.cg.generateFailed", **extra)
        return
    if wanted():
        emit_presentation_message(msg.name, msg.text, "-1", cg_path, is_system_message=True, **extra)


class BackgroundCgJobs:
    """Runs one CG job at a time on a background thread; a newer job replaces one still waiting."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._waiting: Callable[[], None] | None = None
        self._running = False
        self._idle = threading.Event()
        self._idle.set()

    def submit(self, job: Callable[[], None]) -> None:
        with self._lock:
            replaced = self._waiting is not None
            self._waiting = job
            self._idle.clear()
            start = not self._running
            self._running = True
        if replaced:
            logger.info("A newer CG replaced one still waiting", extra={"event": "cg.superseded"})
        if start:
            threading.Thread(target=self._drain, name="cg-generation", daemon=True).start()

    def wait_idle(self, timeout: float | None = None) -> bool:
        """Wait until no job runs or waits; ``False`` on timeout."""
        return self._idle.wait(timeout)

    def _drain(self) -> None:
        while True:
            with self._lock:
                job, self._waiting = self._waiting, None
                if job is None:
                    self._running = False
                    self._idle.set()
                    return
            try:
                job()
            except Exception:
                logger.exception("CG job failed", extra={"event": "cg.job_failed"})


class CgMediaHandler(MessageHandler):
    def __init__(
        self,
        prompt_director: CgPromptDirector | None = None,
        *,
        jobs: BackgroundCgJobs | None = None,
    ) -> None:
        self.prompt_director = prompt_director or CgPromptDirector()
        self.jobs = jobs or BackgroundCgJobs()
        self._numbers = itertools.count(1)

    def can_handle(self, msg: LLMDialogMessage) -> bool:
        return match_cg_name(msg.name)

    def handle(self, msg: LLMDialogMessage) -> None:
        runtime = _resolve_app_runtime()
        if (
            msg.scripted
            or getattr(runtime, "t2i_manager", None) is None
            or not stage_director_enabled(getattr(runtime, "config", None))
        ):
            # As before the director wrote CG prompts: the reply's text is the prompt, and we wait.
            _post_media_busy(tr_i18n("desktop.tts_busy_cg"), kind="media")
            try:
                generate_cg(runtime, msg, msg.text)
            finally:
                _hide_media_busy()
            return
        service = getattr(runtime, "chat_turn_service", None)
        turn = service.current_turn() if service is not None else None
        if turn is not None and msg.turn_id is not None and msg.turn_id != turn.id:
            turn = None  # an older turn's picture: nothing left to check, it is still shown
        epoch = getattr(getattr(service, "epoch", None), "current", None)
        request = CgRequest(
            number=next(self._numbers),
            turn=turn,
            turn_id=msg.turn_id,
            session_epoch=epoch() if callable(epoch) else None,
            epoch_reader=epoch if callable(epoch) else None,
        )
        # Not through the media stage's turn-bound queue: that one drops output once the turn
        # is interrupted, and this picture is still wanted then.
        queue = getattr(runtime, "presentation_queue", None)
        if dataclasses.is_dataclass(runtime) and detached_queue(queue) is not queue:
            runtime = dataclasses.replace(runtime, presentation_queue=detached_queue(queue))
        self.jobs.submit(lambda: self._run(runtime, msg, request))

    def wait_idle(self, timeout: float | None = None) -> bool:
        """Wait until no CG is being made or waiting; ``False`` on timeout."""
        return self.jobs.wait_idle(timeout)

    def _run(self, runtime: Any, msg: LLMDialogMessage, request: CgRequest) -> None:
        current = request.still_wanted
        # The director's prompt request ends with the session state, not with the turn.
        with app_runtime_scope(runtime), cancel_scope(CancelToken(check=lambda: not current())):
            if not current():
                _log_dropped("queued")
                return
            _post_media_busy(tr_i18n("desktop.tts_busy_cg"), kind="media")
            try:
                prompt = self.prompt_director.write_prompt(runtime, msg.text)
                if not current():
                    _log_dropped("prompted")
                    return
                generate_cg(runtime, msg, prompt, deliver=current, output=request.output_fields())
            finally:
                _hide_media_busy()


__all__ = ["BackgroundCgJobs", "CgMediaHandler", "CgRequest", "generate_cg"]
