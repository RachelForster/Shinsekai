"""Pausing screen capture drops what is queued and stops reading, inferring and speaking (plan §10.4)."""

from __future__ import annotations

import threading
import time
from typing import Any

from application.perception.hooks import PerceptionAutoHooks
from core.chat_history.identity import CHAT_TURN_ID
from core.perception.cache import PERCEPTION_CONTEXT_MARKER
from core.perception.models import PerceptionDigestResult, ReflexDecision
from sdk.hooks import BeforeChatContext
from test.unit.application.perception.privacy_fakes import (
    SHARED_WINDOW,
    FakeClient,
    FakeDesktop,
    FakeProbe,
    api_config,
    drag_select,
    make_coordinator,
    share,
    text_frame,
)

SUBTITLE = "SUBTITLE-2231 queued before the pause"
SELECTION = "SELECTED-7781 private note"
BARK = "BARK-1290 look at that"


class _ReactiveClient(FakeClient):
    def __init__(self, gate: threading.Event | None = None) -> None:
        super().__init__()
        self.gate = gate
        self.entered = threading.Event()

    def decide(self, snapshot, _cfg, **kwargs):
        self.entered.set()
        if self.gate is not None:
            self.gate.wait(timeout=5.0)
        self.decisions.append({"frame": snapshot.frame, **kwargs})
        return PerceptionDigestResult(
            digest="DIGEST-4410 someone opened a door",
            salience=0.95,
            reflex=ReflexDecision(act=True, sprite_id=None, bark=BARK),
        )


def _frame_payload(text: str = SUBTITLE, **extra: Any) -> dict[str, Any]:
    return {
        "source": "screen_share",
        "screenShareActive": True,
        "imageBase64": text_frame(text, mode="bottom").image_base64,
        "capturedAtMs": time.time() * 1000,
        "width": 64,
        "height": 36,
        **extra,
    }


def _pause(coord, paused: bool = True) -> dict[str, Any]:
    return coord.ingest({"screenShareActive": True, "source": "screen_share", "capturePaused": paused})


def _setup(client: FakeClient | None = None, **api: Any):
    desktop = FakeDesktop(focused=SHARED_WINDOW.handle)
    probe = FakeProbe(desktop, {SHARED_WINDOW.handle: SELECTION})
    applied: list[str] = []
    proactive: list[str] = []
    config = api_config(
        perception_reflex_enabled=True,
        perception_reflex_cooldown_sec=1.0,
        perception_proactive_enabled=True,
        **api,
    )
    coord = make_coordinator(config, desktop=desktop, probe=probe, client=client, proactive=proactive)
    coord._apply_reflex = lambda _name, _sprite, bark: applied.append(bark)
    share(coord)
    return coord, probe, applied, proactive


def _context(coord) -> str:
    return coord.rp_input_cache.format_for_rp_context(consume=False, include_recent_events=True)


def test_pausing_drops_the_queued_frame_and_text_at_once() -> None:
    coord, probe, _applied, _proactive = _setup()
    coord.ingest(_frame_payload())
    coord.rp_input_cache.record_screen_text(SUBTITLE, captured_at=time.time())
    assert drag_select(coord, probe, (100, 400), (400, 404), at=100.0) is not None
    assert coord.raw_buffer.has_dirty() and coord._latest_screen_frame is not None
    assert SUBTITLE in _context(coord) and SELECTION in _context(coord)

    state = _pause(coord)

    assert state["capturePaused"] is True
    assert not coord.raw_buffer.has_dirty()
    assert coord._latest_screen_frame is None and coord._latest_visual_screen_frame is None
    assert coord._latest_highlight == (0.0, "") and coord._latest_cursor_ocr == (0.0, "")
    assert SUBTITLE not in _context(coord) and SELECTION not in _context(coord)


def test_nothing_is_read_inferred_or_said_while_paused_and_resuming_starts_again() -> None:
    client = _ReactiveClient()
    coord, probe, applied, proactive = _setup(client)
    _pause(coord)

    coord.ingest(_frame_payload())
    coord.ingest(_frame_payload(ocrOnly=True))
    coord.ingest({"source": "screen_share", "screenShareActive": True, "screenPlaybackAudio": "stopped"})
    coord.ingest({"source": "screen_share", "screenShareActive": True, "event": "boss_appeared"})
    assert drag_select(coord, probe, (100, 400), (400, 404), at=100.0) is None
    assert coord._maybe_fire_reflex(
        ReflexDecision(act=True, bark=BARK),
        character_name="Nanami",
        expressions={},
        sprite_count=0,
        config=coord.current_config(),
    ) is None
    assert coord.proactive_turn_threshold() is None
    plan = coord.ensure_turn_freshness(source="user", user_query="what now?")
    assert not plan.request_fresh_capture and not plan.wait_for_buffer

    coord.start()
    try:
        time.sleep(0.8)
        assert client.decisions == [] and client.ocr_inputs == []
        assert applied == [] and proactive == [] and probe.selection_calls == []
        assert not coord.raw_buffer.has_dirty() and coord._latest_screen_frame is None

        _pause(coord, False)
        coord.ingest(_frame_payload("after resume"))
        deadline = time.monotonic() + 5.0
        while not (client.decisions and client.ocr_inputs) and time.monotonic() < deadline:
            time.sleep(0.02)
    finally:
        coord.stop()
    assert client.decisions and client.ocr_inputs
    assert coord.status_snapshot()["capturePaused"] is False


