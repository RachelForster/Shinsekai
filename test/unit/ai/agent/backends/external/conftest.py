"""Fixtures for the installed-agent adapter tests."""

from __future__ import annotations

import asyncio

import pytest


@pytest.fixture
def run_async():
    def runner(coroutine, timeout: float = 30):
        return asyncio.run(asyncio.wait_for(coroutine, timeout))

    return runner
