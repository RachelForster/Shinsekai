"""Reading plans and quotas from each agent's own answers, with stand-ins for the programs."""

from __future__ import annotations

import json
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest

from core.agent import subscriptions
from core.agent.subscriptions import antigravity, claude, codex, cursor, dsh, plan_names, programs, query
from core.agent.subscriptions.model import Balance, Subscription, usage_limit

NOW = 1797753270  # 2026-12-20 16:54 in Tokyo.


def claude_usage(limits: list | None = None, text: str = "", **reply: object) -> list[tuple]:
    answer = {"type": "result", "local_command": "usage", "result": text, **reply}
    report = {"type": "assistant", "usage_report": {"rate_limits": {"limits": limits}}}
    stream = "\n".join(json.dumps(line) for line in (report, answer))
    return [(row.minutes, row.scope, row.used, row.resets_at) for row in claude.usage_limits(stream, NOW)]


def test_claude_numeric_report_keeps_only_the_windows_of_the_plan() -> None:
    week = {"resets_at": "2026-12-23T08:00:00+00:00"}
    session = {"kind": "session", "percent": 17, "resets_at": "2026-12-20T08:50:00Z", "scope": None}
    everything = {"kind": "weekly_all", "percent": 90, "scope": None, **week}
    fable = {"kind": "weekly_scoped", "percent": 39, "scope": {"model": {"display_name": "Fable"}}, **week}
    all_rows = [(300, "", 17, 1797756600), (10080, "all", 90, 1798012800), (10080, "Fable", 39, 1798012800)]
    assert claude_usage([session, everything, fable]) == all_rows
    assert claude_usage([everything, fable]) == all_rows[1:]


@pytest.mark.parametrize(
    "odd",
    [
        {"kind": "something_new", "percent": 5},
        {"kind": "session", "percent": 140},
        {"kind": "session"},
        {"kind": "weekly_scoped", "percent": 5, "scope": {"model": None}},
    ],
)
def test_claude_skips_windows_it_does_not_understand(odd: dict) -> None:
    assert claude_usage([odd]) == []


def test_claude_text_report() -> None:
    text = (
        "Current session: 21% used · 3m of 5h · resets Dec 20, 8:20pm (Asia/Tokyo)\n"
        "Current week (all models): 13.5% used · resets Dec 22, 3am (Asia/Tokyo)\n"
        "Current week (Sonnet only): 88% used · resets Dec 22, 3am (Asia/Tokyo)\n"
        "Extra usage: 25% used"
    )
    assert claude_usage(None, text) == [
        (300, "", 21, 1797765600),
        (10080, "all", 13.5, 1797876000),
        (10080, "Sonnet", 88, 1797876000),
    ]


def test_claude_ignores_an_answer_that_is_not_its_usage_command() -> None:
    text = "Current session: 21% used"
    assert claude_usage(None, text, local_command=None) == []
    assert claude_usage(None, text, is_error=True) == []
    assert claude.usage_limits("", NOW) == []


def test_claude_reset_time_around_new_year_and_nonsense() -> None:
    new_year = claude.reset_time("resets Jan 2, 3am (Asia/Tokyo)", NOW + 10 * 86400)
    assert new_year == int(datetime(2027, 1, 1, 18, tzinfo=timezone.utc).timestamp())
    for text in ("resets Feb 30, 3am (Asia/Tokyo)", "resets Jul 1, 3am (Asia/Tokyo)", "resets soon"):
        assert claude.reset_time(text, NOW) is None


def test_claude_signed_in_with_a_key_is_not_asked_for_a_plan(monkeypatch: pytest.MonkeyPatch) -> None:
    asked = []

    def answer(command: list, *_: object) -> tuple[int, str, str]:
        asked.append(command)
        return 0, json.dumps({"loggedIn": True, "authMethod": "api_key"}), ""

    monkeypatch.setattr(claude, "run", answer)
    found = Subscription("claude", version="2.1.0")
    claude.read("claude", found)
    assert (found.login, found.plan, len(asked)) == ("api", "", 1)


