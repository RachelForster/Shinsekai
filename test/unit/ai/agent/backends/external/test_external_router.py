"""Sessions whose model names an installed agent leave Pi; the rest stay on it."""

from __future__ import annotations

import json
import sys

import pytest

from ai.agent.backends.external.router import ExecutorRouter
from ai.agent.backends.external.session import ExternalSession
from sdk.agent import AgentBackendConfig, AgentRequestError, AgentSessionConfig


class FakePi:
    def __init__(self) -> None:
        self.opened = []

    async def initialize(self, config):
        return "descriptor"

    async def open_session(self, config):
        self.opened.append(config.session_id)
        return "pi-session"


def _config(tmp_path, executable=sys.executable):
    policy = tmp_path / "policy-external.md"
    policy.write_text("Report truthfully.", encoding="utf-8")
    return AgentBackendConfig(
        backend_id="pi",
        backend_version="1",
        state_ref=str(tmp_path / "sessions"),
        options={
            "models": {
                "external:claude:x": {"executor": "claude", "executable": str(executable)},
                "pi-model": {"provider": "openai", "id": "m"},
            },
            "policies": {"agent:external": [str(policy)]},
        },
    )


def _session(model_ref, session_id="as-1"):
    return AgentSessionConfig(
        session_id=session_id,
        backend_id="pi",
        backend_version="1",
        profile_id="deep",
        model_ref=model_ref,
        system_policy_ref="agent:deep",
    )


def test_routes_by_model_and_pins_the_executor(tmp_path, run_async):
    pi = FakePi()
    router = ExecutorRouter(pi)

    async def scenario():
        await router.initialize(_config(tmp_path))
        external = await router.open_session(_session("external:claude:x"))
        again = await router.open_session(_session("external:claude:x"))
        builtin = await router.open_session(_session("pi-model", "as-2"))
        return external, again, builtin

    external, again, builtin = run_async(scenario())
    assert isinstance(external, ExternalSession) and external.kind == "claude"
    assert external.workspace.is_dir() and external.policy == "Report truthfully."
    assert again.marker == external.marker
    assert builtin == "pi-session" and pi.opened == ["as-2"]
    marker = json.loads((external.root / "binding.json").read_text(encoding="utf-8"))
    assert marker["snapshot"]["executor"] == "claude" and marker["hasRun"] is False


def test_refuses_a_missing_program_and_a_changed_session(tmp_path, run_async):
    async def missing():
        router = ExecutorRouter(FakePi())
        await router.initialize(_config(tmp_path, tmp_path / "nowhere.exe"))
        await router.open_session(_session("external:claude:x"))

    with pytest.raises(AgentRequestError) as raised:
        run_async(missing())
    assert raised.value.error.code == "BACKEND_UNAVAILABLE"

    async def changed():
        router = ExecutorRouter(FakePi())
        await router.initialize(_config(tmp_path))
        await router.open_session(_session("external:claude:x", "as-9"))
        marker_file = tmp_path / "sessions" / "as-9" / "binding.json"
        marker = json.loads(marker_file.read_text(encoding="utf-8"))
        marker["snapshot"]["executor"] = "codex"
        marker_file.write_text(json.dumps(marker), encoding="utf-8")
        await router.open_session(_session("external:claude:x", "as-9"))

    with pytest.raises(AgentRequestError) as raised:
        run_async(changed())
    assert raised.value.error.code == "SESSION_BACKEND_MISMATCH"
