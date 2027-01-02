"""Golden-fixture contract tests for Python runtime requirements error parsing."""

from __future__ import annotations

import json
from pathlib import Path

from application.runtime.requirements_check import (
    UNSATISFIED_REQUIREMENTS_PREFIX,
    RuntimeDistributionError,
    missing_distributions_from_message,
)
from core.runtime_env.requirements import RequirementCheck

REPO_ROOT = Path(__file__).resolve().parents[4]
GOLDEN_PATH = REPO_ROOT / "test" / "fixtures" / "runtime_requirements_probe_golden.json"


def test_runtime_distribution_error_round_trips_through_parser():
    exc = RuntimeDistributionError(
        [
            RequirementCheck("PyYAML>=6.0", "PyYAML", None, True, False),
            RequirementCheck("openai>=1.0", "openai", "0.28.0", True, False),
        ]
    )
    message = str(exc)
    assert message.startswith(UNSATISFIED_REQUIREMENTS_PREFIX)
    assert missing_distributions_from_message(message) == ["PyYAML", "openai"]


def test_missing_distributions_from_message_matches_golden_fixture():
    golden = json.loads(GOLDEN_PATH.read_text(encoding="utf-8"))
    text_cases = [case for case in golden["cases"] if case["kind"] == "text"]
    assert text_cases

    for case in text_cases:
        combined = f"{case['stdout']}\n{case['stderr']}"
        assert missing_distributions_from_message(combined) == case["expected_missing"], case["name"]
