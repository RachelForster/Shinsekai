"""The role's skills: listed by name, read on demand, free of the first-turn tool budget."""

from __future__ import annotations

import json
import logging

import pytest

from ai.llm.template.session import (
    HANDLE_TASKS_SKILL,
    ROLE_SKILLS,
    SKILLS_CONTEXT_MARKER,
    SKILLS_CONTEXT_SPEC,
    SkillsContextPromptContext,
)
from ai.llm.tool_session import READ_SKILL_TOOL, ToolSession
from ai.tools.skill_tools import register_skill_tool
from ai.tools.tool_executor import ToolExecutor
from ai.tools.tool_manager import ToolManager
from application.chat.role_skills import RoleSkills
from core.agent.permissions.tool_effects import decide_tool_call
from core.storage.skill_files import SkillFolder
from sdk.lang import SUPPORTED_LANGS


@pytest.fixture
def tools(monkeypatch):
    monkeypatch.setattr(ToolManager, "_instance", None)
    return ToolManager()


def _skills(tmp_path, locale="en") -> RoleSkills:
    return RoleSkills([HANDLE_TASKS_SKILL], SkillFolder(tmp_path / "skills"), locale=lambda: locale)


def _call(tool, /, **arguments):
    return {"function": {"name": tool, "arguments": json.dumps(arguments)}}


@pytest.mark.parametrize("locale", SUPPORTED_LANGS)
def test_the_list_names_each_skill_without_its_text(locale):
    block = SKILLS_CONTEXT_SPEC.render_system(
        SkillsContextPromptContext(names=tuple(ROLE_SKILLS), locale=locale)
    )
    lines = block.splitlines()
    assert lines[0] == SKILLS_CONTEXT_MARKER and READ_SKILL_TOOL in lines[1]
    assert [line.split(":")[0] for line in lines[2:]] == [f"- {name}" for name in ROLE_SKILLS]
    for spec in ROLE_SKILLS.values():
        assert spec.id  # the text exists in this language and stays out of the list
        assert spec.render_system(SkillsContextPromptContext(locale=locale)) not in block


def test_no_skills_means_no_list():
    assert SKILLS_CONTEXT_SPEC.render_system(SkillsContextPromptContext(locale="en")) == ""


@pytest.mark.parametrize("locale", SUPPORTED_LANGS)
def test_the_job_skill_names_the_tools_it_relies_on(locale):
    text = ROLE_SKILLS[HANDLE_TASKS_SKILL].render_system(SkillsContextPromptContext(locale=locale))
    for name in ("request_agent", "cancel_agent_task", "answer_agent_question", "builtin"):
        assert name in text


def test_reading_returns_the_text_in_the_chat_language_and_needs_no_approval(tools, tmp_path):
    assert register_skill_tool(tools, _skills(tmp_path, "ja"))
    payload = json.loads(tools.execute(READ_SKILL_TOOL, json.dumps({"name": HANDLE_TASKS_SKILL})))
    assert payload["ok"] and payload["instructions"].startswith("ユーザーに頼まれた作業の進め方")
    assert decide_tool_call(tools.get_tool_effects(READ_SKILL_TOOL)).verdict == "allow"
    assert tools.get_tool_group(READ_SKILL_TOOL) == "default"

    assert not register_skill_tool(tools, None)
    assert tools.get_tool_effects(READ_SKILL_TOOL) is None


def test_a_wrong_name_gets_the_real_ones_and_can_be_corrected_in_the_same_turn(tools, tmp_path):
    register_skill_tool(tools, _skills(tmp_path))
    session = _session(tools)
    session._begin_chat_turn(first_user_turn=False)
    _, wrong = session._execute_formatted_tool_call(_call(READ_SKILL_TOOL, name="tasks"))
    _, right = session._execute_formatted_tool_call(_call(READ_SKILL_TOOL, name=HANDLE_TASKS_SKILL))
    assert json.loads(wrong)["available"] == [HANDLE_TASKS_SKILL]
    assert json.loads(right)["ok"] is True


def test_in_the_first_turn_reading_a_skill_still_leaves_the_call_that_does_the_job(tools, tmp_path):
    done = []
    register_skill_tool(tools, _skills(tmp_path))
    tools.register_function(lambda: done.append(1) or {"ok": True}, name="unit_do_job", description="x")
    session = _session(tools)
    session._begin_chat_turn(first_user_turn=True)

    session._execute_formatted_tool_call(_call(READ_SKILL_TOOL, name=HANDLE_TASKS_SKILL))
    assert session._current_tool_definitions()
    session._execute_formatted_tool_call(_call("unit_do_job"))
    _, second = session._execute_formatted_tool_call(_call("unit_do_job"))

    assert done == [1]  # the limit itself still holds
    assert json.loads(second)["reason"] == "first_turn_tool_budget_exhausted"


def test_a_users_file_is_listed_and_read_without_restarting_the_chat(tools, tmp_path):
    skills = _skills(tmp_path)
    register_skill_tool(tools, skills)
    assert "weekly" not in skills.render_list()
    (tmp_path / "skills").mkdir()
    (tmp_path / "skills" / "weekly report.md").write_text(
        "---\nname: other\ndescription: when the user wants a {weekly} report\n---\n\n# Steps\nAsk {who} reads it.",
        encoding="utf-8",
    )
    assert skills.render_list().splitlines()[-1] == "- weekly report: when the user wants a {weekly} report"
    payload = json.loads(tools.execute(READ_SKILL_TOOL, json.dumps({"name": "weekly report"})))
    assert payload["instructions"] == "# Steps\nAsk {who} reads it."


def test_a_users_file_replaces_the_built_in_skill_of_that_name(tmp_path):
    (tmp_path / "skills").mkdir()
    (tmp_path / "skills" / f"{HANDLE_TASKS_SKILL}.md").write_text("My own rules.", encoding="utf-8")
    skills = _skills(tmp_path)
    assert skills.names() == (HANDLE_TASKS_SKILL,)
    assert skills.render_list().count(f"- {HANDLE_TASKS_SKILL}:") == 1
    assert skills.read(HANDLE_TASKS_SKILL) == "My own rules."


def _session(tools) -> ToolSession:
    return ToolSession(
        tools, ToolExecutor(tools), enabled=True, max_active_groups=3, first_turn_tool_call_limit=1,
        confirm=lambda *_: True, notify=lambda _name: None, logger=logging.getLogger("test.skills"),
    )
