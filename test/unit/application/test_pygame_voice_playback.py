"""The pygame backend reports each voice the way the React stage does: started, then one end.

The real playback controller drives the backend over a fake mixer channel. Receipts are read where
the controller hands them on (its observer's ``playback_receipt``), and the process latency probe
runs on a fake clock to show that a stop the controller asked for is confirmed, not unreceipted.
"""

from __future__ import annotations

import logging
import threading
import time
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from application.runtime import turn_latency
from application.runtime.audio_playback_controller import PlaybackState, VoicePlaybackController
from application.runtime.pygame_voice_playback import PygameVoicePlaybackBackend
from application.runtime.turn_latency import STOP_ACK_EVENT, latency_probe
from application.runtime.turn_latency_playback import watch_playback_latency
from application.runtime.turn_latency_scope import TimingIdentity, timing_scope
from application.runtime.turn_latency_stats import summarize_latency

pytestmark = pytest.mark.unit


class Channel:
    """A mixer channel: busy from ``play`` until the test lets the sound run out or ``stop``."""

    def __init__(self) -> None:
        self.busy = False
        self.played: list[object] = []
        self.stops = 0
        self.broken: Exception | None = None

    def play(self, sound: object) -> None:
        self.played.append(sound)
        self.busy = True

    def stop(self) -> None:
        self.stops += 1
        self.busy = False

    def get_busy(self) -> bool:
        if self.broken is not None:
            raise self.broken
        return self.busy


class Receipts:
    """The controller's observer: every receipt it accepted, as ``(state, live)``."""

    def __init__(self) -> None:
        self.seen: list[tuple[str, str, bool]] = []
        self.changed = threading.Condition()

    def playback_receipt(self, playback_id: str, state, live: bool) -> None:
        with self.changed:
            self.seen.append((playback_id, str(getattr(state, "value", state)), live))
            self.changed.notify_all()

    def wait_for(self, count: int) -> list[tuple[str, str, bool]]:
        with self.changed:
            assert self.changed.wait_for(lambda: len(self.seen) >= count, timeout=2), self.seen
            return list(self.seen)


@pytest.fixture
def channel() -> Channel:
    return Channel()


@pytest.fixture
def ui_updates() -> SimpleNamespace:
    return SimpleNamespace(post_tts_play=MagicMock(), post_tts_skip=MagicMock())


def _controller(channel: Channel, ui_updates, *, sound_factory=None) -> VoicePlaybackController:
    backend = PygameVoicePlaybackBackend(
        channel=channel,
        sound_factory=sound_factory or (lambda path: MagicMock(name=path)),
        ui_updates=ui_updates,
        poll_interval_seconds=0.01,
    )
    return VoicePlaybackController(backend, default_timeout_seconds=5)


def _play(controller: VoicePlaybackController, *, timeout_seconds: float | None = None) -> SimpleNamespace:
    done: dict = {}

    def run() -> None:
        with timing_scope(TimingIdentity(turn_id=1, dialog_id="d-1", segment_index=0)):
            done["result"] = controller.play_and_wait(
                character_name="Mio", audio_path="line.wav", timeout_seconds=timeout_seconds
            )

    thread = threading.Thread(target=run, daemon=True)
    thread.start()
    return SimpleNamespace(thread=thread, done=done)


def _settle_waiters(playback_id: str) -> None:
    """Join the backend's channel watcher, so a receipt it might still send has been sent."""
    for thread in threading.enumerate():
        if thread.name == f"dialog-audio-{playback_id[:8]}":
            thread.join(2)
            assert not thread.is_alive()


def test_a_voice_that_plays_out_reports_started_then_finished(channel, ui_updates) -> None:
    controller = _controller(channel, ui_updates)
    receipts = Receipts()
    controller.observer = receipts
    voice = _play(controller)
    [(playback_id, _, _)] = receipts.wait_for(1)

    channel.busy = False  # the sound ran out
    voice.thread.join(2)
    _settle_waiters(playback_id)

    assert voice.done["result"].state is PlaybackState.FINISHED
    assert receipts.seen == [(playback_id, "started", True), (playback_id, "finished", True)]
    assert channel.stops == 0


