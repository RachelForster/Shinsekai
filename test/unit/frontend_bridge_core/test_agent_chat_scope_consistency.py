"""The stage's task list names the conversation and branch the chat process delegates from.

End to end: the host launches a chat (``grant_delegation``), the chat process wires its
delegation capability from the launch environment and hands jobs over through the bridge,
and the stage asks ``GET /api/agent/chat/tasks``. Both sides must agree, also after the
history's active branch changed on disk and after a revert, and follow a relaunch.
"""

from __future__ import annotations

import pytest

from test.unit.application.test_turn_schedule_workers import _isolate_app_runtime  # noqa: F401 - autouse
from test.unit.frontend_bridge_core.agent_chat_process import bridge, write_branches  # noqa: F401 - fixture

pytestmark = pytest.mark.unit


def _origin(task: dict) -> dict[str, str]:
    return {"conversationId": task["origin"]["conversationId"], "branchId": task["origin"]["branchId"]}


def test_the_list_follows_the_chat_process_through_a_branch_switch_a_revert_and_a_relaunch(bridge):  # noqa: F811
    chat = bridge.launch()
    try:
        first = chat.delegate("Look this up.")
        body, tasks = bridge.listed()
        assert body["scope"] == chat.scope == _origin(tasks[first])
        assert chat.scope["branchId"] == "main"

        write_branches(bridge.history, "branch-2")  # the history's active branch changes while the chat runs
        body, tasks = bridge.listed()
        assert body["scope"] == chat.scope
        assert first in tasks

        chat.revert()
        second = chat.delegate("Look again.")
        body, tasks = bridge.listed()
        assert body["scope"] == chat.scope
        assert {first, second} <= set(tasks)
        assert _origin(tasks[second]) == chat.scope
        assert tasks[second]["origin"]["contextEpoch"] > tasks[first]["origin"]["contextEpoch"]
    finally:
        chat.close()

    relaunched = bridge.launch()  # the next launch delegates from the new active branch
    try:
        third = relaunched.delegate("And on the new branch.")
        body, tasks = bridge.listed()
        assert body["scope"] == relaunched.scope
        assert relaunched.scope == {**chat.scope, "branchId": "branch-2"}
        assert set(tasks) == {third}
        assert _origin(tasks[third]) == relaunched.scope
    finally:
        relaunched.close()


def test_without_a_launch_record_the_list_reads_the_history_branch(bridge):  # noqa: F811
    write_branches(bridge.history, "branch-2")
    body, _tasks = bridge.listed()
    assert body["scope"]["branchId"] == "branch-2"
