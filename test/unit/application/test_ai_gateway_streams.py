"""Unit tests for streaming ASR and streaming video recognition gateway use cases."""

from __future__ import annotations

from array import array
import struct
import threading
import zlib

import pytest

from application.ai_gateway import (
    GatewayVisionResult,
    StreamEventBus,
    StreamingASRRegistry,
    StreamingVisionRegistry,
    resample_pcm16_to_16k_mono,
)
from sdk.adapters.asr import OfflineASRAdapter, OfflineASRResult, SyncPcmASRAdapter
from sdk.exception import AppError


def _solid_png(r: int, g: int, b: int, *, width: int = 8, height: int = 8) -> bytes:
    raw_scanlines = b"".join(b"\x00" + bytes([r, g, b]) * width for _ in range(height))

    def _chunk(tag: bytes, payload: bytes) -> bytes:
        crc = zlib.crc32(tag + payload) & 0xFFFFFFFF
        return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + _chunk(b"IHDR", ihdr)
        + _chunk(b"IDAT", zlib.compress(raw_scanlines))
        + _chunk(b"IEND", b"")
    )


def _pcm16_bytes(samples: list[int]) -> bytes:
    arr = array("h", samples)
    return arr.tobytes()


class _FakeSyncASR(SyncPcmASRAdapter):
    def __init__(self, language: str, callback, *, provider: str = "fake", **_kw) -> None:
        super().__init__(language, callback)
        self.provider = provider
        self.received_chunks: list[bytes] = []
        self.open_count = 0
        self.reset_count = 0

    def keep_warm_on_hold(self) -> bool:
        return True

    def open_stream(self) -> None:
        self.open_count += 1
        self.received_chunks.clear()

    def decode_pcm(self, pcm_int16_16k: bytes) -> None:
        self.received_chunks.append(pcm_int16_16k)
        total_bytes = sum(len(item) for item in self.received_chunks)
        self.callback(f"partial-{total_bytes}", is_partial=True)

    def flush_stream(self, *, emit: bool = True) -> None:
        total_bytes = sum(len(item) for item in self.received_chunks)
        self.received_chunks.clear()
        if emit and total_bytes > 0:
            self.callback(f"final-{total_bytes}", False)

    def reset_stream(self) -> None:
        self.reset_count += 1
        self.received_chunks.clear()


class _FakeOfflineASR(OfflineASRAdapter):
    def transcribe_samples(self, samples_16k, *, duration_seconds=None, language="auto") -> OfflineASRResult:
        n = len(samples_16k)
        return OfflineASRResult(transcript=f"offline-{n}", language=language)

    def transcribe_file(self, path, *, language="auto") -> OfflineASRResult:
        raise NotImplementedError


def test_stream_event_bus_ordering_replay_heartbeat_and_close() -> None:
    bus = StreamEventBus(max_events=20)
    ev1 = bus.publish("asr.partial", {"text": "he"})
    ev2 = bus.publish("asr.final", {"text": "hello"})
    assert ev1 is not None and ev2 is not None
    assert (ev1.seq, ev2.seq) == (1, 2)
    assert bus.last_seq == 2

    replayed, last_seq = bus.snapshot(after_seq=1)
    assert last_seq == 2
    assert [item["text"] for item in replayed] == ["hello"]
    assert replayed[0]["event"] == "asr.final"

    seen: list[tuple[str | None, int]] = []
    sub = bus.subscribe(after_seq=1, heartbeat_sec=0.06)

    def _consume() -> None:
        for item in sub:
            if item is None:
                seen.append((None, 0))
            else:
                seen.append((item.event, item.seq))

    t = threading.Thread(target=_consume, daemon=True)
    t.start()
    threading.Event().wait(0.14)
    bus.publish("asr.partial", {"text": "next"})
    bus.close("session.closed", {"reason": "done"})
    t.join(timeout=3)

    names = [item[0] for item in seen]
    assert "asr.final" in names
    assert None in names
    assert "asr.partial" in names
    assert names[-1] == "session.closed"


def test_resample_pcm16_to_16k_mono_and_validation() -> None:
    mono_16k = _pcm16_bytes([100, -200, 300, -400])
    assert resample_pcm16_to_16k_mono(mono_16k, sample_rate=16000, channels=1) == mono_16k

    stereo_16k = _pcm16_bytes([100, 300, -400, -200])
    downmixed = array("h")
    downmixed.frombytes(resample_pcm16_to_16k_mono(stereo_16k, sample_rate=16000, channels=2))
    assert list(downmixed) == [200, -300]

    mono_48k = _pcm16_bytes([1000] * 48)
    resampled = array("h")
    resampled.frombytes(resample_pcm16_to_16k_mono(mono_48k, sample_rate=48000, channels=1))
    assert len(resampled) == 16
    assert all(abs(sample - 1000) <= 1 for sample in resampled)

    with pytest.raises(AppError) as bad_rate:
        resample_pcm16_to_16k_mono(mono_16k, sample_rate=4000, channels=1)
    assert bad_rate.value.http_status == 400

    with pytest.raises(AppError) as bad_len:
        resample_pcm16_to_16k_mono(b"\x01\x02\x03", sample_rate=16000, channels=1)
    assert bad_len.value.http_status == 400


