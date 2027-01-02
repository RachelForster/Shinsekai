"""The single-file binding of ``quick`` is checked and registered in one step.

Two gated ``edit`` calls of the same task are forced to interleave after their
first look at the binding; the final transaction must let only one of them
bind and run.
"""

from __future__ import annotations

import os
import threading

import pytest

import application.agent.permissions.check_native_tool as gate
from core.agent.permissions.file_identity import read_version
from sdk.agent import AgentNativeToolCheck
from test.unit.application.agent.gate_support import Folders, make_service, start


@pytest.fixture
def folders(tmp_path):
    value = Folders(tmp_path)
    (value.authorized / "a.txt").write_bytes(b"alpha\n")
    (value.authorized / "b.txt").write_bytes(b"bravo\n")
    return value


@pytest.fixture
def running(tmp_path, folders):
    """A quick task marked running without a dispatcher, consent given for both files."""
    service = make_service(tmp_path, folders)
    _, task_id = start(service, "quick", {})
    with service._cv, service._store.transaction():
        task = service._status(service._task(task_id), "running")
        _, revision = service._authorization()
        for name in ("a.txt", "b.txt"):
            target = os.path.realpath(folders.authorized / name)
            service._save_grant(task, target, "modify", read_version(target), revision)
    yield service, task_id
    service.close()


def _edit(call_id, path, old, new):
    return AgentNativeToolCheck(
        call_id=call_id,
        tool_name="edit",
        arguments={"path": str(path), "edits": [{"oldText": old, "newText": new}]},
    )


def _hold_before_registering(monkeypatch, on_hold):
    original = gate.expected_after_edit

    def held(*args, **kwargs):
        on_hold()
        return original(*args, **kwargs)

    monkeypatch.setattr(gate, "expected_after_edit", held)


def test_two_targets_at_once_bind_only_one(running, folders, monkeypatch):
    service, task_id = running
    barrier = threading.Barrier(2, timeout=5)

    def meet():
        try:
            barrier.wait()  # Both calls have passed their first look at the binding.
        except threading.BrokenBarrierError:
            pass

    _hold_before_registering(monkeypatch, meet)
    checks = {
        "a": _edit("e-a", folders.authorized / "a.txt", "alpha", "ALPHA"),
        "b": _edit("e-b", folders.authorized / "b.txt", "bravo", "BRAVO"),
    }
    verdicts = {}

    def run(name):
        verdicts[name] = service._check_native_tool(task_id, checks[name])

    threads = [threading.Thread(target=run, args=(name,)) for name in checks]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(10)
    allowed = [name for name, verdict in verdicts.items() if verdict.allow]
    assert len(allowed) == 1
    denied = verdicts["b" if allowed == ["a"] else "a"]
    assert "only one file" in denied.reason
    binding = service._store.get("binding", task_id)
    assert binding["target"] == os.path.realpath(folders.authorized / f"{allowed[0]}.txt")
    assert [op["callId"] for op in service._store.records("write_op")] == [f"e-{allowed[0]}"]


def test_a_task_stopped_meanwhile_registers_nothing(running, folders, monkeypatch):
    service, task_id = running

    def cancel():
        with service._cv, service._store.transaction():
            service._status(service._task(task_id), "cancelling", "Stopped by the user")

    _hold_before_registering(monkeypatch, cancel)
    verdict = service._check_native_tool(
        task_id, _edit("e-a", folders.authorized / "a.txt", "alpha", "ALPHA")
    )
    assert verdict.allow is False
    assert service._store.get("binding", task_id) is None
    assert service._store.records("write_op") == []
