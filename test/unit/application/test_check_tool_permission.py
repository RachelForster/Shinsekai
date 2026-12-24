"""Role-chat file tools go through the shared permission policy."""

from __future__ import annotations

import json
import os
from types import SimpleNamespace

import pytest

from ai.tools.file_tools import FILE_MANAGE_TOOL_NAMES
from application.agent.apply_approval_level import StepApprovals
from application.runtime.check_tool_permission import check_chat_tool_permission
from application.runtime.context import _ApplicationLLMHostRuntime
from core.agent.permissions.tool_effects import ToolEffects


@pytest.fixture
def layout(tmp_path):
    home, allowed, outside = tmp_path / "home", tmp_path / "allowed", tmp_path / "outside"
    for folder in (home, allowed, outside):
        folder.mkdir()
    (allowed / "notes.txt").write_bytes(b"notes")
    (outside / "secret.txt").write_bytes(b"secret")
    return home, allowed, outside


def verdict(tool, args, layout, dirs=None):
    home, allowed, _ = layout
    return check_chat_tool_permission(
        tool,
        json.dumps(args),
        authorized_dirs=[str(allowed)] if dirs is None else dirs,
        home=str(home),
    )


def test_reads_inside_authorized_dirs_run_and_outside_reads_ask(layout):
    home, allowed, outside = layout
    assert verdict("file_read", {"path": str(allowed / "notes.txt")}, layout) == "allow"
    assert verdict("file_info", {"path": str(allowed / "x" / ".." / "notes.txt")}, layout) == "allow"
    assert verdict("file_read", {"path": str(outside / "secret.txt")}, layout) == "confirm"
    assert verdict("file_read", {"path": str(allowed / ".." / "outside" / "secret.txt")}, layout) == "confirm"
    assert verdict("file_list_dir", {"path": str(allowed) + "-copy"}, layout) == "confirm"
    # Nothing configured: every read asks the user first.
    assert verdict("file_read", {"path": str(allowed / "notes.txt")}, layout, dirs=[]) == "confirm"


def test_relative_paths_start_at_home_like_the_tools(layout):
    home, _, _ = layout
    (home / "diary.txt").write_bytes(b"x")
    assert verdict("file_read", {"path": "diary.txt"}, layout) == "confirm"
    assert verdict("file_read", {"path": "diary.txt"}, layout, dirs=[str(home)]) == "allow"
    # Defaults: list "." and search "~" both mean the home folder.
    assert verdict("file_list_dir", {}, layout, dirs=[str(home)]) == "allow"
    assert verdict("file_search", {"pattern": "*.txt"}, layout, dirs=[str(home)]) == "allow"
    assert verdict("file_search", {"pattern": "*.txt"}, layout) == "confirm"


def test_unresolvable_calls_are_refused_never_allowed(layout):
    _, allowed, _ = layout
    assert verdict("file_read", {"path": "~/notes.txt"}, layout) == "deny"
    assert verdict("file_read", {"path": ""}, layout) == "deny"
    assert verdict("file_read", {"path": 3}, layout) == "deny"
    assert verdict("file_read", {"path": "file:///C:/x"}, layout) == "deny"
    assert verdict("file_read", {}, layout) == "deny"
    assert check_chat_tool_permission("file_read", "{not json", authorized_dirs=[str(allowed)]) == "deny"
    assert check_chat_tool_permission("file_read", "[]", authorized_dirs=[str(allowed)]) == "deny"


def test_glob_patterns_cannot_leave_the_checked_folder(layout):
    _, allowed, _ = layout
    base = {"dir_path": str(allowed)}
    assert verdict("file_search", {**base, "pattern": "*.txt"}, layout) == "allow"
    for pattern in ("../*", "..\\*", "sub/../../*", "C:*", 7):
        assert verdict("file_search", {**base, "pattern": pattern}, layout) == "confirm"
        assert verdict("file_search_content", {**base, "keyword": "k", "file_pattern": pattern}, layout) == "confirm"


