"""Agent tests see no coding agents installed unless a test says otherwise."""

from __future__ import annotations

import pytest


@pytest.fixture(autouse=True)
def _no_installed_coding_agents(monkeypatch):
    import application.agent.executor_registry as configuration

    monkeypatch.setattr(configuration, "find_external_agent", lambda kind: None)
