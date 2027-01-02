"""A voice the backend stopped still gets its renderer's stop receipt through the bridge.

``tts.skip`` takes the voice off the stream snapshot's ``activePlayback`` before the stage can
report that it fell silent. The bridge keeps the stopped voice (and the renderer that owned it)
so that one stop receipt from that renderer still reaches the runtime, where the playback
controller decides what a late receipt means. A receipt is held while it is being sent, so a copy
posted at the same moment is refused, and a send that fails leaves it deliverable for a retry. The
end-to-end cases run the real stream service, the real controller with its frontend backend and
the process latency probe on a fake clock, and summarize the logged records as the latency report
does.
"""

from __future__ import annotations

import asyncio
import logging
import threading
import time
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from application.runtime.audio_playback_controller import (
    FrontendVoicePlaybackBackend,
    PlaybackState,
    VoicePlaybackController,
)
from application.runtime.latency import probe as probe_module
from application.runtime.latency.probe import FIRST_VOICE_EVENT, STOP_ACK_EVENT, latency_probe
from application.runtime.latency.scope import TimingIdentity, timing_scope
from application.runtime.latency.stats import summarize_latency
from frontend_bridge_core.chat_stream import ChatStreamService
from frontend_bridge_core.chat_stream_ownership import MAX_STOPPED_PLAYBACKS

pytestmark = pytest.mark.unit

DESKTOP = "renderer-desktop"
MOBILE = "renderer-mobile"


class _Viewer:
    role = "viewer"

    def __init__(self, renderer_id: str, session_id: str, connected_at: float) -> None:
        self.advertised_ws_url = ""
        self.connected_at = connected_at
        self.renderer_id = renderer_id
        self.session_id = session_id
        self.messages: list[dict] = []

    async def send_json(self, payload: dict) -> None:
        self.messages.append(dict(payload))


class _Producer:
    """The runtime end of the stream: it collects the commands the bridge forwards."""

    role = "producer"

    def __init__(self) -> None:
        self.commands: list[dict] = []

    async def send_json(self, payload: dict) -> None:
        self.commands.append(dict(payload["command"]))

    def take(self) -> list[dict]:
        taken, self.commands = self.commands, []
        return taken


def _bridge() -> SimpleNamespace:
    """A stream session with a desktop renderer (it is given every voice) and a mobile observer."""
    service = ChatStreamService(host="127.0.0.1", bridge_port=8787)
    session_id = service.create_session()["sessionId"]
    producer = _Producer()
    with service._lock:
        session = service._sessions[session_id]
        session.producer = producer
        session.viewers.update({_Viewer(DESKTOP, session_id, 1.0), _Viewer(MOBILE, session_id, 2.0)})
    return SimpleNamespace(service=service, session_id=session_id, session=session, producer=producer)


def _publish(bridge: SimpleNamespace, event: dict) -> None:
    asyncio.run(bridge.service._publish_event(bridge.session_id, event))


def _play(bridge: SimpleNamespace, playback_id: str) -> None:
    _publish(bridge, {"type": "tts.play", "characterName": "Mio", "playbackId": playback_id, "url": "voice.wav"})


def _skip(bridge: SimpleNamespace, playback_id: str) -> None:
    _publish(bridge, {"type": "tts.skip", "playbackId": playback_id})


def _active(bridge: SimpleNamespace) -> dict | None:
    return bridge.service.get_snapshot(bridge.session_id)["activePlayback"]


def _receipt(playback_id: str, state: str, renderer: str = DESKTOP) -> dict:
    """A receipt as the bridge's command handler normalized it."""
    return {
        "type": "audio-playback-signal",
        "payload": {"playbackId": playback_id, "rendererId": renderer, "state": state, "error": ""},
    }


def _signal(bridge: SimpleNamespace, playback_id: str, state: str, renderer: str = DESKTOP) -> bool:
    """The stage posts a receipt; True when the bridge forwarded it."""
    return asyncio.run(bridge.service._send_command(bridge.session_id, _receipt(playback_id, state, renderer)))


# -- the bridge alone ------------------------------------------------------------------------