def test_a_decision_in_flight_when_pausing_is_thrown_away() -> None:
    gate = threading.Event()
    client = _ReactiveClient(gate)
    coord, _probe, applied, proactive = _setup(client)
    coord.ingest(_frame_payload())
    coord.start()
    try:
        assert client.entered.wait(timeout=5.0)
        _pause(coord)
        gate.set()
        time.sleep(0.5)
    finally:
        coord.stop()
    assert applied == [] and proactive == []
    assert "DIGEST-4410" not in _context(coord)


def test_stopping_clearing_or_turning_reactions_off_are_not_a_pause() -> None:
    coord, _probe, _applied, _proactive = _setup()
    coord.clear()
    api = coord._get_api_config()
    api.perception_reflex_enabled = False
    assert coord.status_snapshot()["capturePaused"] is False
    coord.ingest(_frame_payload())
    assert coord._latest_screen_frame is not None  # still capturing

    _pause(coord)
    coord.clear()
    assert coord.status_snapshot()["capturePaused"] is True  # clearing does not resume either

    coord.ingest({"screenShareActive": False, "source": "screen_share"})
    assert coord.status_snapshot()["capturePaused"] is False
    coord.ingest({"source": "screen_share", "capturePaused": True})  # no share running: nothing to pause
    assert coord.status_snapshot()["capturePaused"] is False
    share(coord)
    coord.ingest(_frame_payload())
    assert coord._latest_screen_frame is not None  # a new share starts unpaused


def test_pausing_clears_completed_visual_context_before_next_manual_message() -> None:
    coord, _probe, _applied, _proactive = _setup()
    coord.rp_input_cache.record_decision(
        PerceptionDigestResult(
            digest="DIGEST-4410 private banking dashboard",
            visual_change="cut",
            salience=0.92,
            created_at=time.time(),
        )
    )
    assert "DIGEST-4410" in _context(coord)

    hooks = PerceptionAutoHooks(
        rp_input_cache=coord.rp_input_cache,
        gatekeeper=coord.gatekeeper,
        is_enabled=coord.is_effectively_enabled,
        proactive_threshold=coord.proactive_turn_threshold,
        ensure_freshness=lambda src, query: coord.ensure_turn_freshness(source=src, user_query=query),
    )
    _pause(coord)

    assert coord.rp_input_cache.current_digest == ""
    assert coord.rp_input_cache.scene_anchor == ""
    assert _context(coord) == ""

    assert hooks.prepare_turn("manual-after-pause", "user", user_query="hey") is True
    manual_ctx = BeforeChatContext(
        messages=[{"role": "user", "content": "hey", CHAT_TURN_ID: "manual-after-pause"}],
        tools=[],
        generation_kwargs={},
        stream=False,
    )
    hooks.before_chat(manual_ctx)
    assert manual_ctx.messages[0]["content"] == "hey"
    assert PERCEPTION_CONTEXT_MARKER not in str(manual_ctx.messages[0]["content"])

    direct_ctx = BeforeChatContext(
        messages=[{"role": "user", "content": "hello"}],
        tools=[],
        generation_kwargs={},
        stream=False,
    )
    hooks.before_chat(direct_ctx)
    assert direct_ctx.messages[0]["content"] == "hello"


def test_pausing_invalidates_frozen_unsubmitted_turn_context() -> None:
    coord, _probe, _applied, _proactive = _setup()
    coord.rp_input_cache.record_decision(
        PerceptionDigestResult(
            digest="DIGEST-8821 confidential invoice",
            visual_change="cut",
            salience=0.9,
            created_at=time.time(),
        )
    )
    hooks = PerceptionAutoHooks(
        rp_input_cache=coord.rp_input_cache,
        gatekeeper=coord.gatekeeper,
        is_enabled=coord.is_effectively_enabled,
        proactive_threshold=coord.proactive_turn_threshold,
    )
    assert hooks.prepare_turn("frozen-before-pause", "user") is True
    assert "DIGEST-8821" in coord.rp_input_cache.take_turn_context(
        turn_id="frozen-before-pause", allow_consumed_context=True
    )

    _pause(coord)

    assert (
        coord.rp_input_cache.take_turn_context(turn_id="frozen-before-pause", allow_consumed_context=True)
        == ""
    )
    chat_ctx = BeforeChatContext(
        messages=[{"role": "user", "content": "send later", CHAT_TURN_ID: "frozen-before-pause"}],
        tools=[],
        generation_kwargs={},
        stream=False,
    )
    hooks.before_chat(chat_ctx)
    assert chat_ctx.messages[0]["content"] == "send later"
    assert "DIGEST-8821" not in str(chat_ctx.messages[0]["content"])