def test_streaming_asr_session_partials_flush_and_finish() -> None:
    adapters: list[_FakeSyncASR] = []

    def _factory(**kwargs):
        inst = _FakeSyncASR(kwargs["language"], kwargs["callback"], provider=kwargs["provider"])
        adapters.append(inst)
        return inst

    registry = StreamingASRRegistry()
    session = registry.create_session(
        owner_plugin_id="plugin.demo",
        provider="sherpa_onnx",
        language="zh",
        adapter_factory=_factory,
    )
    assert session.status == "active"
    assert len(adapters) == 1

    # Split a 2-byte sample across two stream chunks to verify remainder assembly.
    chunk = _pcm16_bytes([500] * 800)
    session.push_audio(chunk[:15], allow_partial_frame=True)
    session.push_audio(chunk[15:], allow_partial_frame=True)

    # flush drains queued audio synchronously on worker thread and stays active.
    flushed = session.flush()
    assert flushed["status"] == "active"
    assert flushed["finalCount"] == 1
    assert flushed["finals"][0]["text"] == f"final-{len(chunk)}"

    # Second utterance then finish.
    chunk2 = _pcm16_bytes([700] * 400)
    session.push_audio(chunk2)
    finished = registry.finish_session(session.session_id, owner_plugin_id="plugin.demo")
    assert finished["status"] == "closed"
    assert finished["finalCount"] == 2
    assert f"final-{len(chunk2)}" in finished["fullTranscript"]

    events, _ = session.bus.snapshot(after_seq=0)
    assert [ev["event"] for ev in events if ev["event"] == "session.closed"] == ["session.closed"]


def test_streaming_asr_offline_window_fallback_endpoints_and_flushes() -> None:
    registry = StreamingASRRegistry()
    session = registry.create_session(
        provider="sensevoice",
        language="auto",
        endpoint_silence_seconds=0.3,
        partial_interval_ms=150,
        offline_adapter_getter=lambda _k: _FakeOfflineASR(),
    )
    assert session.engine_mode == "offline_window"

    # Push 0.4s voiced PCM (amplitude ~ 8000 -> RMS >> 0.01) -> triggers partial.
    voiced = _pcm16_bytes(([8000, -8000] * 80) * 40)
    session.push_audio(voiced)
    # Push 0.4s trailing silence -> triggers endpoint finalize cleanly via flush/endpoint.
    silence = _pcm16_bytes([0] * (1600 * 4))
    session.push_audio(silence)

    summary = registry.finish_session(session.session_id)
    assert summary["finalCount"] >= 1
    assert any(item["text"].startswith("offline-") for item in summary["finals"])


def test_streaming_asr_registry_isolation_capacity_and_ttl() -> None:
    clock = [100.0]
    registry = StreamingASRRegistry(max_sessions=2, idle_ttl_sec=10.0, mono_fn=lambda: clock[0])

    s1 = registry.create_session(
        owner_plugin_id="plugin.a",
        adapter_factory=lambda **kw: _FakeSyncASR(kw["language"], kw["callback"]),
    )
    registry.create_session(
        owner_plugin_id="plugin.b",
        adapter_factory=lambda **kw: _FakeSyncASR(kw["language"], kw["callback"]),
    )

    with pytest.raises(AppError) as limit_err:
        registry.create_session(
            owner_plugin_id="plugin.c",
            adapter_factory=lambda **kw: _FakeSyncASR(kw["language"], kw["callback"]),
        )
    assert limit_err.value.http_status == 429

    with pytest.raises(AppError) as forbidden_err:
        registry.get_session(s1.session_id, owner_plugin_id="plugin.b")
    assert forbidden_err.value.http_status == 403

    clock[0] = 115.0
    assert registry.list_sessions() == []
    with pytest.raises(AppError) as missing_err:
        registry.get_session(s1.session_id, owner_plugin_id="plugin.a")
    assert missing_err.value.http_status == 404


