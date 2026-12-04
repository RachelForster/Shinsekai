"""Bounded PCM queue and re-chunking helper for external-audio ASR adapters."""

from __future__ import annotations

import contextlib
import queue
import threading


class ExternalPcmQueue:
    """Thread-safe bounded queue storing 16kHz mono PCM frames for ASR workers."""

    def __init__(self, *, maxsize: int = 64) -> None:
        self._queue: queue.Queue[bytes | None] = queue.Queue(maxsize=maxsize)
        self._pcm_buffer = bytearray()
        self._consume_lock = threading.Lock()

    def clear(self) -> None:
        while True:
            try:
                self._queue.get_nowait()
            except queue.Empty:
                break
        with self._consume_lock:
            self._pcm_buffer.clear()

    def put(self, pcm_bytes: bytes) -> None:
        if not pcm_bytes:
            return
        payload = bytes(pcm_bytes)
        try:
            self._queue.put_nowait(payload)
        except queue.Full:
            with contextlib.suppress(queue.Empty):
                self._queue.get_nowait()
            with contextlib.suppress(queue.Full):
                self._queue.put_nowait(payload)

    def put_stop(self) -> None:
        try:
            self._queue.put_nowait(None)
        except queue.Full:
            with contextlib.suppress(queue.Empty):
                self._queue.get_nowait()
            with contextlib.suppress(queue.Full):
                self._queue.put_nowait(None)

    def get(self, *, timeout: float = 0.05) -> bytes | None:
        return self._queue.get(timeout=timeout)

    def drain_raw(self) -> list[bytes]:
        items: list[bytes] = []
        while True:
            try:
                item = self._queue.get_nowait()
            except queue.Empty:
                break
            if item:
                items.append(item)
        return items

    def slice_frames(
        self,
        data: bytes,
        *,
        frame_bytes: int,
        flush_partial: bool = False,
    ) -> list[bytes]:
        frames: list[bytes] = []
        with self._consume_lock:
            if data:
                self._pcm_buffer.extend(data)
            while len(self._pcm_buffer) >= frame_bytes:
                frames.append(bytes(self._pcm_buffer[:frame_bytes]))
                del self._pcm_buffer[:frame_bytes]
            if flush_partial and len(self._pcm_buffer) >= 2:
                even_len = len(self._pcm_buffer) - (len(self._pcm_buffer) % 2)
                tail = bytes(self._pcm_buffer[:even_len])
                self._pcm_buffer.clear()
                if tail:
                    frames.append(tail)
        return frames
