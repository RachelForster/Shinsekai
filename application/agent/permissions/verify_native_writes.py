"""Write-ahead records of the executor's built-in file writes, and their verification.

Before a gated ``edit``/``write`` runs, the host stores the target, its prior
version and the expected result. The executor reports the outcome afterwards;
when it is lost first, the outcome is decided from the file content:
expected content -> applied, prior content -> not applied, anything else ->
unknown (the caller pauses for the user instead of retrying).
"""

from __future__ import annotations

import os

from core.agent.permissions.file_identity import FileVersion, read_version
from sdk.agent import (
    AgentEffect,
    AgentError,
    AgentHostToolResult,
    AgentNativeToolSettlement,
    AgentTask,
)
from application.agent.execution.record_task_events import AgentTaskRecords


def native_call_id(call_id: str) -> str:
    return "native:" + call_id


def _target_key(root_task_id: str, target: str) -> str:
    return f"{root_task_id}:{os.path.normcase(target)}"


class AgentNativeWriteRecords(AgentTaskRecords):
    def _settle_native_tool(
        self, task_id: str, settlement: AgentNativeToolSettlement
    ) -> None:
        with self._cv:
            row = self._store.tool_call(task_id, native_call_id(settlement.call_id))
            if row is None or row["result"] is not None or row["name"] != settlement.tool_name:
                return
            op = self._store.get("write_op", f"{task_id}:{settlement.call_id}")
            effects = ()
            if op is not None:
                op = self._classify_write_op(op, reported_error=settlement.is_error)
                effects = (self._write_effect(op),)
            elif row["effect_kind"] == "execute":
                effects = (
                    AgentEffect(
                        call_id=native_call_id(settlement.call_id),
                        tool_name=settlement.tool_name,
                        state="unknown" if settlement.is_error else "applied",
                        description="Command executed by the agent",
                    ),
                )
            result = AgentHostToolResult(
                call_id=native_call_id(settlement.call_id),
                ok=not settlement.is_error,
                error=(
                    AgentError(code="TOOL_FAILED", message="The tool reported an error")
                    if settlement.is_error
                    else None
                ),
                effects=effects,
            )
            with self._store.transaction():
                if op is not None:
                    self._store.put("write_op", f"{task_id}:{settlement.call_id}", op)
                    if op["state"] == "applied":
                        self._refresh_grant(op)
                self._store.finish_tool(
                    task_id, native_call_id(settlement.call_id), result.to_wire()
                )

    def _settle_open_writes(self, task: AgentTask) -> list[dict]:
        """Verify writes whose outcome the executor never reported (it was lost).

        Caller holds ``_cv`` inside a store transaction.
        """
        checks = []
        for op in self._store.records("write_op"):
            if op["taskId"] != task.task_id or op["state"] != "pending":
                continue
            op = self._classify_write_op(op)
            self._store.put("write_op", f"{task.task_id}:{op['callId']}", op)
            if op["state"] == "applied":
                self._refresh_grant(op)
            call_id = native_call_id(op["callId"])
            row = self._store.tool_call(task.task_id, call_id)
            if row is not None and row["result"] is None:
                self._store.finish_tool(
                    task.task_id,
                    call_id,
                    AgentHostToolResult(
                        call_id=call_id,
                        ok=False,
                        error=AgentError(
                            code="WORKER_LOST",
                            message="The executor stopped before reporting this write",
                        ),
                        effects=(self._write_effect(op),),
                    ).to_wire(),
                )
            checks.append(
                {
                    "callId": op["callId"],
                    "tool": op["tool"],
                    "target": op["target"],
                    "state": op["state"],
                }
            )
        return checks

    def _refresh_grant(self, op: dict) -> None:
        """The task's own successful write is the version its grant now covers."""
        key = _target_key(op["rootTaskId"], op["target"])
        grant = self._store.get("grant", key)
        if grant and grant["action"] == "modify":
            self._store.put("grant", key, {**grant, "version": op["actual"]})

    @staticmethod
    def _write_effect(op: dict) -> AgentEffect:
        actual = FileVersion.from_record(op.get("actual"))
        return AgentEffect(
            call_id=native_call_id(op["callId"]),
            tool_name=op["tool"],
            state=op["state"],
            resource_ref=op["target"],
            revision=actual.sha256,
            description="File change made by the agent",
        )

    @staticmethod
    def _classify_write_op(op: dict, *, reported_error: bool | None = None) -> dict:
        """Compare the file with the recorded prior and expected versions.

        ``reported_error`` is the executor's own outcome when it reported one;
        ``None`` means the executor was lost before reporting.
        """
        prior = FileVersion.from_record(op["prior"])
        current = read_version(op["target"])
        expected = op.get("expectedSha256")
        if current.exists and expected and current.sha256 == expected:
            state = "applied"
        elif current.same_content(prior):
            state = "not_applied"
        elif reported_error is False:
            state = "applied"  # Reported success and the file changed.
        else:
            state = "unknown"
        return {**op, "state": state, "actual": current.to_record()}
