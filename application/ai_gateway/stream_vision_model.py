"""Streaming video frame change detection and per-session worker execution."""

from __future__ import annotations

from collections import deque
from collections.abc import Callable
from dataclasses import dataclass, field
import hashlib
import io
import threading
import time
from typing import Any

from application.ai_gateway.describe_vision import (
    MAX_VISION_IMAGE_BYTES,
    GatewayVisionResult,
    describe_gateway_vision,
    sniff_image_mime_type,
)
from application.ai_gateway.stream_events import StreamEventBus, now_ms
from sdk.exception import AppError
from sdk.host.path_utils import reject_control_chars

DEFAULT_VISION_INTERVAL_MS = 1500
MIN_VISION_INTERVAL_MS = 100
MAX_VISION_INTERVAL_MS = 60000
DEFAULT_VISION_CHANGE_THRESHOLD = 0.025
DEFAULT_VISION_HISTORY = 32


def _clean_optional_prompt(prompt: Any) -> str:
    raw = str(prompt or "").strip()
    if not raw:
        return ""
    try:
        return reject_control_chars(raw, field="prompt")[:4000]
    except ValueError as exc:
        raise AppError(
            "ai_gateway.invalid_parameter",
            params={"field": "prompt"},
            fallback_message=str(exc),
            http_status=400,
        ) from exc


def _frame_signature(image_bytes: bytes) -> tuple[str, bytes]:
    try:
        from PIL import Image

        with Image.open(io.BytesIO(image_bytes)) as img:
            gray = img.convert("L").resize((16, 16))
            return ("luma16", bytes(gray.getdata()))
    except Exception:
        return ("sha256", hashlib.sha256(image_bytes).digest())


def _frame_diff_score(
    prev_sig: tuple[str, bytes] | None,
    curr_sig: tuple[str, bytes],
) -> float:
    if prev_sig is None:
        return 1.0
    if prev_sig[0] == "luma16" and curr_sig[0] == "luma16" and len(prev_sig[1]) == len(curr_sig[1]):
        diff_sum = sum(abs(a - b) for a, b in zip(prev_sig[1], curr_sig[1]))
        return float(diff_sum) / float(len(prev_sig[1]) * 255.0)
    return 0.0 if prev_sig == curr_sig else 1.0


@dataclass(frozen=True, slots=True)
class VisionStreamResult:
    """Single recognized frame summary from a streaming vision session."""

    session_id: str
    frame_index: int
    analysis_index: int
    description: str
    provider: str
    model: str
    mode: str
    change_score: float
    latency_ms: int
    captured_at_ms: int
    timestamp_ms: int

    def to_dict(self) -> dict[str, Any]:
        return {
            "sessionId": self.session_id,
            "frameIndex": self.frame_index,
            "analysisIndex": self.analysis_index,
            "description": self.description,
            "provider": self.provider,
            "model": self.model,
            "mode": self.mode,
            "changeScore": self.change_score,
            "latencyMs": self.latency_ms,
            "capturedAtMs": self.captured_at_ms,
            "timestampMs": self.timestamp_ms,
        }


@dataclass(slots=True)
class _PendingFrame:
    image_bytes: bytes
    mime_type: str
    prompt: str
    frame_index: int
    captured_at_ms: int
    force: bool = False
    done_event: threading.Event | None = None
    wait_outcome: dict[str, Any] | None = None


