"""Realtime streaming PCM speech recognition session registry."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
import threading
import time
from typing import Any
import uuid

from ai.asr.decode_worker import PcmDecodeWorker
from application.ai_gateway.stream_asr_audio import (
    TARGET_STREAM_ASR_SAMPLE_RATE,
    OfflineWindowStreamingAdapter,
    build_streaming_asr_adapter,
    resample_pcm16_to_16k_mono,
)
from application.ai_gateway.stream_events import StreamEventBus, now_ms
from sdk.exception import AppError
from sdk.host.path_utils import reject_control_chars

MAX_STREAM_ASR_SESSIONS = 32
MAX_STREAM_ASR_CHUNK_BYTES = 4 * 1024 * 1024
DEFAULT_STREAM_ASR_TTL_SEC = 1800.0
MAX_ASR_HISTORY_FINALS = 200


def _validate_audio_params(sample_rate: int, channels: int) -> tuple[int, int]:
    rate = int(sample_rate)
    ch = int(channels)
    if not 8000 <= rate <= 48000:
        raise AppError(
            "ai_gateway.invalid_parameter",
            params={"field": "sampleRate"},
            fallback_message="sampleRate must be between 8000 and 48000 Hz.",
            http_status=400,
        )
    if ch not in (1, 2):
        raise AppError(
            "ai_gateway.invalid_parameter",
            params={"field": "channels"},
            fallback_message="channels must be 1 or 2.",
            http_status=400,
        )
    return rate, ch


@dataclass(slots=True)
class StreamingASRSession:
    """Stateful real-time PCM streaming ASR session with live event publication."""

    session_id: str
    provider: str
    engine_mode: str
    language: str
    sample_rate: int = TARGET_STREAM_ASR_SAMPLE_RATE
    channels: int = 1
    encoding: str = "pcm_s16le"
    owner_plugin_id: str | None = None
    status: str = "active"
    created_at_ms: int = field(default_factory=now_ms)
    updated_at_ms: int = field(default_factory=now_ms)
    last_activity_mono: float = field(default_factory=time.monotonic)
    received_bytes: int = 0
    received_samples_16k: int = 0
    partial_text: str = ""
    finals: list[dict[str, Any]] = field(default_factory=list)
    segment_index: int = 0
    bus: StreamEventBus = field(default_factory=StreamEventBus)
    _worker: PcmDecodeWorker | None = field(default=None, repr=False)
    _sample_remainder: bytearray = field(default_factory=bytearray, repr=False)
    _lock: threading.RLock = field(default_factory=threading.RLock, repr=False)

    def _on_transcript(self, text: str, is_partial: bool = False) -> None:
        cleaned = str(text or "").strip()
        with self._lock:
            if is_partial:
                if cleaned == self.partial_text:
                    return
                self.partial_text = cleaned
                self.updated_at_ms = now_ms()
                event_name = "asr.partial"
                payload: dict[str, Any] = {
                    "sessionId": self.session_id,
                    "text": cleaned,
                    "isPartial": True,
                }
            else:
                if not cleaned:
                    return
                self.partial_text = ""
                self.segment_index += 1
                idx = self.segment_index
                self.updated_at_ms = now_ms()
                entry = {
                    "segmentIndex": idx,
                    "text": cleaned,
                    "timestampMs": self.updated_at_ms,
                }
                self.finals.append(entry)
                if len(self.finals) > MAX_ASR_HISTORY_FINALS:
                    self.finals = self.finals[-MAX_ASR_HISTORY_FINALS:]
                event_name = "asr.final"
                payload = {
                    "sessionId": self.session_id,
                    "text": cleaned,
                    "isPartial": False,
                    "segmentIndex": idx,
                }
        self.bus.publish(event_name, payload)

    def _on_worker_error(self, operation: str, exc: BaseException) -> None:
        self.bus.publish(
            "asr.error",
            {
                "sessionId": self.session_id,
                "operation": operation,
                "error": str(exc),
                "errorCode": "ai_gateway.asr_decode_failed",
            },
        )

    def start(self, *, mono_fn: Callable[[], float] = time.monotonic) -> None:
        if self._worker is None:
            return
        self._worker.start()
        with self._lock:
            self.last_activity_mono = mono_fn()
            self.updated_at_ms = now_ms()

    def _require_active_locked(self) -> None:
        if self.status != "active":
            raise AppError(
                "ai_gateway.asr_stream_closed",
                params={"sessionId": self.session_id},
                fallback_message=f"ASR stream session {self.session_id!r} is closed.",
                http_status=409,
            )

    def push_audio(
        self,
        raw_pcm: bytes,
        *,
        sample_rate: int | None = None,
        channels: int | None = None,
        allow_partial_frame: bool = False,
        mono_fn: Callable[[], float] = time.monotonic,
    ) -> dict[str, Any]:
        eff_rate, eff_channels = _validate_audio_params(
            sample_rate if sample_rate is not None else self.sample_rate,
            channels if channels is not None else self.channels,
        )
        frame_width = 2 * eff_channels
        with self._lock:
            self._require_active_locked()
            if not raw_pcm:
                return self.to_dict()
            combined = bytes(self._sample_remainder) + raw_pcm
            if allow_partial_frame:
                usable = len(combined) - (len(combined) % frame_width)
                self._sample_remainder = bytearray(combined[usable:])
                aligned = combined[:usable]
            else:
                if len(combined) % frame_width != 0:
                    raise AppError(
                        "ai_gateway.invalid_audio",
                        fallback_message=f"PCM16 length must be a multiple of {frame_width} bytes.",
                        http_status=400,
                    )
                self._sample_remainder.clear()
                aligned = combined
            pcm_16k = resample_pcm16_to_16k_mono(aligned, sample_rate=eff_rate, channels=eff_channels)
            self.received_bytes += len(raw_pcm)
            self.received_samples_16k += len(pcm_16k) // 2
            self.last_activity_mono = mono_fn()
            self.updated_at_ms = now_ms()
            worker = self._worker
        if pcm_16k and worker is not None:
            worker.feed_audio(pcm_16k)
        return self.to_dict()

    def flush(self, *, mono_fn: Callable[[], float] = time.monotonic) -> dict[str, Any]:
        with self._lock:
            self._require_active_locked()
            self._sample_remainder.clear()
            worker = self._worker
            self.last_activity_mono = mono_fn()
            self.updated_at_ms = now_ms()
        if worker is not None:
            kept_warm = worker.finish_hold(cancel=False)
            if kept_warm:
                worker.resume()
            else:
                worker.start()
        return self.to_dict(include_finals=True)

    def _mark_closed_locked(self, mono_fn: Callable[[], float]) -> tuple[str, str, int]:
        self.status = "closed"
        self._sample_remainder.clear()
        self.last_activity_mono = mono_fn()
        self.updated_at_ms = now_ms()
        full_transcript = " ".join(item["text"] for item in self.finals if item.get("text"))
        return self.session_id, full_transcript, len(self.finals)

    def _close_bus(self, reason: str, sid: str, full_transcript: str, final_count: int) -> None:
        self.bus.close(
            "session.closed",
            {
                "sessionId": sid,
                "reason": reason,
                "finalCount": final_count,
                "fullTranscript": full_transcript,
            },
        )

    def finish(self, *, mono_fn: Callable[[], float] = time.monotonic) -> dict[str, Any]:
        with self._lock:
            self._require_active_locked()
            self._sample_remainder.clear()
            worker = self._worker
        if worker is not None:
            worker.finish()
            worker.close()
        with self._lock:
            sid, full_transcript, final_count = self._mark_closed_locked(mono_fn)
        self._close_bus("finished", sid, full_transcript, final_count)
        return self.to_dict(include_finals=True)

    def close(
        self,
        *,
        reason: str = "closed",
        mono_fn: Callable[[], float] = time.monotonic,
    ) -> dict[str, Any]:
        with self._lock:
            already_closed = self.status == "closed"
            worker = self._worker
            sid, full_transcript, final_count = self._mark_closed_locked(mono_fn)
        if worker is not None and not already_closed:
            worker.close()
        self._close_bus(reason, sid, full_transcript, final_count)
        return self.to_dict(include_finals=True)

    def to_dict(self, *, include_finals: bool = False) -> dict[str, Any]:
        with self._lock:
            full_transcript = " ".join(item["text"] for item in self.finals if item.get("text"))
            payload: dict[str, Any] = {
                "sessionId": self.session_id,
                "status": self.status,
                "provider": self.provider,
                "engineMode": self.engine_mode,
                "language": self.language,
                "sampleRate": self.sample_rate,
                "channels": self.channels,
                "encoding": self.encoding,
                "createdAtMs": self.created_at_ms,
                "updatedAtMs": self.updated_at_ms,
                "receivedBytes": self.received_bytes,
                "receivedDurationSeconds": round(
                    self.received_samples_16k / float(TARGET_STREAM_ASR_SAMPLE_RATE),
                    3,
                ),
                "partialText": self.partial_text,
                "fullTranscript": full_transcript,
                "finalCount": len(self.finals),
                "lastSeq": self.bus.last_seq,
            }
            if include_finals:
                payload["finals"] = [dict(item) for item in self.finals]
            return payload


class StreamingASRRegistry:
    """Thread-safe lifecycle manager for active streaming ASR sessions."""

    def __init__(
        self,
        *,
        max_sessions: int = MAX_STREAM_ASR_SESSIONS,
        idle_ttl_sec: float = DEFAULT_STREAM_ASR_TTL_SEC,
        mono_fn: Callable[[], float] = time.monotonic,
    ) -> None:
        self._lock = threading.RLock()
        self._sessions: dict[str, StreamingASRSession] = {}
        self._max_sessions = max(1, int(max_sessions))
        self._idle_ttl_sec = max(1.0, float(idle_ttl_sec))
        self._mono_fn = mono_fn

    def _prune_expired_locked(self) -> list[StreamingASRSession]:
        now = self._mono_fn()
        expired: list[StreamingASRSession] = []
        for sid in list(self._sessions):
            sess = self._sessions[sid]
            if sess.status != "active" or (now - sess.last_activity_mono) >= self._idle_ttl_sec:
                expired.append(self._sessions.pop(sid))
        return expired

    def create_session(
        self,
        *,
        config: Any = None,
        owner_plugin_id: str | None = None,
        provider: str | None = None,
        language: str = "auto",
        sample_rate: int = TARGET_STREAM_ASR_SAMPLE_RATE,
        channels: int = 1,
        encoding: str = "pcm_s16le",
        endpoint_silence_seconds: float | None = None,
        partial_interval_ms: int = 600,
        adapter_factory: Any = None,
        offline_adapter_getter: Any = None,
    ) -> StreamingASRSession:
        norm_encoding = str(encoding or "pcm_s16le").strip().lower()
        if norm_encoding not in {"pcm_s16le", "pcm16", "linear16"}:
            raise AppError(
                "ai_gateway.invalid_stream_format",
                params={"encoding": encoding},
                fallback_message="encoding must be 'pcm_s16le'.",
                http_status=400,
            )
        rate, ch = _validate_audio_params(sample_rate, channels)
        try:
            clean_lang = reject_control_chars(
                str(language or "auto").strip() or "auto",
                field="language",
            )[:32]
        except ValueError as exc:
            raise AppError(
                "ai_gateway.invalid_parameter",
                params={"field": "language"},
                fallback_message=str(exc),
                http_status=400,
            ) from exc

        now_mono = self._mono_fn()
        ts_ms = now_ms()
        session = StreamingASRSession(
            session_id=f"asr_{uuid.uuid4().hex[:24]}",
            provider="pending",
            engine_mode="streaming",
            language=clean_lang,
            sample_rate=rate,
            channels=ch,
            encoding="pcm_s16le",
            owner_plugin_id=owner_plugin_id,
            created_at_ms=ts_ms,
            updated_at_ms=ts_ms,
            last_activity_mono=now_mono,
        )
        adapter, resolved_provider, engine_mode = build_streaming_asr_adapter(
            config=config,
            callback=session._on_transcript,
            provider=provider,
            language=clean_lang,
            endpoint_silence_seconds=endpoint_silence_seconds,
            partial_interval_ms=partial_interval_ms,
            adapter_factory=adapter_factory,
            offline_adapter_getter=offline_adapter_getter,
        )
        session.provider = resolved_provider
        session.engine_mode = engine_mode
        session._worker = PcmDecodeWorker(adapter, on_error=session._on_worker_error)
        try:
            session.start(mono_fn=self._mono_fn)
        except (ModuleNotFoundError, ImportError, FileNotFoundError, RuntimeError) as exc:
            session.close(reason="startup_failed", mono_fn=self._mono_fn)
            raise AppError(
                "ai_gateway.asr_unavailable",
                params={"provider": resolved_provider},
                fallback_message=str(exc),
                http_status=503,
            ) from exc

        with self._lock:
            expired = self._prune_expired_locked()
            if len(self._sessions) >= self._max_sessions:
                session.close(reason="capacity_rejected", mono_fn=self._mono_fn)
                for item in expired:
                    item.close(reason="expired", mono_fn=self._mono_fn)
                raise AppError(
                    "ai_gateway.asr_stream_limit",
                    params={"maxSessions": self._max_sessions},
                    fallback_message="Too many active streaming ASR sessions.",
                    http_status=429,
                )
            self._sessions[session.session_id] = session
        for item in expired:
            item.close(reason="expired", mono_fn=self._mono_fn)
        return session

    def get_session(
        self,
        session_id: str,
        *,
        owner_plugin_id: str | None = None,
    ) -> StreamingASRSession:
        sid = str(session_id or "").strip()
        with self._lock:
            expired = self._prune_expired_locked()
            session = self._sessions.get(sid)
        for item in expired:
            item.close(reason="expired", mono_fn=self._mono_fn)
        if session is None:
            raise AppError(
                "ai_gateway.asr_stream_not_found",
                params={"sessionId": sid},
                fallback_message=f"Streaming ASR session not found: {sid}",
                http_status=404,
            )
        if owner_plugin_id is not None and session.owner_plugin_id != owner_plugin_id:
            raise AppError(
                "ai_gateway.asr_stream_forbidden",
                params={"sessionId": sid},
                fallback_message="Streaming ASR session belongs to another caller.",
                http_status=403,
            )
        return session

    def list_sessions(self, *, owner_plugin_id: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            expired = self._prune_expired_locked()
            sessions = [
                sess
                for sess in self._sessions.values()
                if owner_plugin_id is None or sess.owner_plugin_id == owner_plugin_id
            ]
        for item in expired:
            item.close(reason="expired", mono_fn=self._mono_fn)
        return [sess.to_dict() for sess in sessions]

    def finish_session(self, session_id: str, *, owner_plugin_id: str | None = None) -> dict[str, Any]:
        session = self.get_session(session_id, owner_plugin_id=owner_plugin_id)
        summary = session.finish(mono_fn=self._mono_fn)
        with self._lock:
            self._sessions.pop(session.session_id, None)
        return summary

    def close_session(self, session_id: str, *, owner_plugin_id: str | None = None) -> dict[str, Any]:
        session = self.get_session(session_id, owner_plugin_id=owner_plugin_id)
        with self._lock:
            self._sessions.pop(session.session_id, None)
        return session.close(reason="closed", mono_fn=self._mono_fn)

    def clear(self) -> None:
        with self._lock:
            sessions = list(self._sessions.values())
            self._sessions.clear()
        for sess in sessions:
            sess.close(reason="closed", mono_fn=self._mono_fn)


_REGISTRY_LOCK = threading.Lock()
_DEFAULT_REGISTRY: StreamingASRRegistry | None = None


def get_streaming_asr_registry(state: Any = None) -> StreamingASRRegistry:
    """Return the StreamingASRRegistry attached to BridgeState (or fallback singleton)."""
    global _DEFAULT_REGISTRY
    with _REGISTRY_LOCK:
        if state is None:
            if _DEFAULT_REGISTRY is None:
                _DEFAULT_REGISTRY = StreamingASRRegistry()
            return _DEFAULT_REGISTRY
        registry = getattr(state, "_streaming_asr_registry", None)
        if not isinstance(registry, StreamingASRRegistry):
            registry = StreamingASRRegistry()
            setattr(state, "_streaming_asr_registry", registry)
        return registry


def reset_streaming_asr_registry(state: Any = None) -> None:
    """Clear active streaming ASR sessions (intended for unit tests)."""
    global _DEFAULT_REGISTRY
    with _REGISTRY_LOCK:
        if state is None:
            if _DEFAULT_REGISTRY is not None:
                _DEFAULT_REGISTRY.clear()
                _DEFAULT_REGISTRY = None
            return
        registry = getattr(state, "_streaming_asr_registry", None)
        if isinstance(registry, StreamingASRRegistry):
            registry.clear()


__all__ = [
    "DEFAULT_STREAM_ASR_TTL_SEC",
    "MAX_STREAM_ASR_CHUNK_BYTES",
    "MAX_STREAM_ASR_SESSIONS",
    "OfflineWindowStreamingAdapter",
    "StreamingASRRegistry",
    "StreamingASRSession",
    "TARGET_STREAM_ASR_SAMPLE_RATE",
    "get_streaming_asr_registry",
    "resample_pcm16_to_16k_mono",
    "reset_streaming_asr_registry",
]
