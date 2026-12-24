from __future__ import annotations

import re
from pathlib import Path

import pytest

from application.chat.stage_events import (
    REPLAY_OBSERVED_EVENTS,
    STAGE_EVENT_REGISTRY,
    EventFoldSpec,
    build_event_registry,
    fold_event_into_snapshot,
    make_empty_chat_snapshot,
    project_replay_frame,
)

REPO_ROOT = Path(__file__).resolve().parents[4]
CHAT_TYPES_PATH = REPO_ROOT / "frontend" / "src" / "shared" / "platform" / "slices" / "chatTypes.ts"
STAGE_EVENTS_DIR = REPO_ROOT / "application" / "chat" / "stage_events"
EVENT_SINK_PATH = REPO_ROOT / "application" / "runtime" / "event_sink.py"
FRONTEND_ONLY_EVENTS = frozenset({"transport.state", "cmd.ack"})


def _extract_ts_stage_event_types() -> set[str]:
    source = CHAT_TYPES_PATH.read_text(encoding="utf-8")
    match = re.search(
        r"export type ChatStageEvent\s*=(.*?);\s*(?:\n\nexport |\Z)",
        source,
        re.DOTALL,
    )
    assert match is not None, "Could not locate ChatStageEvent union in chatTypes.ts"
    block = match.group(1)
    event_types: set[str] = set()
    for type_expr in re.findall(r'type:\s*((?:"[^"]+"\s*\|\s*)*"[^"]+")', block):
        event_types.update(re.findall(r'"([^"]+)"', type_expr))
    return event_types


def test_build_event_registry_rejects_duplicate_event_types() -> None:
    noop = EventFoldSpec(lambda _snapshot, _event: None)
    with pytest.raises(ValueError, match="Duplicate stage event handler: sprite.show"):
        build_event_registry({"sprite.show": noop}, {"sprite.show": noop})


def test_replay_observed_events_are_registered() -> None:
    assert REPLAY_OBSERVED_EVENTS <= set(STAGE_EVENT_REGISTRY)


def test_backend_registry_matches_frontend_chat_stage_event_union() -> None:
    ts_event_types = _extract_ts_stage_event_types()
    assert len(ts_event_types) >= 58
    assert set(STAGE_EVENT_REGISTRY) == ts_event_types - FRONTEND_ONLY_EVENTS


def test_stage_events_modules_stay_compact() -> None:
    files = [EVENT_SINK_PATH, *sorted(STAGE_EVENTS_DIR.glob("*.py"))]
    assert len(files) >= 10
    for path in files:
        line_count = len(path.read_text(encoding="utf-8").splitlines())
        assert line_count <= 250, f"{path.relative_to(REPO_ROOT)} exceeded 250 lines ({line_count})"


def test_unknown_event_advances_seq_without_mutating_other_fields() -> None:
    snapshot = make_empty_chat_snapshot()
    updated = fold_event_into_snapshot(
        snapshot,
        {"type": "unknown.custom.event", "seq": 17},
    )
    assert updated["eventSeq"] == 17
    assert updated["status"] == "idle"


def test_invalid_snapshot_payload_preserves_seq() -> None:
    snapshot = make_empty_chat_snapshot()
    snapshot["eventSeq"] = 9
    updated = fold_event_into_snapshot(
        snapshot,
        {"type": "snapshot", "seq": 99, "snapshot": "not-a-dict"},
    )
    assert updated["eventSeq"] == 9


def test_project_replay_frame_strips_transitions_and_sets_restore_mode() -> None:
    snapshot = fold_event_into_snapshot(
        make_empty_chat_snapshot(),
        {
            "type": "sprite.show",
            "characterName": "Mio",
            "url": "/api/media?path=mio.png",
            "slot": 1,
            "scale": 1.0,
            "seq": 2,
        },
    )
    snapshot["sprites"][0]["transitions"] = [{"from": "a", "to": "b"}]
    projected = project_replay_frame(snapshot)
    assert projected["sprites"][0]["id"] == "Mio"
    assert projected["sprites"][0]["applyMode"] == "restore"
    assert "transitions" not in projected["sprites"][0]


def test_ambient_layer_explicit_empty_audio_url_clears_but_omitted_preserves() -> None:
    started = fold_event_into_snapshot(
        make_empty_chat_snapshot(),
        {
            "type": "ambient.start",
            "key": "rain",
            "url": "/api/media?path=rain.webm",
            "audioUrl": "/api/media?path=rain.wav",
            "layer": "back",
            "seq": 1,
        },
    )
    omitted = fold_event_into_snapshot(
        started,
        {"type": "ambient.layer", "key": "rain", "layer": "front", "seq": 2},
    )
    assert omitted["ambientEffects"][0]["layer"] == "front"
    assert omitted["ambientEffects"][0]["audioUrl"] == "/api/media?path=rain.wav"

    cleared = fold_event_into_snapshot(
        omitted,
        {"type": "ambient.layer", "key": "rain", "layer": "back", "audioUrl": "", "seq": 3},
    )
    assert cleared["ambientEffects"][0]["layer"] == "back"
    assert cleared["ambientEffects"][0]["audioUrl"] == ""


@pytest.mark.parametrize(
    ("initial_status", "expected_status"),
    [
        ("generating", "idle"),
        ("streaming", "idle"),
        ("speaking", "idle"),
        ("paused", "paused"),
        ("listening", "listening"),
        ("replaying", "replaying"),
    ],
)
def test_reply_finished_clears_active_reply_statuses_and_preserves_paused_listening(
    initial_status: str, expected_status: str
) -> None:
    snapshot = make_empty_chat_snapshot()
    snapshot["status"] = initial_status
    snapshot["activePlayback"] = {"playbackId": "p1"}

    updated = fold_event_into_snapshot(snapshot, {"type": "reply.finished", "seq": 5})
    assert updated["activePlayback"] is None
    assert updated["status"] == expected_status