@pytest.mark.skipif(os.name != "nt", reason="Windows junctions")
def test_links_inside_the_scope_that_point_outside_ask(layout):
    import _winapi

    _, allowed, outside = layout
    _winapi.CreateJunction(str(outside), str(allowed / "shortcut"))
    assert verdict("file_read", {"path": str(allowed / "shortcut" / "secret.txt")}, layout) == "confirm"
    assert verdict("file_search_content", {"keyword": "s", "dir_path": str(allowed)}, layout) == "confirm"
    assert verdict("file_search", {"pattern": "*", "dir_path": str(allowed)}, layout) == "confirm"


def test_tools_that_change_files_are_refused_and_other_tools_pass(layout):
    _, allowed, _ = layout
    for name in FILE_MANAGE_TOOL_NAMES:
        assert verdict(name, {"path": str(allowed / "notes.txt")}, layout) == "deny"
    assert verdict("set_reminder", {"text": "x"}, layout) == "allow"


def test_application_host_reads_authorized_dirs_from_settings(layout, monkeypatch):
    _, allowed, _ = layout
    system = SimpleNamespace(agent_authorized_dirs=[str(allowed)])
    runtime = SimpleNamespace(config=SimpleNamespace(config=SimpleNamespace(system_config=system)))
    monkeypatch.setattr("application.runtime.context.try_get_app_runtime", lambda: runtime)
    host = _ApplicationLLMHostRuntime()
    args = json.dumps({"path": str(allowed / "notes.txt")})
    assert host.check_tool_permission("file_read", args) == "allow"
    monkeypatch.setattr("application.runtime.context.try_get_app_runtime", lambda: None)
    # Without settings no folder is authorized; reading still runs at every level.
    assert host.check_tool_permission("file_read", args) == "approved"


@pytest.mark.parametrize(("meanwhile", "expected"), [("manual", "confirm"), ("auto", "approved")])
def test_a_level_turned_down_while_the_model_thinks_counts(monkeypatch, meanwhile, expected):
    def saved(level):
        return SimpleNamespace(agent_authorized_dirs=[], agent_approval_level=level)

    config = SimpleNamespace(config=SimpleNamespace(system_config=saved("auto")))
    monkeypatch.setattr(
        "application.runtime.context.try_get_app_runtime", lambda: SimpleNamespace(config=config)
    )
    host = _ApplicationLLMHostRuntime()

    def judge(step):
        config.config.system_config = saved(meanwhile)  # Saving puts a new object in place.
        return True

    monkeypatch.setattr(host, "_step_judge", lambda rt: judge)
    args = json.dumps({"pattern": "../*", "dir_path": "~"})
    assert host.check_tool_permission("file_search", args) == expected


def test_every_level_reads_outside_the_folders_but_not_files_with_keys(layout):
    home, allowed, outside = layout
    (allowed / "api.yaml").write_bytes(b"key")

    for level in ("manual", "auto", "full"):

        def check(tool, args):
            return check_chat_tool_permission(
                tool,
                json.dumps(args),
                authorized_dirs=[str(allowed)],
                home=str(home),
                approvals=StepApprovals(lambda: level),
            )

        assert check("file_read", {"path": str(outside / "secret.txt")}) == "approved"
        assert check("file_search_content", {"dir_path": str(outside), "keyword": "x"}) == "approved"
        assert check("file_read", {"path": str(allowed / "notes.txt")}) == "allow"
        assert check("file_read", {"path": str(allowed / "api.yaml")}) == "deny"
        assert check("file_read", {"path": "~/x"}) == "deny"
        assert check("file_delete", {"path": str(allowed / "notes.txt")}) == "deny"


def test_the_level_decides_about_tools_that_change_something():
    tools = SimpleNamespace(
        get_tool_effects=lambda name, args: ToolEffects.of("send", subject="mcp:mail")
    )
    asked = []

    def check(level, allow=False):
        judge = StepApprovals(lambda: level, lambda step: asked.append(step) or allow)
        return check_chat_tool_permission(
            "send_mail",
            '{"to": "a@example.com"}',
            authorized_dirs=(),
            tools=tools,
            approvals=judge,
            user_words="发给小明",
        )

    assert (check("manual"), check("full")) == ("confirm", "approved")
    assert asked == []
    assert (check("auto"), check("auto", allow=True)) == ("confirm", "approved")
    assert asked[0].user_words == "发给小明"
    assert asked[0].details["effects"] == "send"