def test_a_skipped_voice_lets_only_its_owners_one_stop_receipt_through() -> None:
    bridge = _bridge()
    _play(bridge, "voice-1")
    assert _active(bridge)["rendererId"] == DESKTOP
    _skip(bridge, "voice-1")
    assert _active(bridge) is None

    assert _signal(bridge, "voice-1", "interrupted", renderer=MOBILE) is False  # not its renderer
    assert _signal(bridge, "voice-1", "started") is False  # a stopped voice does not start again
    assert _signal(bridge, "never-played", "interrupted") is False
    assert bridge.producer.commands == []

    assert _signal(bridge, "voice-1", "interrupted") is True
    [forwarded] = bridge.producer.take()
    assert forwarded["payload"] == {"playbackId": "voice-1", "rendererId": DESKTOP, "state": "interrupted", "error": ""}

    assert _signal(bridge, "voice-1", "interrupted") is False  # a second stop receipt
    assert _signal(bridge, "voice-1", "finished") is False
    assert bridge.producer.commands == []


def test_a_stop_receipt_for_an_older_voice_leaves_the_newer_voice_in_place() -> None:
    bridge = _bridge()
    _play(bridge, "voice-1")
    _play(bridge, "voice-2")  # the next line plays before the first one's receipt came

    assert _signal(bridge, "voice-1", "interrupted") is True
    assert _active(bridge)["playbackId"] == "voice-2"
    assert _signal(bridge, "voice-1", "finished") is False  # the old voice had its one stop receipt

    assert _signal(bridge, "voice-2", "started") is True
    assert _signal(bridge, "voice-2", "finished") is True
    assert _active(bridge) is None
    assert [command["payload"]["playbackId"] for command in bridge.producer.take()] == ["voice-1", "voice-2", "voice-2"]


def test_a_receipt_that_ended_the_live_voice_is_not_let_through_twice() -> None:
    bridge = _bridge()
    _play(bridge, "voice-1")
    assert _signal(bridge, "voice-1", "finished") is True
    _skip(bridge, "voice-1")  # a stop that comes after the voice already ended

    assert _signal(bridge, "voice-1", "interrupted") is False
    assert len(bridge.producer.take()) == 1


def test_a_voice_no_renderer_owned_has_no_stop_receipt() -> None:
    bridge = _bridge()
    bridge.session.viewers.clear()
    _play(bridge, "voice-1")
    assert _active(bridge)["rendererId"] == ""
    _skip(bridge, "voice-1")

    assert _signal(bridge, "voice-1", "interrupted") is False


def test_the_bridge_forgets_the_oldest_stopped_voices() -> None:
    bridge = _bridge()
    for index in range(MAX_STOPPED_PLAYBACKS + 1):
        _play(bridge, f"voice-{index}")
        _skip(bridge, f"voice-{index}")

    assert _signal(bridge, "voice-0", "interrupted") is False
    assert _signal(bridge, f"voice-{MAX_STOPPED_PLAYBACKS}", "interrupted") is True


# -- receipts whose sends overlap, fail, or never happen ------------------------------------


class _GatedProducer(_Producer):
    """A runtime end whose sends wait at a gate, so receipts posted together are in flight together."""

    def __init__(self) -> None:
        super().__init__()
        self.gate = asyncio.Event()
        self.sending = 0

    async def send_json(self, payload: dict) -> None:
        self.sending += 1
        await self.gate.wait()
        await super().send_json(payload)


class _DroppingProducer(_Producer):
    """A runtime end whose first send breaks, as a dropped connection does."""

    def __init__(self) -> None:
        super().__init__()
        self.drops = 1

    async def send_json(self, payload: dict) -> None:
        if self.drops:
            self.drops -= 1
            raise ConnectionResetError("the runtime went away")
        await super().send_json(payload)


def _voice_to_receipt(bridge: SimpleNamespace, stopped: bool) -> None:
    _play(bridge, "voice-1")
    if stopped:
        _skip(bridge, "voice-1")


VOICE_STATES = pytest.mark.parametrize("stopped", [True, False], ids=["stopped-voice", "live-voice"])


@VOICE_STATES
def test_two_stop_receipts_in_flight_together_forward_only_one(stopped: bool) -> None:
    bridge = _bridge()
    _voice_to_receipt(bridge, stopped)
    producer = bridge.session.producer = _GatedProducer()

    async def post_both() -> list[bool]:
        sends = [
            asyncio.create_task(bridge.service._send_command(bridge.session_id, _receipt("voice-1", state)))
            for state in ("interrupted", "finished")
        ]
        for _ in range(5):
            await asyncio.sleep(0)  # both run as far as they can while the first send waits
        assert producer.sending == 1
        producer.gate.set()
        return list(await asyncio.gather(*sends))

    assert asyncio.run(post_both()) == [True, False]
    [forwarded] = producer.take()
    assert forwarded["payload"]["state"] == "interrupted"
    assert _active(bridge) is None
    assert _signal(bridge, "voice-1", "finished") is False  # the voice had its one stop receipt
    assert producer.commands == []


