"""Plans and quotas of the installed assistants, for the settings page and the chat stage.

Asking the programs takes many seconds, so nobody waits for it: every call answers at once
with what was last found, and the work it causes goes on in the background.
"""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable
from dataclasses import replace
from functools import lru_cache

from core.agent.subscriptions import SUBSCRIPTION_KINDS, SignIns, Subscription, query_subscription, sign_out

logger = logging.getLogger(__name__)

FRESH_SECONDS = 300


class SubscriptionBoard:
    """What each program said last. Asking twice while a program is still being asked starts nothing new."""

    def __init__(
        self,
        query: Callable[[str], Subscription] = query_subscription,
        sign_ins: SignIns | None = None,
        leave: Callable[[str], str] = sign_out,
        kinds: tuple[str, ...] = SUBSCRIPTION_KINDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._query = query
        self._sign_ins = sign_ins or SignIns()
        self._leave = leave
        self._clock = clock
        self._lock = threading.Lock()
        self._found = {kind: Subscription(kind, checked_at=0) for kind in kinds}
        self._checked: dict[str, float] = {}
        self._checking: set[str] = set()
        self._signing_in: set[str] = set()
        self._account_problem: dict[str, str] = {}

    @property
    def kinds(self) -> tuple[str, ...]:
        return tuple(self._found)

    def read(self, *, refresh: str | None = None) -> dict:
        """Everything known now; ``refresh`` names a program to ask again at once, or is ``"all"``."""
        with self._lock:
            now = self._clock()
            for kind in self._found:
                due = now - self._checked.get(kind, float("-inf")) >= FRESH_SECONDS
                if due or refresh in (kind, "all"):
                    self._start(self._checking, self._check, kind)
            return self._wire()

    def sign_in(self, kind: str) -> dict:
        """Open the program's own sign-in on this computer's screen."""
        with self._lock:
            self._start(self._signing_in, self._sign_in, kind)
            return self._wire()

    def sign_out(self, kind: str) -> dict:
        with self._lock:
            self._start(self._checking, self._sign_out, kind)
            return self._wire()

    def _start(self, running: set[str], work: Callable[[str], None], kind: str) -> None:
        if kind not in running:
            running.add(kind)
            threading.Thread(target=work, args=(kind,), name=f"subscription-{kind}", daemon=True).start()

    def _wire(self) -> dict:
        return {
            "subscriptions": [
                {
                    **found.to_wire(),
                    "checking": kind in self._checking,
                    "signingIn": kind in self._signing_in,
                    "accountProblem": self._account_problem.get(kind, ""),
                }
                for kind, found in self._found.items()
            ]
        }

    def _check(self, kind: str) -> None:
        try:
            found = self._query(kind)
        except Exception:
            logger.exception("Could not read the plan of %s", kind)
            found = replace(self._found[kind], installed=True, problem="failed", checked_at=int(time.time()))
        if found.login in ("yes", "api"):
            self._sign_ins.finish(kind)
        with self._lock:
            self._checking.discard(kind)
            self._checked[kind] = self._clock()
            self._found[kind] = found

    def _sign_in(self, kind: str) -> None:
        result = "failed"
        try:
            result = self._sign_ins.run(kind)
        finally:
            with self._lock:
                self._account_problem[kind] = "" if result in ("done", "timeout") else "signIn"
            # Not left to a check that is already running: it may have begun before the user signed in.
            self._check(kind)
            with self._lock:
                self._signing_in.discard(kind)

    def _sign_out(self, kind: str) -> None:
        result = "failed"
        try:
            result = self._leave(kind)
        finally:
            with self._lock:
                self._account_problem[kind] = "" if result == "done" else "signOut"
            self._check(kind)


@lru_cache(maxsize=1)
def subscription_board() -> SubscriptionBoard:
    """The programs belong to the computer, so one board serves every chat and every connected phone."""
    return SubscriptionBoard()


__all__ = ["SubscriptionBoard", "subscription_board"]