def test_codex_limits_plan_and_credits() -> None:
    found = Subscription("codex")
    window = {"usedPercent": 89, "windowDurationMins": 300, "resetsAt": 2000000000}
    data = {"planType": "prolite", "primary": window, "credits": {"balance": "12.5"}}
    codex.read_limits({"rateLimits": data, "rateLimitsByLimitId": {"codex": data}}, found)
    assert (found.plan, found.credits) == ("Pro 100", "12.5")
    assert [(row.group, row.minutes, row.used) for row in found.limits] == [("", 300, 89)]


def test_executor_catalog_uses_antigravity_plan_even_if_usage_omits_it(monkeypatch):
    from core.agent.subscriptions import read

    monkeypatch.setattr(read, "run", lambda *_: (0, "1.6.1", ""))
    monkeypatch.setattr(read, "discover", lambda *_: [])
    replies = iter([(0, "Signed in", ""), (0, '{"command":{"data":{"groups":[]}}}', "")])
    monkeypatch.setattr(antigravity, "run", lambda *_: next(replies))
    monkeypatch.setattr(antigravity, "_read_plan", lambda _: "AI Pro")
    status, _ = read.inspect_program("antigravity", "agy")
    assert (status["login"], status["plan"]) == ("yes", "AI Pro")
    found = Subscription("antigravity")
    for tier in ({"id": "g1-pro-tier"}, "g1-pro-tier"):
        antigravity.read_limits({"command": {"data": {"tier": tier}}}, found)
        assert found.plan == "AI Pro"


def test_antigravity_limits_count_what_is_used() -> None:
    buckets = [
        {"window": "weekly", "remaining_fraction": 0.82},
        {"window": "weekly"},
        {"id": "g-5h", "remaining_fraction": 0.0},
        {"id": "other", "remaining_fraction": 1.2},
    ]
    found = Subscription("antigravity")
    antigravity.read_limits({"command": {"data": {"groups": [{"name": "Gemini", "buckets": buckets}]}}}, found)
    assert [(row.group, row.minutes, round(row.used)) for row in found.limits] == [
        ("Gemini", 300, 100),
        ("Gemini", 10080, 18),
    ]


