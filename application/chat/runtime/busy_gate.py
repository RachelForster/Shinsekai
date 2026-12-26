"""Hold back plugin prompts (heartbeats, proactive chatter) while this computer shows the user is busy."""

from __future__ import annotations

from collections.abc import Callable
import threading
import time

from application.perception.user_busy import UserBusyProbe, create_user_busy_probe
from sdk.logging import get_logger
from sdk.messages import PLUGIN_PROMPT_SOURCE

logger = get_logger(__name__)

REUSE_SEC = 2.0
"""How long one look at the computer stays fresh. An older one still answers while the next look runs."""

Refresh = Callable[[Callable[[], None]], None]
"""Runs a look away from the caller's thread."""


def run_in_background(look: Callable[[], None]) -> None:
    """The default ``refresh``: a short-lived daemon thread per look."""
    threading.Thread(target=look, name="busy-user-gate", daemon=True).start()


class BusyUserGate:
    """``gate(source)``: may optional chatter of ``source`` speak now?

    Only plugin prompts are held back. Comments on a shared screen are something the user switched
    on for the very moment they are busy with that screen.

    The gate is asked under the turn service's lock, and a look may go through every process on the
    computer, so it never looks on the caller's thread: it answers from the last look and, when that
    one is stale, has ``refresh`` run the next (one at a time). The first look starts with the gate;
    until it is done the user is not busy.
    """

    def __init__(
        self,
        probe: UserBusyProbe | None = None,
        *,
        clock: Callable[[], float] = time.monotonic,
        refresh: Refresh = run_in_background,
    ) -> None:
        self._probe = probe or create_user_busy_probe()
        self._clock = clock
        self._refresh = refresh
        self._lock = threading.Lock()
        self._seen: tuple[float, str] | None = None
        self._reported = False  # a prompt held back by ``_seen`` was logged
        self._looking = False
        self._look_if_stale()

    def __call__(self, source: object) -> bool:
        if source != PLUGIN_PROMPT_SOURCE:
            return True
        self._look_if_stale()
        with self._lock:
            reason = self._seen[1] if self._seen else ""
            report = bool(reason) and not self._reported
            if report:
                self._reported = True
        if report:
            logger.info(
                "Plugin prompt held back: the user is busy",
                extra={"event": "chat.turn.user_busy", "reason": reason},
            )
        return not reason

    def _look_if_stale(self) -> None:
        with self._lock:
            if self._looking or (self._seen is not None and self._clock() - self._seen[0] <= REUSE_SEC):
                return
            self._looking = True
        try:
            self._refresh(self._look)
        except Exception:  # noqa: BLE001 - the next call tries again
            logger.warning("Busy check could not be started", exc_info=True)
            with self._lock:
                self._looking = False

    def _look(self) -> None:
        checked_at, reason = self._clock(), ""
        try:
            reason = self._probe.busy_reason()
        except Exception:  # noqa: BLE001 - an unreadable computer must not silence her
            logger.warning("Busy check failed; the user counts as not busy", exc_info=True)
        finally:
            with self._lock:
                self._seen, self._reported, self._looking = (checked_at, reason), False, False


__all__ = ["BusyUserGate", "REUSE_SEC", "Refresh", "run_in_background"]