@VOICE_STATES
def test_a_stop_receipt_whose_send_failed_can_be_sent_again(stopped: bool) -> None:
    bridge = _bridge()
    _voice_to_receipt(bridge, stopped)
    producer = bridge.session.producer = _DroppingProducer()

    with pytest.raises(ConnectionResetError):
        _signal(bridge, "voice-1", "interrupted")
    assert producer.commands == []
    assert (_active(bridge) or {}).get("playbackId") == (None if stopped else "voice-1")

    assert _signal(bridge, "voice-1", "interrupted") is True
    assert len(producer.take()) == 1
    assert _signal(bridge, "voice-1", "interrupted") is False


def test_a_stop_receipt_whose_send_was_cancelled_can_be_sent_again() -> None:
    bridge = _bridge()
    _voice_to_receipt(bridge, stopped=True)
    gated = bridge.session.producer = _GatedProducer()

    async def cancel_while_sending() -> None:
        send = asyncio.create_task(bridge.service._send_command(bridge.session_id, _receipt("voice-1", "interrupted")))
        while not gated.sending:
            await asyncio.sleep(0)
        send.cancel()
        with pytest.raises(asyncio.CancelledError):
            await send

    asyncio.run(cancel_while_sending())
    bridge.session.producer = bridge.producer
    assert _signal(bridge, "voice-1", "interrupted") is True
    assert len(bridge.producer.take()) == 1 and gated.commands == []


class _UnansweredFuture:
    def result(self, timeout=None):
        raise TimeoutError


def _never_published(coroutine, _loop) -> _UnansweredFuture:
    coroutine.close()  # the stream loop never got to it before close_session stopped waiting
    return _UnansweredFuture()


@pytest.mark.parametrize("stream_loop", ["not-running", "publish-timed-out"])
def test_closing_the_session_without_publishing_keeps_the_stopped_voices_receipt(stream_loop: str) -> None:
    bridge = _bridge()
    _play(bridge, "voice-1")
    if stream_loop == "publish-timed-out":
        bridge.service._loop = object()
        with patch("frontend_bridge_core.chat_stream.asyncio.run_coroutine_threadsafe", _never_published):
            bridge.service.close_session(bridge.session_id, reason="closing for test")
    else:
        bridge.service.close_session(bridge.session_id, reason="closing for test")

    snapshot = bridge.service.get_snapshot(bridge.session_id)
    assert (snapshot["sessionClosedReason"], snapshot["activePlayback"]) == ("closing for test", None)
    assert _signal(bridge, "voice-1", "interrupted", renderer=MOBILE) is False
    assert _signal(bridge, "voice-1", "interrupted") is True
    assert _signal(bridge, "voice-1", "interrupted") is False
    assert len(bridge.producer.take()) == 1


# -- end to end: the controller asks for the stop, the stage confirms it through the bridge --


class Clock:
    def __init__(self, now: float = 100.0) -> None:
        self.now = now

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


class _StageEvents:
    """A React stage's presentation updates: each play or skip becomes a stream event."""

    def __init__(self, bridge: SimpleNamespace) -> None:
        self._bridge = bridge

    def post_tts_play(self, character_name: str, audio_path: str, *, playback_id: str = "", volume=None) -> None:
        _publish(self._bridge, {
            "type": "tts.play", "characterName": character_name, "playbackId": playback_id,
            "url": audio_path, "volume": volume,
        })

    def post_tts_skip(self, *, playback_id: str = "") -> None:
        _skip(self._bridge, playback_id)


@pytest.fixture
def clock(monkeypatch, caplog) -> Clock:
    fake = Clock()
    monkeypatch.setattr(latency_probe, "_clock", fake)
    latency_probe.reset()
    caplog.set_level(logging.INFO, logger=probe_module.__name__)
    yield fake
    latency_probe.reset()


@pytest.fixture
def chat() -> SimpleNamespace:
    bridge = _bridge()
    bridge.controller = VoicePlaybackController(
        FrontendVoicePlaybackBackend(_StageEvents(bridge)), default_timeout_seconds=5, observers=(latency_probe,)
    )
    return bridge


def _report(chat: SimpleNamespace, playback_id: str, state: str, renderer: str = DESKTOP) -> bool:
    """The stage reports; each receipt the bridge forwards reaches the controller, as the runtime's
    command handler hands it on. True when the bridge forwarded it."""
    forwarded = _signal(chat, playback_id, state, renderer)
    for command in chat.producer.take():
        payload = command["payload"]
        chat.controller.handle_signal(
            payload["playbackId"], payload["state"], payload["error"], renderer_id=payload["rendererId"]
        )
    return forwarded


