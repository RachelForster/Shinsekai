"""The busy gate answers at once from its last look and looks again away from the caller's thread."""

from __future__ import annotations

import logging
import threading
import time

import pytest

from application.chat.runtime import busy_gate
from application.chat.runtime.busy_gate import REUSE_SEC, BusyUserGate
from core.chat_history.models import PERCEPTION_SOURCE
from sdk.messages import PLUGIN_PROMPT_SOURCE, PLUGIN_REQUEST_SOURCE, USER_INPUT_SOURCE

pytestmark = pytest.mark.unit


class _Probe:
    def __init__(self, reason: str = "", *, release: threading.Event | None = None) -> None:
        self.reason, self.looks, self.threads, self.release = reason, 0, [], release

    def busy_reason(self) -> str:
        self.threads.append(threading.get_ident())
        if self.release is not None:
            assert self.release.wait(5)
        self.looks += 1
        if isinstance(self.reason, Exception):
            raise self.reason
        return self.reason


def _gate(probe: _Probe, now: list[float]) -> tuple[BusyUserGate, list]:
    looks: list = []
    return BusyUserGate(probe, clock=lambda: now[0], refresh=looks.append), looks


def test_the_gate_never_looks_on_the_callers_thread() -> None:
    probe = _Probe("microphone", release=threading.Event())
    gate = BusyUserGate(probe, clock=lambda: 0.0)

    started = time.monotonic()
    assert [gate(PLUGIN_PROMPT_SOURCE) for _ in range(3)] == [True] * 3  # no look done yet
    assert time.monotonic() - started < 1.0
    probe.release.set()
    deadline = time.monotonic() + 5
    while gate(PLUGIN_PROMPT_SOURCE) and time.monotonic() < deadline:
        time.sleep(0.01)

    assert gate(PLUGIN_PROMPT_SOURCE) is False
    assert probe.looks == 1 and threading.get_ident() not in probe.threads


def test_a_stale_look_still_answers_while_the_next_one_runs() -> None:
    now, probe = [0.0], _Probe("microphone")
    gate, looks = _gate(probe, now)
    assert len(looks) == 1 and probe.looks == 0  # the first look starts with the gate

    assert gate(PLUGIN_PROMPT_SOURCE) is True
    assert len(looks) == 1  # one look at a time
    looks.pop()()
    assert (gate(PLUGIN_PROMPT_SOURCE), gate(PLUGIN_PROMPT_SOURCE), looks) == (False, False, [])

    probe.reason, now[0] = "", REUSE_SEC + 1
    assert (gate(PLUGIN_PROMPT_SOURCE), gate(PLUGIN_PROMPT_SOURCE)) == (False, False)
    assert len(looks) == 1 and probe.looks == 1
    looks.pop()()
    assert gate(PLUGIN_PROMPT_SOURCE) is True
    assert probe.looks == 2 and looks == []


def test_other_sources_pass_without_a_look() -> None:
    now, probe = [0.0], _Probe("full_screen")
    gate, looks = _gate(probe, now)
    looks.pop()()
    now[0] = 100.0

    assert [gate(source) for source in (USER_INPUT_SOURCE, PERCEPTION_SOURCE, PLUGIN_REQUEST_SOURCE)] == [True] * 3
    assert looks == []


def test_each_busy_look_is_logged_once(caplog) -> None:
    caplog.set_level(logging.INFO, logger=busy_gate.__name__)
    now, probe = [0.0], _Probe("camera")
    gate, looks = _gate(probe, now)
    looks.pop()()

    def logged() -> list[str]:
        return [r.reason for r in caplog.records if getattr(r, "event", "") == "chat.turn.user_busy"]

    assert logged() == []  # nothing held back yet
    assert (gate(PLUGIN_PROMPT_SOURCE), gate(PLUGIN_PROMPT_SOURCE)) == (False, False)
    assert logged() == ["camera"]
    now[0] = REUSE_SEC + 1
    gate(PLUGIN_PROMPT_SOURCE)
    looks.pop()()
    assert gate(PLUGIN_PROMPT_SOURCE) is False
    assert logged() == ["camera", "camera"]


def test_a_failed_look_counts_as_not_busy_and_is_tried_again() -> None:
    now, probe = [0.0], _Probe(OSError("no access"))
    gate, looks = _gate(probe, now)
    looks.pop()()

    assert gate(PLUGIN_PROMPT_SOURCE) is True
    assert looks == []
    probe.reason, now[0] = "microphone", REUSE_SEC + 1
    gate(PLUGIN_PROMPT_SOURCE)
    looks.pop()()
    assert gate(PLUGIN_PROMPT_SOURCE) is False


def test_a_look_that_could_not_start_does_not_block_the_next() -> None:
    probe, attempts = _Probe("microphone"), []

    def refresh(look) -> None:
        attempts.append(look)
        if len(attempts) == 1:
            raise RuntimeError("can't start new thread")
        look()

    gate = BusyUserGate(probe, clock=lambda: 0.0, refresh=refresh)
    assert probe.looks == 0
    assert gate(PLUGIN_PROMPT_SOURCE) is False
    assert len(attempts) == 2 and probe.looks == 1
