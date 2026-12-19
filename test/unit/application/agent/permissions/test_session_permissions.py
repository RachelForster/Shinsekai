"""Stored session snapshots carry a permission schema; older ones lose side effects."""

from __future__ import annotations

import json

from application.agent.management import AgentService
from application.agent.permissions.migrate_session_permissions import (
    PERMISSION_SCHEMA,
    side_effects_blocked,
    upgrade_session_profile,
)
from application.agent.execution.task_profiles import QUICK_PROFILE
from sdk.agent import AgentBackendConfig, AgentSessionRequest, AgentTaskRequest
from test.unit.application.agent.gate_support import USER, terminal
from test.unit.application.agent.test_management import applied, host_tool, tools_profile


def test_new_snapshots_carry_the_schema():
    assert tools_profile().to_record()["permissionSchema"] == PERMISSION_SCHEMA
    record = QUICK_PROFILE.to_record()
    assert upgrade_session_profile(record) is record


def test_old_ungated_snapshot_is_gated_without_side_effects():
    old = {"toolNames": ["test.record"], "nativeTools": None, "toolGate": False}
    upgraded = upgrade_session_profile(old)
    assert upgraded["permissionSchema"] == PERMISSION_SCHEMA
    assert upgraded["toolGate"] is True and side_effects_blocked(upgraded)
    # The tool list is kept, so the backend can resume the conversation.
    assert upgraded["nativeTools"] is None and upgraded["toolNames"] == ["test.record"]


def test_old_executor_snapshot_only_gains_the_marker():
    old = {key: value for key, value in QUICK_PROFILE.to_record().items() if key != "permissionSchema"}
    upgraded = upgrade_session_profile(old)
    assert upgraded == {**old, "permissionSchema": PERMISSION_SCHEMA}
    assert not side_effects_blocked(upgraded)


def _service(path, record):
    return AgentService(
        path,
        backend=AgentBackendConfig(backend_id="mock", backend_version="1"),
        profiles=(tools_profile(),),
        tools=(host_tool(record, effect="execute"),),
    )


def test_old_session_cannot_use_a_host_tool_with_side_effects(tmp_path):
    calls = []

    def record(task, call):
        calls.append(call.arguments["value"])
        return applied(call)

    path = tmp_path / "agent.sqlite"
    service = _service(path, record)
    client = service.bind(USER)
    session = client.create_session(
        AgentSessionRequest(backend_id="mock", profile_id="basic", model_ref="model")
    )
    stored = service._store.get("session", session.session_id)
    profile = {key: value for key, value in stored["profile"].items() if key != "permissionSchema"}
    with service._store.transaction():
        service._store.put("session", session.session_id, {**stored, "profile": profile})
    service.close()

    with _service(path, record) as service:  # Loading upgrades the old snapshot.
        client = service.bind(USER)
        receipt = client.submit_task(
            AgentTaskRequest(
                request_id="legacy-tool",
                session_id=session.session_id,
                origin=USER,
                input={"text": "Record it."},
                context=[
                    {
                        "kind": "text",
                        "source": "mock:plan",
                        "text": json.dumps(
                            {"tools": [{"callId": "c1", "name": "test.record", "arguments": {"value": 1}}]}
                        ),
                    }
                ],
                lifetime="detached",
            )
        )
        task = terminal(client, receipt.task_id)
        assert calls == []
        assert task.error.code == "TOOL_DENIED"
        assert "new conversation" in task.error.message
        assert [effect.state for effect in task.result.effects] == ["not_applied"]
        assert service._session_record(session.session_id)["profile"]["toolGate"] is True