@pytest.mark.parametrize("session", ["--older-than", "all", "0b4ca505", None, "0b4ca505-1111-2222-3333-444455556666 -y"])
def test_antigravity_never_deletes_without_the_exact_id(session: object, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(antigravity, "run", lambda *_: pytest.fail("must not run"))
    antigravity._forget("agy", session)


CURSOR_SCREEN = """
  → /usageShow plan and on-demand usage
  Loading usage data...
 Usage • FreeResets {day}
 Category        CurrentUsage
 Included        21% used████░░░░
   Auto41% used████████░░░░
   API0% used░░░░
 On-Demand       Disabled————
 View in dashboard: cursor.com/dashboard?tab=usage Esc to close
"""


@pytest.mark.parametrize("day", ["1月19日", "Jan 19"])
def test_cursor_usage_screen(day: str) -> None:
    rows = cursor.usage_limits(CURSOR_SCREEN.format(day=day), datetime(2026, 12, 20, tzinfo=timezone.utc))
    reset = int(datetime(2027, 1, 19, tzinfo=timezone.utc).timestamp())
    assert [(row.scope, row.used, row.resets_at) for row in rows] == [
        ("all", 21, reset),
        ("Auto", 41, reset),
        ("API", 0, reset),
    ]


def test_cursor_without_a_usage_screen_has_no_limits() -> None:
    now = datetime(2026, 12, 20, tzinfo=timezone.utc)
    assert cursor.usage_limits("Usage details are not available for this plan in the CLI. 12% used", now) == []


def test_dsh_adds_up_wallets_per_currency() -> None:
    reply = {
        "balance": {
            "value": [{"currency": "USD", "balance": "0E-16"}, {"currency": "CNY", "balance": "8.9082455"}],
            "bonusWallets": [{"currency": "CNY", "balance": "1"}, {"currency": "CNY", "balance": "?"}],
        },
        "costs": [{"currency": "CNY", "amount": "57.0976"}, {"currency": "USD", "amount": "0"}],
    }
    assert dsh.balances(reply) == [Balance("CNY", "9.91", "57.10")]
    assert dsh.balances({"balance": {"value": [{"currency": "CNY", "balance": "0"}]}}) == [Balance("CNY", "0.00")]
    assert dsh.balances({"balance": None}) == []


def test_dsh_asks_for_the_balance_only_once_the_sign_in_is_safe() -> None:
    source = dsh._STATE_PLUGIN
    assert source.index("expireCredential = async") < source.index("getBalance(")
    assert '|| !(await keepSignIn())) return { status }' in source


def test_plan_names() -> None:
    codex_names = {"prolite": "Pro 100", "team": "Business", "business": "Enterprise", "unknown": "", None: ""}
    assert {code: plan_names.codex_plan(code) for code in codex_names} == codex_names
    claude_names = {("max", "max_5x"): "Max 5x", ("max", "max_20x"): "Ultra", ("team", "max_5x"): "Team Premium"}
    assert {pair: plan_names.claude_plan(*pair) for pair in claude_names} == claude_names
    assert plan_names.google_plan({"id": "g1-pro-tier", "name": "Anything"}) == "AI Pro"
    assert plan_names.google_plan({"id": "new", "name": "Google AI Max"}) == "AI Max"
    assert plan_names.plan_name("<b>Pro</b>") == ""


def test_limits_with_impossible_numbers_are_dropped() -> None:
    for used, minutes in ((-1, 300), (101, 300), (None, 300), (True, 300), (float("nan"), 300), (5, 0), (5, None)):
        assert usage_limit("", minutes, used, None) is None


def test_query_marks_missing_slow_and_broken_programs(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(query, "find_external_agent", lambda kind: None)
    missing = query.query_subscription("codex")
    assert (missing.installed, missing.login) == (False, "no")

    monkeypatch.setattr(query, "find_external_agent", lambda kind: Path("program"))
    monkeypatch.setattr(query, "run", lambda *_: (0, "codex-cli 1.2.3", ""))
    for error, problem in ((subprocess.TimeoutExpired("x", 1), "timeout"), (KeyError("x"), "failed")):

        def read(*_: object, error: Exception = error) -> None:
            raise error

        monkeypatch.setitem(query._READERS, "codex", read)
        found = query.query_subscription("codex")
        assert (found.version, found.problem, found.login) == ("1.2.3", problem, "unknown")
    with pytest.raises(ValueError):
        query.query_subscription("other")


def test_every_external_agent_can_be_queried() -> None:
    from core.agent.external_agents import EXTERNAL_AGENTS

    assert set(subscriptions.SUBSCRIPTION_KINDS) == set(EXTERNAL_AGENTS)


def test_programs_run_without_shinsekai_keys_and_end_in_time(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SHINSEKAI_PI_KEY", "secret")
    show = "import os; print(os.environ.get('SHINSEKAI_PI_KEY'), os.environ['NO_COLOR'])"
    assert programs.run([sys.executable, "-I", "-c", show])[1].split() == ["None", "1"]
    with pytest.raises(subprocess.TimeoutExpired):
        programs.run([sys.executable, "-I", "-c", "import time; time.sleep(30)"], 1)


def test_input_stays_open_only_when_asked() -> None:
    # Says "closed" at once when its input has ended, or "open" after a moment.
    code = (
        "import sys, threading, os\n"
        "threading.Timer(1, lambda: (print('open', flush=True), os._exit(0))).start()\n"
        "sys.stdin.read(); print('closed', flush=True); os._exit(0)\n"
    )
    command = [sys.executable, "-I", "-c", code]
    assert programs.run(command)[1].strip() == "closed"
    assert programs.run(command, keep_input=True)[1].strip() == "open"