def test_story_progress_ignores_events_before_story_state_exists() -> None:
    snapshot = make_empty_chat_snapshot()
    updated = fold_event_into_snapshot(
        snapshot,
        {
            "type": "story.node.entered",
            "payload": {"nodeId": "intro"},
            "revision": 1,
            "seq": 4,
        },
    )
    assert "story" not in updated

    with_story = fold_event_into_snapshot(
        updated,
        {
            "type": "story.state.replace",
            "story": {"currentNodeId": "intro"},
            "seq": 5,
        },
    )
    progressed = fold_event_into_snapshot(
        with_story,
        {
            "type": "story.node.unlocked",
            "payload": {"nodeId": "gate"},
            "revision": 2,
            "seq": 6,
        },
    )
    assert progressed["story"]["lastEvent"] == {
        "type": "story.node.unlocked",
        "payload": {"nodeId": "gate"},
        "revision": 2,
    }


def test_plugin_page_present_folds_slot_layer_fields_and_caps_per_plugin() -> None:
    snapshot = make_empty_chat_snapshot()
    for idx in range(5):
        snapshot = fold_event_into_snapshot(
            snapshot,
            {
                "type": "plugin.page.present",
                "pluginId": "demo.plugin",
                "pageId": f"layer-{idx}",
                "presentationId": f"pres-{idx}",
                "mode": "layer",
                "slot": "hud" if idx % 2 == 0 else "backdrop",
                "order": idx * 10,
                "replaces": ["sprites", "input"],  # "input" must be filtered out non-strictly
                "pointerMode": "none",
                "region": {"kind": "dock", "anchor": "top-left", "width": "240px"},
                "chrome": "pill",
                "seq": idx + 1,
            },
        )

    presentations = snapshot["pluginPagePresentations"]
    assert [item["presentationId"] for item in presentations] == [
        "pres-1",
        "pres-2",
        "pres-3",
        "pres-4",
    ]
    assert presentations[-1]["mode"] == "layer"
    assert presentations[-1]["slot"] == "hud"
    assert presentations[-1]["replaces"] == ["sprites"]
    assert presentations[-1]["region"] == {"kind": "dock", "anchor": "top-left", "width": "240px"}

    after_dismiss = fold_event_into_snapshot(
        snapshot,
        {
            "type": "plugin.page.dismiss",
            "pluginId": "demo.plugin",
            "presentationId": "pres-2",
            "seq": 6,
        },
    )
    assert [item["presentationId"] for item in after_dismiss["pluginPagePresentations"]] == [
        "pres-1",
        "pres-3",
        "pres-4",
    ]


def test_asr_state_folds_client_audio_source_and_clears_on_pause_or_local() -> None:
    snapshot = make_empty_chat_snapshot()
    client_running = fold_event_into_snapshot(
        snapshot,
        {
            "type": "asr.state",
            "enabled": True,
            "loading": False,
            "running": True,
            "audioSource": "client",
            "ownerRendererId": "renderer-mobile-1",
            "seq": 1,
        },
    )
    assert client_running["asrEnabled"] is True
    assert client_running["asrRunning"] is True
    assert client_running["asrAudioSource"] == "client"
    assert client_running["asrOwnerRendererId"] == "renderer-mobile-1"

    local_default = fold_event_into_snapshot(
        client_running,
        {
            "type": "asr.state",
            "enabled": True,
            "loading": False,
            "running": True,
            "seq": 2,
        },
    )
    assert "asrAudioSource" not in local_default
    assert "asrOwnerRendererId" not in local_default

    disabled = fold_event_into_snapshot(
        client_running,
        {
            "type": "asr.state",
            "enabled": False,
            "loading": False,
            "running": False,
            "audioSource": "client",
            "ownerRendererId": "renderer-mobile-1",
            "seq": 3,
        },
    )
    assert disabled["asrEnabled"] is False
    assert "asrAudioSource" not in disabled
    assert "asrOwnerRendererId" not in disabled


def test_sprite_show_replaces_legacy_slotless_sprite_occupying_target_slot() -> None:
    snapshot = make_empty_chat_snapshot()
    snapshot["sprites"] = [
        {"id": "Alice", "label": "Alice", "characterName": "Alice", "path": "media://alice.png"},
        {"id": "Bob", "label": "Bob", "characterName": "Bob", "path": "media://bob.png"},
        {"id": "Carol", "label": "Carol", "characterName": "Carol", "path": "media://carol.png"},
    ]

    replaced = fold_event_into_snapshot(
        snapshot,
        {
            "type": "sprite.show",
            "characterName": "Dave",
            "url": "media://dave.png",
            "slot": 2,
            "scale": 1.0,
            "seq": 2,
        },
    )
    assert [(item["characterName"], item["slot"]) for item in replaced["sprites"]] == [
        ("Alice", 0),
        ("Bob", 1),
        ("Dave", 2),
    ]

    updated_mid = fold_event_into_snapshot(
        replaced,
        {
            "type": "sprite.show",
            "characterName": "Eve",
            "url": "media://eve.png",
            "slot": 1,
            "scale": 1.0,
            "seq": 3,
        },
    )
    assert [(item["characterName"], item["slot"]) for item in updated_mid["sprites"]] == [
        ("Alice", 0),
        ("Dave", 2),
        ("Eve", 1),
    ]