def _voice(chat: SimpleNamespace, turn_id: int, dialog_id: str) -> SimpleNamespace:
    """Present one voiced line of ``turn_id``; returns once the bridge gave the voice to a renderer."""
    known = (_active(chat) or {}).get("playbackId")
    done: dict = {}

    def run() -> None:
        with timing_scope(TimingIdentity(turn_id=turn_id, dialog_id=dialog_id)):
            done["result"] = chat.controller.play_and_wait(character_name="Mio", audio_path=f"{dialog_id}.wav")

    thread = threading.Thread(target=run, daemon=True)
    thread.start()
    deadline = time.monotonic() + 2
    while (_active(chat) or {}).get("playbackId") in (None, known):
        assert time.monotonic() < deadline, "the voice never reached the bridge"
        time.sleep(0.005)
    return SimpleNamespace(thread=thread, done=done, playback_id=_active(chat)["playbackId"])


def _begin(turn_id: int) -> None:
    latency_probe.begin_turn(turn_id, source="user")
    latency_probe.mark_submitted(turn_id)


def _records(caplog: pytest.LogCaptureFixture, event: str | None = None) -> list[dict]:
    return [dict(vars(r)) for r in caplog.records if event is None or getattr(r, "event", "") == event]


def test_a_backend_stop_is_confirmed_by_the_stage_and_counted_as_receipted(chat, clock, caplog) -> None:
    _begin(1)
    voice = _voice(chat, 1, "d-1")
    assert _report(chat, voice.playback_id, "started")
    clock.advance(1.0)

    chat.controller.interrupt()  # the backend stops the voice: tts.skip clears activePlayback
    clock.advance(0.05)
    latency_probe.interrupted(1, 0.05)  # the turn service's interrupt record
    voice.thread.join(2)
    assert voice.done["result"].state is PlaybackState.INTERRUPTED
    assert _active(chat) is None

    clock.advance(0.2)
    assert _report(chat, voice.playback_id, "interrupted") is True

    [ack] = _records(caplog, STOP_ACK_EVENT)
    assert (ack["playback_id"], ack["chat_turn_id"], ack["dialog_id"], ack["stop_to_ack_ms"]) == (
        voice.playback_id, 1, "d-1", 250.0,
    )
    report = summarize_latency(_records(caplog))
    assert (report.stops.stops, report.stops.acked, report.stops.unreceipted) == (1, 1, 0)
    [row] = [r for r in report.rows if r.field == "interrupt_to_ack_ms"]
    assert (row.count, row.p50_ms) == (1, 250.0)


def test_an_older_turns_receipts_never_reach_the_newer_turns_voice(chat, clock, caplog) -> None:
    _begin(1)
    first = _voice(chat, 1, "d-1")
    assert _report(chat, first.playback_id, "started")
    chat.controller.interrupt()
    first.thread.join(2)

    chat.controller.prepare_next()
    _begin(2)
    clock.advance(0.5)
    second = _voice(chat, 2, "d-2")
    assert _report(chat, second.playback_id, "started")

    clock.advance(0.3)  # the first voice's stop receipt comes while the second voice plays
    assert _report(chat, first.playback_id, "interrupted") is True
    assert second.thread.is_alive() and chat.controller.is_active()
    assert not chat.controller.interrupt_event.is_set()  # the newer line is not skipped
    assert _active(chat)["playbackId"] == second.playback_id

    assert _report(chat, first.playback_id, "interrupted") is False  # repeated
    assert _report(chat, first.playback_id, "finished") is False
    assert _report(chat, first.playback_id, "started") is False
    assert _report(chat, second.playback_id, "finished", renderer=MOBILE) is False
    assert second.thread.is_alive()

    assert _report(chat, second.playback_id, "finished") is True
    second.thread.join(2)
    assert second.done["result"].state is PlaybackState.FINISHED

    acks = [(r["playback_id"], r["chat_turn_id"], r["stop_to_ack_ms"]) for r in _records(caplog, STOP_ACK_EVENT)]
    assert acks == [(first.playback_id, 1, 800.0)]
    voices = [(r["playback_id"], r["chat_turn_id"]) for r in _records(caplog, FIRST_VOICE_EVENT)]
    assert voices == [(first.playback_id, 1), (second.playback_id, 2)]
    stops = summarize_latency(_records(caplog)).stops
    assert (stops.stops, stops.acked, stops.unreceipted) == (1, 1, 0)
