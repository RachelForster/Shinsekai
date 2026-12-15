"""Requests to the stage director's own model, shared by the director's two tasks.

The director writes the per-line stage cues (``stage_cues``) and the CG image prompts
(``cg_prompt_director``). Each task sends one small non-streaming JSON request at a time on the
``stage_cues`` model through a ``DirectorRequests`` of its own, so each has its own adapter and a
timed-out request of one never cancels the other's. What a task asks and how it reads the answer
stay with the task.

:meth:`DirectorRequests.ask` is the single way in. It finds the adapter, sends the request on a
daemon thread, waits at most ``timeout`` seconds, logs the call timed with its outcome and cancels
the adapter's request when it gives up. It does not raise for the model's sake: no model, a failed
request and a timeout all come back as a :class:`DirectorAnswer` whose ``outcome`` says which.

The adapter is never the main chat's own. Only one that was really built is kept, until the
route changes (provider, model, key, URL, tier: everything it is built from). A build that gives
no adapter or raises is not remembered as "no model": the route rests for ``ADAPTER_RETRY_SEC``
and is built again on the first request after that, and a changed route is built at once.

A caller's cancel token (``ask(cancel=...)``, by default the one of the dialog item being prepared,
see ``application.runtime.turn_cancel``) is checked before the request is sent, while its answer is
awaited (``_wait``) and once it came back: a cancelled request is given up like a timed-out one
(``_give_up``), and an answer that comes back after the cancel is discarded. Neither counts for the
breaker (:attr:`DirectorAnswer.timed`).

At most ``max_in_flight`` requests of one task are in flight at once, the ones given up included
(their thread runs until the adapter returns): past that the request is not sent (``busy``).
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
import threading
import time
from typing import Any

from application.chat.runtime.feature_llm_adapters import create_isolated_feature_llm_adapter
from application.runtime.turn_cancel import CancelToken, current_cancel_token
from application.runtime.turn_latency import counted, log_timed_call
from config.providers.llm_features import resolve_feature_llm_factory_kwargs
from sdk.adapters.usage import label_usage
from sdk.logging import get_logger

logger = get_logger(__name__)

ANSWERED = "ok"
FAILED = "error"
TIMED_OUT = "timeout"
NO_MODEL = "no_model"
CANCELLED = "cancelled"
BUSY = "busy"

ADAPTER_RETRY_SEC = 30.0
"""How long a route whose adapter could not be built rests before it is built again."""
MAX_IN_FLIGHT = 4
"""Requests of one task in flight at once, the ones given up included.

Room for the stage cues breaker's three timed-out requests and its probe after the rest; what
fills it beyond that are requests given up for a cancel, which the breaker does not count.
"""

AdapterFactory = Callable[[Any], Any | None]
"""``factory(config) -> adapter`` for the director's model, ``None`` when it cannot be built."""
Prompts = Callable[[], tuple[str, str]]
"""``prompts() -> (system, user)``; called only when a request is really sent."""


@dataclass(frozen=True, slots=True)
class DirectorAnswer:
    """How one request ended, and the answer's text when it came back in time."""

    outcome: str
    """``ok``, ``error``, ``timeout``, ``no_model``, ``cancelled`` or ``busy``."""
    text: str = ""

    @property
    def sent(self) -> bool:
        """Whether a request went out at all."""
        return self.outcome not in {NO_MODEL, BUSY}

    @property
    def timed(self) -> bool:
        """Whether it tells how the model is doing: it went out and was not cancelled."""
        return self.outcome in {ANSWERED, FAILED, TIMED_OUT}


@dataclass(slots=True)
class _Pending:
    """One request in flight: filled in by the request thread."""

    done: threading.Event = field(default_factory=threading.Event)
    text: str = ""
    error: BaseException | None = None


def _response_text(llm: Any, response: Any) -> str:
    if isinstance(response, str):
        return response
    decode = getattr(llm, "decode_response", None)
    if callable(decode):
        content = decode(response).content
        if isinstance(content, str):
            return content
    return ""