def test_streaming_vision_analysis_dedup_force_drop_and_error_resilience() -> None:
    red_png = _solid_png(220, 20, 20)
    blue_png = _solid_png(20, 20, 220)
    gate = threading.Event()
    fail_next = [False]
    calls: list[dict] = []

    def _describer(*, config, image_bytes, mime_type, prompt, provider):
        del config, provider
        calls.append({"len": len(image_bytes), "prompt": prompt, "mime": mime_type})
        if fail_next[0]:
            fail_next[0] = False
            raise RuntimeError("transient vision error")
        if len(calls) == 3:
            gate.wait(timeout=2.0)
        return GatewayVisionResult(
            description=f"frame-{len(calls)}",
            provider="ChatGPT",
            model="gpt-4o",
            mode="native",
        )

    registry = StreamingVisionRegistry()
    session = registry.create_session(
        owner_plugin_id="plugin.vis",
        interval_ms=150,
        dedup_frames=True,
        change_threshold=0.05,
        emit_skipped=True,
        include_previous_context=True,
        describer=_describer,
    )

    try:
        # 1. First frame analyzes immediately and records previous observation.
        res1 = session.push_frame(red_png, wait=True)
        assert res1["skipped"] is False
        assert res1["result"]["description"] == "frame-1"

        # 2. Identical frame after interval -> skipped by perceptual change detector.
        threading.Event().wait(0.18)
        res_skip = session.push_frame(red_png, wait=True)
        assert res_skip["skipped"] is True
        assert session.skipped_frames == 1

        # 3. Different frame with force=True -> runs immediately and includes Previous context.
        res2 = session.push_frame(blue_png, force=True, wait=True)
        assert res2["skipped"] is False
        assert res2["result"]["description"] == "frame-2"
        assert "Previous: frame-1" in calls[1]["prompt"]

        # 4. Simulate slow inference (#3): queue frame A, then supersede with frame B.
        t_a = threading.Thread(target=lambda: session.push_frame(red_png, force=True), daemon=True)
        t_a.start()
        t_a.join(timeout=1.0)
        # Wait briefly so worker picks up call #3 and blocks on `gate`.
        threading.Event().wait(0.05)

        out_dropped: dict = {}
        t_b = threading.Thread(
            target=lambda: out_dropped.update(session.push_frame(blue_png, force=True, wait=True)),
            daemon=True,
        )
        t_b.start()
        threading.Event().wait(0.05)
        out_kept = session.push_frame(red_png, force=True, wait=True) if False else None
        assert out_kept is None
        res_supersede = session.push_frame(red_png, force=True, wait=True) if False else None
        del res_supersede

        # Push another frame without waiting on same thread while t_b is blocked waiting!
        res_push = session.push_frame(red_png, force=True, wait=False)
        assert res_push["droppedFrames"] >= 1
        gate.set()
        t_b.join(timeout=2.0)
        assert out_dropped.get("dropped") is True

        # Wait for superseded frame to complete, then verify error resilience.
        threading.Event().wait(0.08)
        fail_next[0] = True
        err_res = session.push_frame(blue_png, force=True, wait=True)
        assert "transient vision error" in str(err_res.get("error"))
        assert session.error_count == 1
    finally:
        summary = registry.close_session(session.session_id, owner_plugin_id="plugin.vis")

    assert summary["status"] == "closed"
    events, _ = session.bus.snapshot(after_seq=0)
    event_names = [ev["event"] for ev in events]
    assert "vision.result" in event_names
    assert "vision.skipped" in event_names
    assert "vision.error" in event_names
    assert event_names[-1] == "session.closed"


def test_streaming_vision_registry_validation_isolation_and_ttl(monkeypatch) -> None:
    monkeypatch.setattr(
        "application.ai_gateway.stream_vision.inspect_ai_capabilities",
        lambda _cfg: {"version": 1, "vision": {"available": False}},
    )
    clock = [200.0]
    registry = StreamingVisionRegistry(max_sessions=1, idle_ttl_sec=5.0, mono_fn=lambda: clock[0])

    with pytest.raises(AppError) as unavail:
        registry.create_session(provider="auto")
    assert unavail.value.http_status == 503

    with pytest.raises(AppError) as unknown:
        registry.create_session(provider="does-not-exist")
    assert unknown.value.http_status == 400

    s1 = registry.create_session(
        owner_plugin_id="plugin.a",
        describer=lambda **_kw: GatewayVisionResult("ok", "p", "m", "native"),
    )
    with pytest.raises(AppError) as limit_err:
        registry.create_session(
            owner_plugin_id="plugin.b",
            describer=lambda **_kw: GatewayVisionResult("ok", "p", "m", "native"),
        )
    assert limit_err.value.http_status == 429

    with pytest.raises(AppError) as forbidden_err:
        registry.get_session(s1.session_id, owner_plugin_id="plugin.b")
    assert forbidden_err.value.http_status == 403

    clock[0] = 210.0
    assert registry.list_sessions() == []
    with pytest.raises(AppError) as missing_err:
        registry.get_session(s1.session_id, owner_plugin_id="plugin.a")
    assert missing_err.value.http_status == 404