@dataclass(slots=True)
class StreamingVisionSession:
    """Stateful real-time video frame recognition session backed by vision gateway."""

    session_id: str
    config: Any = None
    owner_plugin_id: str | None = None
    provider: str = "auto"
    prompt: str = ""
    interval_ms: int = DEFAULT_VISION_INTERVAL_MS
    dedup_frames: bool = True
    change_threshold: float = DEFAULT_VISION_CHANGE_THRESHOLD
    emit_skipped: bool = False
    include_previous_context: bool = False
    max_history: int = DEFAULT_VISION_HISTORY
    status: str = "active"
    created_at_ms: int = field(default_factory=now_ms)
    updated_at_ms: int = field(default_factory=now_ms)
    last_activity_mono: float = field(default_factory=time.monotonic)
    received_frames: int = 0
    analyzed_frames: int = 0
    dropped_frames: int = 0
    skipped_frames: int = 0
    error_count: int = 0
    latest_result: VisionStreamResult | None = None
    recent_results: deque[VisionStreamResult] = field(
        default_factory=lambda: deque(maxlen=DEFAULT_VISION_HISTORY)
    )
    bus: StreamEventBus = field(default_factory=StreamEventBus)
    describer: Callable[..., GatewayVisionResult] | None = field(default=None, repr=False)
    mono_fn: Callable[[], float] = field(default=time.monotonic, repr=False)
    _cond: threading.Condition = field(default_factory=threading.Condition, repr=False)
    _pending: _PendingFrame | None = field(default=None, repr=False)
    _stop_flag: bool = field(default=False, repr=False)
    _thread: threading.Thread | None = field(default=None, repr=False)
    _last_analysis_mono: float = field(default=0.0, repr=False)
    _last_analyzed_sig: tuple[str, bytes] | None = field(default=None, repr=False)

    def start(self) -> None:
        with self._cond:
            if self._thread is not None and self._thread.is_alive():
                return
            self._stop_flag = False
            self.recent_results = deque(maxlen=max(1, int(self.max_history)))
            thread = threading.Thread(
                target=self._worker_loop,
                name=f"shinsekai-vision-{self.session_id[-8:]}",
                daemon=True,
            )
            self._thread = thread
            thread.start()

    def _effective_prompt(self, frame_prompt: str) -> str:
        clean_frame = str(frame_prompt or "").strip()
        if clean_frame:
            return clean_frame
        base = self.prompt
        if self.include_previous_context and self.latest_result is not None:
            if not base:
                from ai.vision.service import DEFAULT_IMAGE_PROMPT

                base = DEFAULT_IMAGE_PROMPT
            prev = self.latest_result.description.replace("\n", " ").strip()[:400]
            if prev:
                return f"Previous: {prev}\n{base}"
        return base

    def _resolve_waiter(self, pending: _PendingFrame, outcome: dict[str, Any]) -> None:
        pending.wait_outcome = outcome
        if pending.done_event is not None:
            pending.done_event.set()

    def _worker_loop(self) -> None:
        while True:
            with self._cond:
                while not self._stop_flag and self._pending is None:
                    self._cond.wait()
                if self._stop_flag:
                    leftover = self._pending
                    self._pending = None
                    if leftover is not None:
                        self._resolve_waiter(leftover, {"dropped": True, "frameIndex": leftover.frame_index})
                    return

                interval_sec = float(self.interval_ms) / 1000.0
                while not self._stop_flag and self._pending is not None:
                    if self._pending.force or self._last_analysis_mono <= 0.0:
                        break
                    remaining = (self._last_analysis_mono + interval_sec) - self.mono_fn()
                    if remaining <= 0.0:
                        break
                    self._cond.wait(timeout=remaining)

                if self._stop_flag:
                    leftover = self._pending
                    self._pending = None
                    if leftover is not None:
                        self._resolve_waiter(leftover, {"dropped": True, "frameIndex": leftover.frame_index})
                    return

                pending = self._pending
                self._pending = None
                if pending is None:
                    continue
                prev_sig = self._last_analyzed_sig
                effective_prompt = self._effective_prompt(pending.prompt)

            sig = _frame_signature(pending.image_bytes)
            diff = _frame_diff_score(prev_sig, sig)
            rounded_diff = round(diff, 4)

            if (
                self.dedup_frames
                and not pending.force
                and prev_sig is not None
                and diff < self.change_threshold
            ):
                with self._cond:
                    self.skipped_frames += 1
                    self.updated_at_ms = now_ms()
                    latest_dict = self.latest_result.to_dict() if self.latest_result else None
                    sid = self.session_id
                if self.emit_skipped:
                    self.bus.publish(
                        "vision.skipped",
                        {
                            "sessionId": sid,
                            "frameIndex": pending.frame_index,
                            "changeScore": rounded_diff,
                            "reason": "unchanged",
                        },
                    )
                self._resolve_waiter(
                    pending,
                    {
                        "skipped": True,
                        "frameIndex": pending.frame_index,
                        "changeScore": rounded_diff,
                        "latestResult": latest_dict,
                    },
                )
                continue

            started_mono = self.mono_fn()
            with self._cond:
                self._last_analysis_mono = started_mono

            try:
                fn = self.describer if callable(self.describer) else describe_gateway_vision
                raw_result = fn(
                    config=self.config,
                    image_bytes=pending.image_bytes,
                    mime_type=pending.mime_type,
                    prompt=effective_prompt,
                    provider=None if self.provider.lower() == "auto" else self.provider,
                )
            except AppError as exc:
                self._handle_worker_error(pending, str(exc), exc.error_code or "ai_gateway.vision_failed")
                continue
            except Exception as exc:
                self._handle_worker_error(pending, str(exc), "ai_gateway.vision_failed")
                continue

            latency_ms = max(0, int(round((self.mono_fn() - started_mono) * 1000.0)))
            ts_ms = now_ms()
            with self._cond:
                self._last_analyzed_sig = sig
                self.analyzed_frames += 1
                record = VisionStreamResult(
                    session_id=self.session_id,
                    frame_index=pending.frame_index,
                    analysis_index=self.analyzed_frames,
                    description=str(getattr(raw_result, "description", "") or ""),
                    provider=str(getattr(raw_result, "provider", "") or ""),
                    model=str(getattr(raw_result, "model", "") or ""),
                    mode=str(getattr(raw_result, "mode", "") or ""),
                    change_score=rounded_diff,
                    latency_ms=latency_ms,
                    captured_at_ms=pending.captured_at_ms,
                    timestamp_ms=ts_ms,
                )
                self.latest_result = record
                self.recent_results.append(record)
                self.updated_at_ms = ts_ms
                result_dict = record.to_dict()
            self.bus.publish("vision.result", result_dict)
            self._resolve_waiter(pending, {"skipped": False, "result": result_dict})

    def _handle_worker_error(self, pending: _PendingFrame, message: str, error_code: str) -> None:
        with self._cond:
            self.error_count += 1
            self.updated_at_ms = now_ms()
            sid = self.session_id
        self.bus.publish(
            "vision.error",
            {
                "sessionId": sid,
                "frameIndex": pending.frame_index,
                "error": message,
                "errorCode": error_code,
            },
        )
        self._resolve_waiter(
            pending,
            {"error": message, "errorCode": error_code, "frameIndex": pending.frame_index},
        )

    def push_frame(
        self,
        image_bytes: bytes,
        *,
        mime_type: str = "",
        prompt: str = "",
        captured_at_ms: int | None = None,
        force: bool = False,
        wait: bool = False,
        wait_timeout_sec: float = 30.0,
    ) -> dict[str, Any]:
        if not image_bytes:
            raise AppError(
                "ai_gateway.invalid_image",
                fallback_message="Video frame image payload is empty.",
                http_status=400,
            )
        if len(image_bytes) > MAX_VISION_IMAGE_BYTES:
            raise AppError(
                "ai_gateway.payload_too_large",
                params={"maxBytes": MAX_VISION_IMAGE_BYTES},
                fallback_message="Video frame exceeds maximum allowed size (16 MiB).",
                http_status=413,
            )
        clean_prompt = _clean_optional_prompt(prompt)

        resolved_mime = str(mime_type or "").strip() or sniff_image_mime_type(image_bytes)
        cap_ms = int(captured_at_ms) if captured_at_ms is not None else now_ms()
        wait_evt = threading.Event() if wait else None

        with self._cond:
            if self.status != "active":
                raise AppError(
                    "ai_gateway.vision_stream_closed",
                    params={"sessionId": self.session_id},
                    fallback_message=f"Vision stream session {self.session_id!r} is closed.",
                    http_status=409,
                )
            self.received_frames += 1
            frame_idx = self.received_frames
            self.last_activity_mono = self.mono_fn()
            self.updated_at_ms = now_ms()
            if self._pending is not None:
                self.dropped_frames += 1
                superseded = self._pending
                self._resolve_waiter(superseded, {"dropped": True, "frameIndex": superseded.frame_index})
            pending = _PendingFrame(
                image_bytes=image_bytes,
                mime_type=resolved_mime,
                prompt=clean_prompt,
                frame_index=frame_idx,
                captured_at_ms=cap_ms,
                force=bool(force),
                done_event=wait_evt,
            )
            self._pending = pending
            self._cond.notify_all()
            snapshot = self.to_dict()

        if wait_evt is not None:
            finished = wait_evt.wait(timeout=max(0.1, min(120.0, float(wait_timeout_sec))))
            snapshot = self.to_dict()
            if finished and pending.wait_outcome is not None:
                snapshot.update(pending.wait_outcome)
            else:
                snapshot["timedOut"] = True
        return snapshot

    def close(self, *, reason: str = "closed") -> dict[str, Any]:
        with self._cond:
            already_closed = self.status == "closed"
            self.status = "closed"
            self._stop_flag = True
            leftover = self._pending
            self._pending = None
            if leftover is not None:
                self._resolve_waiter(leftover, {"dropped": True, "frameIndex": leftover.frame_index})
            self.last_activity_mono = self.mono_fn()
            self.updated_at_ms = now_ms()
            self._cond.notify_all()
            thread = self._thread if not already_closed else None
        if thread is not None and thread.is_alive() and thread is not threading.current_thread():
            thread.join(timeout=2.0)
        with self._cond:
            latest_desc = self.latest_result.description if self.latest_result else ""
            analyzed = self.analyzed_frames
            sid = self.session_id
        self.bus.close(
            "session.closed",
            {
                "sessionId": sid,
                "reason": reason,
                "analyzedFrames": analyzed,
                "latestDescription": latest_desc,
            },
        )
        return self.to_dict(include_history=True)

    def to_dict(self, *, include_history: bool = False) -> dict[str, Any]:
        with self._cond:
            payload: dict[str, Any] = {
                "sessionId": self.session_id,
                "status": self.status,
                "provider": self.provider,
                "hasPrompt": bool(self.prompt),
                "intervalMs": self.interval_ms,
                "dedupFrames": self.dedup_frames,
                "changeThreshold": self.change_threshold,
                "emitSkipped": self.emit_skipped,
                "includePreviousContext": self.include_previous_context,
                "createdAtMs": self.created_at_ms,
                "updatedAtMs": self.updated_at_ms,
                "receivedFrames": self.received_frames,
                "analyzedFrames": self.analyzed_frames,
                "droppedFrames": self.dropped_frames,
                "skippedFrames": self.skipped_frames,
                "errorCount": self.error_count,
                "latestResult": self.latest_result.to_dict() if self.latest_result else None,
                "lastSeq": self.bus.last_seq,
            }
            if include_history:
                payload["results"] = [item.to_dict() for item in self.recent_results]
            return payload


__all__ = [
    "DEFAULT_VISION_CHANGE_THRESHOLD",
    "DEFAULT_VISION_HISTORY",
    "DEFAULT_VISION_INTERVAL_MS",
    "MAX_VISION_INTERVAL_MS",
    "MIN_VISION_INTERVAL_MS",
    "StreamingVisionSession",
    "VisionStreamResult",
]
