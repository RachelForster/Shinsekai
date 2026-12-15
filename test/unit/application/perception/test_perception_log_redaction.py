"""Perception logs say how much and when, never what (review item S01).

Subtitles, selected text, screen summaries and bubbles are personal content. At INFO and
DEBUG the logs may carry lengths, timings, frame numbers or a per-run tag only.
"""

from __future__ import annotations

import logging
import time
from types import SimpleNamespace

import pytest

from application.perception.hooks import PerceptionAutoHooks
from application.perception.privacy.log_redaction import text_fingerprint
from core.chat_history.identity import CHAT_TURN_ID
from core.perception.cache import RPInputCache
from core.perception.gatekeeper import PerceptionGatekeeper
from core.perception.models import PerceptionDigestResult, ReflexDecision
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

SUBTITLE = "SUBTITLE-4410 meet me at the station"
SELECTION = "SELECTED-9921 account recovery words"
DIGEST = "DIGEST-1180 a letter from the bank is open"
BARK = "BARK-5501 that balance looks low"


class _TalkativeClient(FakeClient):
    def decide(self, snapshot, _cfg, **kwargs):
        self.decisions.append({"frame": snapshot.frame, **kwargs})
        return PerceptionDigestResult(
            digest=DIGEST,
            salience=0.9,
            reflex=ReflexDecision(act=True, sprite_id=None, bark=BARK),
        )


def _assert_redacted(caplog: pytest.LogCaptureFixture, *secrets: str) -> None:
    assert caplog.records, "the pipeline should still log what happened"
    for secret in secrets:
        assert secret not in caplog.text
        assert all(secret not in repr(getattr(record, "args", "")) for record in caplog.records)


def test_fingerprint_keeps_length_and_drops_text() -> None:
    tag = text_fingerprint(SELECTION)
    assert tag.startswith(f"len={len(SELECTION)} tag=")
    assert SELECTION not in tag and "SELECTED" not in tag
    assert tag == text_fingerprint(SELECTION) != text_fingerprint(SUBTITLE)
    assert text_fingerprint("") == "len=0"


def test_decisions_reactions_and_readings_are_logged_without_their_text(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    desktop = FakeDesktop(focused=SHARED_WINDOW.handle)
    probe = FakeProbe(desktop, {SHARED_WINDOW.handle: SELECTION})
    client = _TalkativeClient()
    applied: list[str] = []
    coord = make_coordinator(
        api_config(perception_reflex_enabled=True, perception_reflex_cooldown_sec=1.0),
        desktop=desktop,
        probe=probe,
        client=client,
    )
    coord._apply_reflex = lambda _name, _sprite, bark: applied.append(bark)
    share(coord)

    # A legitimate selection inside the shared window is read and bubbled, but not logged.
    observed = drag_select(coord, probe, (100, 400), (400, 404), at=100.0)
    assert observed is not None and observed.text == SELECTION

    frame = text_frame(SUBTITLE, mode="bottom")
    coord.ingest(
        {
            "source": "screen_share",
            "screenShareActive": True,
            "imageBase64": frame.image_base64,
            "capturedAtMs": time.time() * 1000,
            "width": 64,
            "height": 36,
        }
    )
    coord.start()
    try:
        deadline = time.monotonic() + 5.0
        while not (client.decisions and client.ocr_results) and time.monotonic() < deadline:
            time.sleep(0.02)
        time.sleep(0.1)
    finally:
        coord.stop()

    assert client.decisions and SUBTITLE in client.ocr_results
    assert any("SELECTED-9921" in bark for bark in applied)  # the bubble shows the start of it
    assert any(record.getMessage().startswith("Perception decision") for record in caplog.records)
    _assert_redacted(caplog, SUBTITLE, SELECTION, DIGEST, BARK, "SELECTED-9921", "BARK-5501")


def test_the_context_handed_to_the_chat_model_is_logged_as_a_length(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG)
    cache = RPInputCache()
    hooks = PerceptionAutoHooks(rp_input_cache=cache, gatekeeper=PerceptionGatekeeper())
    cache.record_decision(PerceptionDigestResult(digest=DIGEST, salience=0.92))
    cache.record_screen_text(SUBTITLE, captured_at=time.time())
    cache.record_highlighted_text(SELECTION, captured_at=time.time())
    assert hooks.prepare_turn("manual", "user")

    user = {"role": "user", CHAT_TURN_ID: "manual", "source": "user", "content": "what is on screen?"}
    hooks.before_chat(SimpleNamespace(messages=[user]))  # type: ignore[arg-type]

    assert DIGEST in user["content"] and SELECTION in user["content"]
    (record,) = [r for r in caplog.records if r.getMessage().startswith("Perception context attached")]
    assert "len=" in record.getMessage()
    _assert_redacted(caplog, SUBTITLE, SELECTION, DIGEST)
