"""The board answers at once, checks in the background and never runs a program twice at a time."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable

import pytest

from application.agent.query_subscriptions import FRESH_SECONDS, SubscriptionBoard
from core.agent.subscriptions import Subscription


class Windows:
    """Stands in for the sign-in windows."""

    def __init__(self, result: str = "done") -> None:
        self.result = result
        self.closed = threading.Event()
        self.finished: list[str] = []

    def run(self, kind: str) -> str:
        assert self.closed.wait(5)
        return self.result

    def finish(self, kind: str) -> None:
        self.finished.append(kind)
        self.closed.set()


def settled(board: SubscriptionBoard, kind: str, done: Callable[[dict], bool] = lambda item: True) -> dict:
    for _ in range(500):
        item = next(item for item in board.read()["subscriptions"] if item["kind"] == kind)
        if not item["checking"] and not item["signingIn"] and done(item):
            return item
        time.sleep(0.01)
    raise AssertionError(f"still busy: {item}")


def test_answers_before_the_programs_do() -> None:
    go = threading.Event()
    asked: list[str] = []

    def query(kind: str) -> Subscription:
        asked.append(kind)
        assert go.wait(5)
        return Subscription(kind, installed=True, login="yes", plan="Pro")

    board = SubscriptionBoard(query, kinds=("claude", "codex"))
    first = board.read()["subscriptions"]
    assert [(item["kind"], item["checking"], item["checkedAt"]) for item in first] == [
        ("claude", True, 0),
        ("codex", True, 0),
    ]
    board.read(refresh="all")
    go.set()
    assert settled(board, "claude")["plan"] == "Pro"
    settled(board, "codex")
    assert sorted(asked) == ["claude", "codex"]


def test_asks_again_when_told_to_or_after_a_while() -> None:
    now = 0.0
    asked: list[str] = []

    def query(kind: str) -> Subscription:
        asked.append(kind)
        return Subscription(kind, installed=True)

    board = SubscriptionBoard(query, kinds=("claude", "codex"), clock=lambda: now)
    for kind in board.kinds:
        settled(board, kind)
    board.read()
    board.read(refresh="codex")
    settled(board, "codex")
    assert sorted(asked) == ["claude", "codex", "codex"]
    now = FRESH_SECONDS
    for kind in board.kinds:
        settled(board, kind)
    assert sorted(asked) == ["claude", "claude", "codex", "codex", "codex"]


def test_an_unexpected_error_keeps_what_was_known() -> None:
    answers = [Subscription("codex", installed=True, login="yes", plan="Plus")]
    board = SubscriptionBoard(lambda kind: answers.pop(), kinds=("codex",))
    assert settled(board, "codex")["problem"] == ""
    board.read(refresh="codex")
    item = settled(board, "codex")
    assert (item["plan"], item["problem"]) == ("Plus", "failed")


def test_a_check_closes_the_sign_in_window_once_signed_in() -> None:
    login = "no"
    windows = Windows()
    board = SubscriptionBoard(
        lambda kind: Subscription(kind, installed=True, login=login), sign_ins=windows, kinds=("claude",)
    )
    settled(board, "claude")
    assert board.sign_in("claude")["subscriptions"][0]["signingIn"]
    assert board.sign_in("claude")["subscriptions"][0]["signingIn"]
    login = "yes"
    board.read(refresh="claude")
    item = settled(board, "claude", lambda item: item["login"] == "yes")
    assert windows.finished
    assert item["accountProblem"] == ""


@pytest.mark.parametrize(("result", "problem"), [("done", ""), ("timeout", ""), ("missing", "signIn")])
def test_says_when_the_sign_in_did_not_open(result: str, problem: str) -> None:
    windows = Windows(result)
    board = SubscriptionBoard(
        lambda kind: Subscription(kind, installed=True, login="no"), sign_ins=windows, kinds=("claude",)
    )
    settled(board, "claude")
    board.sign_in("claude")
    windows.closed.set()
    assert settled(board, "claude")["accountProblem"] == problem


@pytest.mark.parametrize(("result", "problem"), [("done", ""), ("failed", "signOut")])
def test_signs_out_and_looks_again(result: str, problem: str) -> None:
    login = "yes"

    def leave(kind: str) -> str:
        nonlocal login
        login = "no" if result == "done" else login
        return result

    board = SubscriptionBoard(
        lambda kind: Subscription(kind, installed=True, login=login), leave=leave, kinds=("dsh",)
    )
    settled(board, "dsh")
    assert board.sign_out("dsh")["subscriptions"][0]["checking"]
    item = settled(board, "dsh")
    assert (item["login"], item["accountProblem"]) == (login, problem)
