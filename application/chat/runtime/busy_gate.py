"""Hold back plugin prompts (heartbeats, proactive chatter) while this computer shows the user is busy."""

from __future__ import annotations

from collections.abc import Callable
import time

from application.perception.user_busy import UserBusyProbe, create_user_busy_probe
from sdk.logging import get_logger
from sdk.messages import PLUGIN_PROMPT_SOURCE

logger = get_logger(__name__)

REUSE_SEC = 2.0
"""The gate is asked several times for one turn, under the turn service's lock: one look serves them all."""


class BusyUserGate:
    """``gate(source)``: may optional chatter of ``source`` speak now?

    Only plugin prompts are held back. Comments on a shared screen are something the user switched
    on for the very moment they are busy with that screen.
    """

    def __init__(
        self, probe: UserBusyProbe | None = None, *, clock: Callable[[], float] = time.monotonic
    ) -> None:
        self._probe = probe or create_user_busy_probe()
        self._clock = clock
        self._seen: tuple[float, str] | None = None

    def __call__(self, source: object) -> bool:
        if source != PLUGIN_PROMPT_SOURCE:
            return True
        now = self._clock()
        if self._seen is None or now - self._seen[0] > REUSE_SEC:
            self._seen = (now, self._probe.busy_reason())
            if self._seen[1]:
                logger.info(
                    "Plugin prompt held back: the user is busy",
                    extra={"event": "chat.turn.user_busy", "reason": self._seen[1]},
                )
        return not self._seen[1]


__all__ = ["BusyUserGate", "REUSE_SEC"]
