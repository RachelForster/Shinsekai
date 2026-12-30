"""Sessions whose model names an installed agent leave Pi; the rest stay on it."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from ai.agent.backends.external.router import ExecutorRouter, _ADAPTERS, _adapter
from ai.agent.backends.external.session import ExternalSession
from core.agent.external_agents import EXTERNAL_AGENTS, PROVIDER_DEFAULT, installation_ref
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


def test_dedicated_worker_never_initializes_pi_or_accepts_another_program(tmp_path, run_async):
    class BrokenPi:
        async def initialize(self, config):
            pytest.fail("The external worker tried to start Pi")

    executable = Path(sys.executable)
    ref = installation_ref("codex", executable)
    config = _config(tmp_path)
    options = {
        "policies": config.options["policies"],
        "executor": {"id": "codex", "reference": ref, "executable": str(executable)},
    }
    config = config.model_copy(update={"options": options})

    async def scenario():
        router = ExecutorRouter(BrokenPi())
        descriptor = await router.initialize(config)
        assert descriptor.executor_id == "codex"
        assert descriptor.capabilities.host_tool_names == ("shinsekai.plan",)
        assert descriptor.capabilities.native_permission_scope == "app_server_approval"
        binding = _session(PROVIDER_DEFAULT).model_copy(update={
            "executor_id": "codex", "executor_ref": ref,
        })
        assert (await router.open_session(binding)).kind == "codex"
        for changed in ({"executor_id": "builtin"}, {"executor_id": "claude"},
                        {"executor_ref": ref + "x"}, {"model_ref": "pi-model"}):
            with pytest.raises(AgentRequestError) as raised:
                await router.open_session(binding.model_copy(update=changed))
            assert raised.value.error.code == "SESSION_BACKEND_MISMATCH"

    run_async(scenario())


def test_legacy_unregistered_reference_cannot_go_to_pi(tmp_path, run_async):
    pi = FakePi()

    async def scenario():
        router = ExecutorRouter(pi)
        await router.initialize(_config(tmp_path))
        await router.open_session(_session("external:codex:gone"))

    with pytest.raises(AgentRequestError) as raised:
        run_async(scenario())
    assert raised.value.error.code == "SESSION_BACKEND_MISMATCH" and not pi.opened


def test_every_registered_executor_has_an_adapter_imported_on_first_use():
    assert set(_ADAPTERS) == set(EXTERNAL_AGENTS)
    for kind, (module, name) in _ADAPTERS.items():
        adapter = _adapter(kind)
        assert (type(adapter).__module__, type(adapter).__name__) == (module, name)
        assert _adapter(kind) is not adapter
    with pytest.raises(AgentRequestError) as raised:
        _adapter("gone")
    assert raised.value.error.code == "CAPABILITY_UNSUPPORTED"
    fresh = "import sys, ai.agent.backends.external.router as r; print([m for m, _ in r._ADAPTERS.values() if m in sys.modules])"
    result = subprocess.run([sys.executable, "-B", "-c", fresh], capture_output=True, text=True, timeout=60)
    assert result.stdout.strip() == "[]", result.stderr
