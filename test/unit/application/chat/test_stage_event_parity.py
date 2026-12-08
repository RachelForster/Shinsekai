"""Cross-language parity tests between Python stage folding and frontend reducer."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from application.chat.stage_events import fold_event_into_snapshot, make_empty_chat_snapshot

REPO_ROOT = Path(__file__).resolve().parents[4]
GOLDEN_PATH = REPO_ROOT / "test" / "fixtures" / "chat_stage_event_parity_golden.json"
GOLDEN = json.loads(GOLDEN_PATH.read_text(encoding="utf-8"))


def _assert_expected_subset(snapshot: dict[str, Any], expected: dict[str, Any]) -> None:
    for key, exp_val in expected.items():
        if key == "spritesCount":
            assert len(snapshot["sprites"]) == exp_val
        elif key == "sprites":
            actual_sprites = [
                {"characterName": item["characterName"], "slot": item["slot"]}
                for item in snapshot["sprites"]
            ]
            assert actual_sprites == exp_val
        elif key == "ambientEffects":
            actual_ambient = [
                {
                    "key": item["key"],
                    "layer": item["layer"],
                    "audioUrl": item.get("audioUrl", ""),
                }
                for item in snapshot["ambientEffects"]
            ]
            assert actual_ambient == exp_val
        elif key == "loopingEffects":
            actual_loops = [
                {"key": item["key"], "url": item["url"]}
                for item in snapshot["loopingEffects"]
            ]
            assert actual_loops == exp_val
        elif exp_val is None and key in {"dialogErrorCode", "dialogMessageKey"}:
            assert not snapshot.get(key)
        else:
            assert snapshot.get(key) == exp_val, f"Mismatch on {key!r}: {snapshot.get(key)!r} != {exp_val!r}"


@pytest.mark.parametrize(
    "scenario",
    GOLDEN["scenarios"],
    ids=[scenario["id"] for scenario in GOLDEN["scenarios"]],
)
def test_backend_folding_matches_golden_stage_parity(scenario: dict[str, Any]) -> None:
    snapshot = make_empty_chat_snapshot()
    checkpoints = scenario.get("checkpoints") or {}
    events = scenario["events"]

    for idx, event in enumerate(events):
        snapshot = fold_event_into_snapshot(snapshot, event)
        for cp in checkpoints.values():
            if cp["eventIndex"] == idx:
                _assert_expected_subset(snapshot, cp["expected"])

    for event in scenario.get("tailEvents") or []:
        snapshot = fold_event_into_snapshot(snapshot, event)

    _assert_expected_subset(snapshot, scenario["expected"])