def test_a_stopped_voice_reports_interrupted_once_the_channel_is_silent(channel, ui_updates) -> None:
    controller = _controller(channel, ui_updates)
    receipts = Receipts()
    controller.observer = receipts
    voice = _play(controller)
    [(playback_id, _, _)] = receipts.wait_for(1)
    sound = channel.played[0]

    assert controller.interrupt() is True
    voice.thread.join(2)
    _settle_waiters(playback_id)
    controller._backend.stop(SimpleNamespace(playback_id=playback_id))  # stopped once more

    assert voice.done["result"].state is PlaybackState.INTERRUPTED
    # before the fix: only "started"; the stop was synchronous and never reported
    assert receipts.seen == [(playback_id, "started", True), (playback_id, "interrupted", False)]
    assert (channel.stops, sound.stop.call_count) == (1, 1)
    ui_updates.post_tts_skip.assert_called_once_with(playback_id=playback_id)


def test_a_voice_that_timed_out_is_stopped_and_reports_interrupted(channel, ui_updates) -> None:
    controller = _controller(channel, ui_updates)
    receipts = Receipts()
    controller.observer = receipts
    voice = _play(controller, timeout_seconds=0.05)
    voice.thread.join(2)
    [(playback_id, _, _), _] = receipts.wait_for(2)
    _settle_waiters(playback_id)

    assert voice.done["result"].state is PlaybackState.TIMED_OUT
    assert receipts.seen == [(playback_id, "started", True), (playback_id, "interrupted", False)]
    assert channel.stops == 1


def test_a_sound_that_cannot_be_loaded_reports_failed(channel, ui_updates) -> None:
    def unreadable(path: str):
        raise OSError(f"cannot read {path}")

    controller = _controller(channel, ui_updates, sound_factory=unreadable)
    receipts = Receipts()
    controller.observer = receipts
    voice = _play(controller)
    voice.thread.join(2)

    result = voice.done["result"]
    assert (result.state, result.error) == (PlaybackState.FAILED, "cannot read line.wav")
    # before the fix: the exception ended the attempt without any receipt
    assert receipts.seen == [(result.playback_id, "failed", True)]
    assert channel.played == []
    ui_updates.post_tts_play.assert_not_called()


def test_a_channel_that_breaks_while_playing_reports_failed_once(channel, ui_updates) -> None:
    controller = _controller(channel, ui_updates)
    receipts = Receipts()
    controller.observer = receipts
    voice = _play(controller)
    [(playback_id, _, _)] = receipts.wait_for(1)

    channel.broken = RuntimeError("mixer lost")
    voice.thread.join(2)
    _settle_waiters(playback_id)

    result = voice.done["result"]
    assert (result.state, result.error) == (PlaybackState.FAILED, "mixer lost")
    assert receipts.seen == [(playback_id, "started", True), (playback_id, "failed", True)]
    assert channel.stops == 1  # silenced as before, without a second terminal receipt
    ui_updates.post_tts_skip.assert_called_once_with(playback_id=playback_id)


def test_a_finished_voice_sends_nothing_more_when_stopped_late(channel, ui_updates) -> None:
    controller = _controller(channel, ui_updates)
    receipts = Receipts()
    controller.observer = receipts
    voice = _play(controller)
    [(playback_id, _, _)] = receipts.wait_for(1)
    channel.busy = False
    voice.thread.join(2)
    _settle_waiters(playback_id)

    controller._backend.stop(SimpleNamespace(playback_id=playback_id))
    controller._backend.stop(SimpleNamespace(playback_id="another-attempt"))

    assert [state for _, state, _ in receipts.seen] == ["started", "finished"]
    assert channel.stops == 0


def test_an_interrupted_pygame_voice_counts_as_a_receipted_stop(channel, ui_updates, monkeypatch, caplog) -> None:
    monkeypatch.setattr(latency_probe, "_clock", lambda: 100.0)
    latency_probe.reset()
    caplog.set_level(logging.INFO, logger=turn_latency.__name__)
    try:
        latency_probe.begin_turn(1, source="user")
        latency_probe.mark_submitted(1)
        controller = _controller(channel, ui_updates)
        watch_playback_latency(controller)  # as the presentation worker does
        voice = _play(controller)
        deadline = time.monotonic() + 2
        while not channel.played:
            assert time.monotonic() < deadline
            time.sleep(0.005)

        controller.interrupt()
        voice.thread.join(2)

        records = [dict(vars(r)) for r in caplog.records]
        [ack] = [r for r in records if r.get("event") == STOP_ACK_EVENT]
        assert (ack["turn_id"], ack["dialog_id"], ack["state"]) == (1, "d-1", "interrupted")
        stops = summarize_latency(records).stops
        assert (stops.stops, stops.voiced_stops, stops.acked, stops.unreceipted) == (1, 1, 1, 0)
    finally:
        latency_probe.reset()