class DirectorRequests:
    """One director task's model and the requests sent to it; one per task instance."""

    def __init__(
        self,
        *,
        name: str,
        feature: str,
        call_event: str,
        timeout: float,
        adapter_factory: AdapterFactory | None = None,
        retry_after_sec: float = ADAPTER_RETRY_SEC,
        clock: Callable[[], float] = time.monotonic,
        max_in_flight: int = MAX_IN_FLIGHT,
    ) -> None:
        """``name`` prefixes the task's log events; ``feature`` is the LLM slot it runs on.

        ``call_event`` is the timed-call event of each request; ``clock`` times the requests and
        the rest after a failed build.
        """
        self.name = name
        self._feature = feature
        self._call_event = call_event
        self.timeout = float(timeout)
        self._adapter_factory = adapter_factory or (
            lambda config: create_isolated_feature_llm_adapter(config, feature)
        )
        self._retry_after = float(retry_after_sec)
        self._clock = clock
        self._lock = threading.Lock()
        self._route: str | None = None
        """The route of ``_llm``, or of the last failed build while it rests."""
        self._llm: Any = None
        self._retry_at = 0.0
        self._in_flight = threading.BoundedSemaphore(max(1, int(max_in_flight)))

    def ask(self, config: Any, prompts: Prompts, *, cancel: CancelToken | None = None) -> DirectorAnswer:
        """Send the request ``prompts()`` makes on the model ``config`` routes to, and wait for it.

        ``cancel`` defaults to the cancellation of the dialog item being prepared.
        """
        cancel = cancel or current_cancel_token()
        if cancel.is_set():
            return self._cancelled("before_send")
        llm = self._adapter(config)
        if llm is None:
            return DirectorAnswer(NO_MODEL)
        system, user = prompts()
        if cancel.is_set():
            return self._cancelled("before_send")
        if not self._in_flight.acquire(blocking=False):
            logger.warning(
                "The director's %s has too many requests in flight; this one is not sent",
                self.name,
                extra=counted(f"{self.name}.busy"),
            )
            return DirectorAnswer(BUSY)
        return self._send(llm, system, user, cancel)

    def _cancelled(self, stage: str) -> DirectorAnswer:
        logger.info(
            "The director's %s request was cancelled; its answer is not used",
            self.name,
            extra={"event": f"{self.name}.cancelled", "stage": stage},
        )
        return DirectorAnswer(CANCELLED)

    def _adapter(self, config: Any) -> Any:
        """The task's model: the one built for this route, or a new build when that is due."""
        kwargs = resolve_feature_llm_factory_kwargs(config, self._feature) or {}
        route = repr(sorted(kwargs.items()))
        with self._lock:
            if route == self._route and (self._llm is not None or self._clock() < self._retry_at):
                return self._llm
            llm = self._build(config)
            self._route, self._llm = route, llm
            if llm is not None:
                label_usage(llm, self._feature)
                return llm
            self._retry_at = self._clock() + self._retry_after
        logger.warning(
            "No model for the director's %s; it goes without the director and tries again in %.0f s",
            self.name,
            self._retry_after,
            extra={"event": f"{self.name}.no_model", "retry_after_sec": self._retry_after},
        )
        return None

    def _build(self, config: Any) -> Any:
        try:
            return self._adapter_factory(config)
        except Exception:  # noqa: BLE001 - a failed build rests like a missing model
            logger.warning(
                "Building the director's %s model failed",
                self.name,
                exc_info=True,
                extra={"event": f"{self.name}.build_failed"},
            )
            return None

    def _send(self, llm: Any, system: str, user: str, cancel: CancelToken) -> DirectorAnswer:
        """Send on a thread of its own, which holds one of ``_in_flight`` until the adapter returns."""
        pending = _Pending()

        def work() -> None:
            try:
                response = llm.chat(
                    [{"role": "system", "content": system}, {"role": "user", "content": user}],
                    stream=False,
                    response_format={"type": "json_object"},
                )
                pending.text = _response_text(llm, response)
            except Exception as exc:  # noqa: BLE001 - any failure leaves the task's own fallback
                pending.error = exc
            finally:
                self._in_flight.release()
                pending.done.set()

        started = self._clock()
        try:
            threading.Thread(target=work, name=self.name.replace("_", "-"), daemon=True).start()
        except BaseException:
            self._in_flight.release()
            raise
        finished = self._wait(pending, cancel)
        if finished is None or cancel.is_set():  # cancelled while waiting, or it came back too late
            log_timed_call(self._call_event, self._clock() - started, outcome=CANCELLED)
            if finished is None:
                self._give_up(llm)
            return self._cancelled("waiting" if finished is None else "answered")
        outcome = TIMED_OUT if not finished else FAILED if pending.error is not None else ANSWERED
        log_timed_call(self._call_event, self._clock() - started, outcome=outcome)
        if outcome == TIMED_OUT:
            self._give_up(llm)
            logger.warning(
                "The director's %s request timed out; its answer is not used",
                self.name,
                extra={"event": f"{self.name}.timeout", "timeout_sec": self.timeout},
            )
            return DirectorAnswer(TIMED_OUT)
        if outcome == FAILED:
            logger.warning(
                "The director's %s request failed; its answer is not used",
                self.name,
                extra={"event": f"{self.name}.request_failed", "error_type": type(pending.error).__name__},
            )
            return DirectorAnswer(FAILED)
        return DirectorAnswer(ANSWERED, pending.text)

    def _wait(self, pending: _Pending, cancel: CancelToken) -> bool | None:
        """Wait for the answer: ``False`` when it timed out, ``None`` when cancelled first."""
        return cancel.wait(pending.done, self.timeout)

    @staticmethod
    def _give_up(llm: Any) -> None:
        """Stop waiting for a request: cancel what the adapter is sending (best effort)."""
        try:
            llm.cancel()
        except Exception:  # noqa: BLE001 - best effort
            pass


__all__ = [
    "ADAPTER_RETRY_SEC",
    "ANSWERED",
    "BUSY",
    "CANCELLED",
    "FAILED",
    "MAX_IN_FLIGHT",
    "NO_MODEL",
    "TIMED_OUT",
    "AdapterFactory",
    "DirectorAnswer",
    "DirectorRequests",
    "Prompts",
]
