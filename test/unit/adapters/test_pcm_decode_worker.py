from __future__ import annotations

import threading
import time

from ai.asr.decode_worker import PcmDecodeWorker
from sdk.adapters.asr import SyncPcmASRAdapter


class _RecordingSyncAdapter(SyncPcmASRAdapter):
    def __init__(
        self,
        language: str,
        callback,
        *,
        keep_warm: bool = True,
        pause_on_chunk: bool = False,
        fail_on_decode: bool = False,
    ) -> None:
        super().__init__(language, callback)
        self.keep_warm = keep_warm
        self.pause_on_chunk = pause_on_chunk
        self.fail_on_decode = fail_on_decode
        self.thread_ids: list[int] = []
        self.ops: list[tuple[str, object]] = []
        self.decoded_chunks: list[bytes] = []

    def keep_warm_on_hold(self) -> bool:
        return self.keep_warm

    def _record(self, op: str, detail: object = None) -> None:
        self.thread_ids.append(threading.get_ident())
        self.ops.append((op, detail))

    def open_stream(self) -> None:
        self._record("open")

    def decode_pcm(self, pcm_int16_16k: bytes) -> None:
        self._record("decode", pcm_int16_16k)
        if self.fail_on_decode:
            raise RuntimeError("decode boom")
        self.decoded_chunks.append(pcm_int16_16k)
        if self.pause_on_chunk:
            self.callback("final utterance", False)

    def flush_stream(self, *, emit: bool = True) -> None:
        self._record("flush", emit)
        if emit and self.decoded_chunks:
            self.callback(f"count={len(self.decoded_chunks)}", False)

    def reset_stream(self) -> None:
        self._record("reset")

    def close_stream(self) -> None:
        self._record("close")


def test_decode_worker_serializes_lifecycle_and_drains_on_finish_hold() -> None:
    events: list[tuple[str, bool]] = []
    adapter = _RecordingSyncAdapter("zh", lambda text, is_partial: events.append((text, is_partial)))
    worker = PcmDecodeWorker(adapter, max_queue_chunks=4)
    caller_tid = threading.get_ident()
    try:
        worker.start()
        assert worker.get_status() == "Running"

        worker.feed_audio(b"\x01\x00")
        worker.feed_audio(b"\x02\x00")
        assert worker.finish_hold(cancel=False) is True

        assert adapter.decoded_chunks == [b"\x01\x00", b"\x02\x00"]
        assert events == [("count=2", False)]

        # Cancelled hold and pause drop queued audio without decoding them.
        worker.resume()
        for idx in range(6):  # Exceeds max_queue_chunks=4; drops oldest 2 safely.
            worker.feed_audio(bytes([idx + 1, 0]))
        worker.pause()
        assert len(adapter.decoded_chunks) == 2

        worker.resume()
        worker.feed_audio(b"\x09\x00")
        assert worker.finish_hold(cancel=True) is True
        assert adapter.ops[-1] == ("flush", False)
    finally:
        worker.close()

    assert worker.get_status() == "Stopped"
    assert len(set(adapter.thread_ids)) == 1
    assert adapter.thread_ids[0] != caller_tid


def test_decode_worker_allows_reentrant_pause_from_callback_and_reports_errors() -> None:
    errors: list[tuple[str, str]] = []
    reentrant_done = threading.Event()
    worker_holder: list[PcmDecodeWorker] = []

    def callback(text: str, is_partial: bool) -> None:
        del text, is_partial
        worker_holder[0].pause()
        reentrant_done.set()

    adapter = _RecordingSyncAdapter("en", callback, pause_on_chunk=True)
    worker = PcmDecodeWorker(adapter)
    worker_holder.append(worker)
    try:
        worker.start()
        worker.feed_audio(b"\x01\x00")
        assert reentrant_done.wait(timeout=2.0)
        worker.stop()
    finally:
        worker.close()

    failing = _RecordingSyncAdapter("en", lambda *_a: None, fail_on_decode=True)
    failing_worker = PcmDecodeWorker(
        failing,
        on_error=lambda op, exc: errors.append((op, str(exc))),
    )
    try:
        failing_worker.start()
        failing_worker.feed_audio(b"\x01\x00")
        deadline = time.monotonic() + 2.0
        while not errors and time.monotonic() < deadline:
            time.sleep(0.01)
        assert errors == [("decode", "decode boom")]
    finally:
        failing_worker.close()
