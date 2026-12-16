"""Thread-safe bounded event bus for streaming AI gateway HTTP sessions."""

from __future__ import annotations

from collections import deque
from collections.abc import Iterator, Mapping
from dataclasses import dataclass
import threading
import time
from typing import Any


def now_ms() -> int:
    """Return current Unix epoch timestamp in milliseconds."""
    return int(time.time() * 1000)


@dataclass(frozen=True, slots=True)
class StreamEvent:
    """Immutable sequenced event emitted by a streaming AI gateway session."""

    seq: int
    event: str
    data: dict[str, Any]
    timestamp_ms: int

    def to_dict(self) -> dict[str, Any]:
        payload = dict(self.data)
        payload["event"] = self.event
        payload["seq"] = self.seq
        payload["timestampMs"] = self.timestamp_ms
        return payload


class StreamEventBus:
    """In-memory ring-buffered pub/sub stream with SSE heartbeat support."""

    def __init__(self, *, max_events: int = 256) -> None:
        self._cond = threading.Condition()
        self._events: deque[StreamEvent] = deque(maxlen=max(16, int(max_events)))
        self._seq = 0
        self._closed = False

    @property
    def last_seq(self) -> int:
        with self._cond:
            return self._seq

    @property
    def closed(self) -> bool:
        with self._cond:
            return self._closed

    def publish(self, event: str, data: Mapping[str, Any]) -> StreamEvent | None:
        with self._cond:
            if self._closed:
                return None
            return self._append_locked(event, data)

    def close(
        self,
        event: str = "session.closed",
        data: Mapping[str, Any] | None = None,
    ) -> StreamEvent | None:
        with self._cond:
            if self._closed:
                return None
            final_event: StreamEvent | None = None
            if data is not None:
                final_event = self._append_locked(event, data)
            self._closed = True
            self._cond.notify_all()
            return final_event

    def _append_locked(self, event: str, data: Mapping[str, Any]) -> StreamEvent:
        self._seq += 1
        seq = self._seq
        ts_ms = now_ms()
        payload = dict(data)
        payload["seq"] = seq
        payload["timestampMs"] = ts_ms
        record = StreamEvent(
            seq=seq,
            event=str(event),
            data=payload,
            timestamp_ms=ts_ms,
        )
        self._events.append(record)
        self._cond.notify_all()
        return record

    def events_since(self, after_seq: int = 0) -> list[StreamEvent]:
        cursor = max(0, int(after_seq))
        with self._cond:
            return [item for item in self._events if item.seq > cursor]

    def snapshot(self, *, after_seq: int = 0) -> tuple[list[dict[str, Any]], int]:
        cursor = max(0, int(after_seq))
        with self._cond:
            events = [item.to_dict() for item in self._events if item.seq > cursor]
            return events, self._seq

    def subscribe(
        self,
        *,
        after_seq: int = 0,
        heartbeat_sec: float = 15.0,
    ) -> Iterator[StreamEvent | None]:
        cursor = max(0, int(after_seq))
        interval = max(0.05, float(heartbeat_sec))
        while True:
            with self._cond:
                pending = [item for item in self._events if item.seq > cursor]
                if not pending:
                    if self._closed:
                        return
                    deadline = time.monotonic() + interval
                    while not any(item.seq > cursor for item in self._events) and not self._closed:
                        remaining = deadline - time.monotonic()
                        if remaining <= 0:
                            break
                        self._cond.wait(timeout=remaining)
                    pending = [item for item in self._events if item.seq > cursor]
                    was_closed = self._closed
            if not pending:
                if was_closed:
                    return
                yield None
                continue
            for item in pending:
                cursor = item.seq
                yield item


__all__ = [
    "StreamEvent",
    "StreamEventBus",
    "now_ms",
]
