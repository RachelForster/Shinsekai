"""Shared fixtures for application-layer tests."""

from __future__ import annotations

import sys
from collections.abc import Iterator

import pytest


@pytest.fixture(autouse=True)
def _restore_memory_tool_context() -> Iterator[None]:
    """Chat memory capabilities bind a process-wide default tool session context.

    Tests that start a chat runtime without shutting it down would otherwise leave
    a bound session id behind and break later memory tests in the same process.
    """
    yield
    operations = sys.modules.get("ai.memory.operations")
    if operations is not None:
        operations.reset_memory_tool_context()
