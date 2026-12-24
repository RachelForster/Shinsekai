"""Golden-fixture contract tests for bridge memory status, list, and search responses."""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import patch

from sdk.tool_registry import ToolNotReady

REPO_ROOT = Path(__file__).resolve().parents[3]
GOLDEN_PATH = REPO_ROOT / "test" / "fixtures" / "memory_list_responses_golden.json"


def _load_golden() -> dict[str, dict]:
    return json.loads(GOLDEN_PATH.read_text(encoding="utf-8"))


def test_memory_bridge_dependency_error_always_includes_missing_dependency_status():
    from frontend_bridge_core import memory as bridge_memory

    golden_missing = _load_golden()["missing_dependency"]

    with patch("importlib.util.find_spec", return_value=None):
        dep_error = bridge_memory._check_mem0_before_call()
        status_payload = bridge_memory._get_mem0_status()
        list_payload = bridge_memory._list_character_memories("Mika")
        search_payload = bridge_memory._memory_tool_search("cake", "Mika")

    assert dep_error is not None
    for payload in (dep_error, status_payload, list_payload, search_payload):
        assert payload["status"] == golden_missing["status"] == "missing_dependency"
        assert payload["kind"] == golden_missing["kind"] == "missing_dependency"
        assert payload["moduleName"] == golden_missing["moduleName"]
        assert payload["packageName"] == golden_missing["packageName"]
        assert isinstance(payload["message"], str) and payload["message"]


def test_memory_bridge_loading_and_ready_shapes_match_golden_fixture():
    from frontend_bridge_core import memory as bridge_memory

    golden = _load_golden()
    expected_loading = golden["loading"]
    expected_ready = golden["ready"]

    with patch.object(bridge_memory, "_check_mem0_before_call", return_value=None):
        with patch("application.memory.manage_memories.list_memories", side_effect=ToolNotReady("Loading cached ONNX embedding model.")):
            loading_payload = bridge_memory._list_character_memories("Mika")
        assert loading_payload["status"] == expected_loading["status"]
        assert isinstance(loading_payload["message"], str) and loading_payload["message"]

        with patch("application.memory.manage_memories.search_memories", side_effect=ToolNotReady("Loading cached ONNX embedding model.")):
            search_loading = bridge_memory._memory_tool_search("cake", "Mika")
        assert search_loading["status"] == expected_loading["status"]
        assert isinstance(search_loading["message"], str) and search_loading["message"]

        with patch("application.memory.manage_memories.list_memories", return_value=expected_ready):
            ready_payload = bridge_memory._list_character_memories("Mika")
        assert set(ready_payload.keys()) >= {"agentId", "count", "memories"}
        assert ready_payload["agentId"] == expected_ready["agentId"]
        assert ready_payload["count"] == expected_ready["count"]
