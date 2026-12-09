"""Lifecycle registry for realtime streaming video recognition sessions."""

from __future__ import annotations

from collections.abc import Callable
import threading
import time
from typing import Any
import uuid

from application.ai_gateway.capabilities import inspect_ai_capabilities
from application.ai_gateway.describe_vision import GatewayVisionResult
from application.ai_gateway.stream_events import now_ms
from application.ai_gateway.stream_vision_model import (
    DEFAULT_VISION_CHANGE_THRESHOLD,
    DEFAULT_VISION_HISTORY,
    DEFAULT_VISION_INTERVAL_MS,
    MAX_VISION_INTERVAL_MS,
    MIN_VISION_INTERVAL_MS,
    StreamingVisionSession,
    VisionStreamResult,
    _clean_optional_prompt,
)
from sdk.exception import AppError

MAX_STREAM_VISION_SESSIONS = 16
DEFAULT_STREAM_VISION_TTL_SEC = 1800.0


class StreamingVisionRegistry:
    """Thread-safe lifecycle manager for active streaming vision sessions."""

    def __init__(
        self,
        *,
        max_sessions: int = MAX_STREAM_VISION_SESSIONS,
        idle_ttl_sec: float = DEFAULT_STREAM_VISION_TTL_SEC,
        mono_fn: Callable[[], float] = time.monotonic,
    ) -> None:
        self._lock = threading.RLock()
        self._sessions: dict[str, StreamingVisionSession] = {}
        self._max_sessions = max(1, int(max_sessions))
        self._idle_ttl_sec = max(1.0, float(idle_ttl_sec))
        self._mono_fn = mono_fn

    def _prune_expired_locked(self) -> list[StreamingVisionSession]:
        now = self._mono_fn()
        expired: list[StreamingVisionSession] = []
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
        prompt: str = "",
        interval_ms: int = DEFAULT_VISION_INTERVAL_MS,
        dedup_frames: bool = True,
        change_threshold: float = DEFAULT_VISION_CHANGE_THRESHOLD,
        emit_skipped: bool = False,
        include_previous_context: bool = False,
        max_history: int = DEFAULT_VISION_HISTORY,
        describer: Callable[..., GatewayVisionResult] | None = None,
    ) -> StreamingVisionSession:
        clean_prompt = _clean_optional_prompt(prompt)

        clamped_interval = max(MIN_VISION_INTERVAL_MS, min(MAX_VISION_INTERVAL_MS, int(interval_ms)))
        threshold = max(0.0, min(1.0, float(change_threshold)))
        clamped_history = max(1, min(100, int(max_history)))
        req_provider = str(provider or "auto").strip() or "auto"

        if describer is None:
            if req_provider.lower() == "auto":
                caps = inspect_ai_capabilities(config)
                if not bool((caps.get("vision") or {}).get("available")):
                    raise AppError(
                        "ai_gateway.vision_unavailable",
                        fallback_message="No vision backend or native-vision LLM is currently configured.",
                        http_status=503,
                    )
            else:
                from ai.vision.vision_manager import VisionManager

                if req_provider.lower() not in VisionManager._adapters:
                    raise AppError(
                        "ai_gateway.vision_provider_not_found",
                        params={"provider": req_provider},
                        fallback_message=f"Unknown vision provider: {req_provider}",
                        http_status=400,
                    )

        ts_ms = now_ms()
        session = StreamingVisionSession(
            session_id=f"vis_{uuid.uuid4().hex[:24]}",
            config=config,
            owner_plugin_id=owner_plugin_id,
            provider=req_provider,
            prompt=clean_prompt,
            interval_ms=clamped_interval,
            dedup_frames=bool(dedup_frames),
            change_threshold=threshold,
            emit_skipped=bool(emit_skipped),
            include_previous_context=bool(include_previous_context),
            max_history=clamped_history,
            created_at_ms=ts_ms,
            updated_at_ms=ts_ms,
            last_activity_mono=self._mono_fn(),
            describer=describer,
            mono_fn=self._mono_fn,
        )

        with self._lock:
            expired = self._prune_expired_locked()
            if len(self._sessions) >= self._max_sessions:
                for item in expired:
                    item.close(reason="expired")
                raise AppError(
                    "ai_gateway.vision_stream_limit",
                    params={"maxSessions": self._max_sessions},
                    fallback_message="Too many active streaming vision sessions.",
                    http_status=429,
                )
            session.start()
            self._sessions[session.session_id] = session
        for item in expired:
            item.close(reason="expired")
        return session

    def get_session(
        self,
        session_id: str,
        *,
        owner_plugin_id: str | None = None,
    ) -> StreamingVisionSession:
        sid = str(session_id or "").strip()
        with self._lock:
            expired = self._prune_expired_locked()
            session = self._sessions.get(sid)
        for item in expired:
            item.close(reason="expired")
        if session is None:
            raise AppError(
                "ai_gateway.vision_stream_not_found",
                params={"sessionId": sid},
                fallback_message=f"Streaming vision session not found: {sid}",
                http_status=404,
            )
        if owner_plugin_id is not None and session.owner_plugin_id != owner_plugin_id:
            raise AppError(
                "ai_gateway.vision_stream_forbidden",
                params={"sessionId": sid},
                fallback_message="Streaming vision session belongs to another caller.",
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
            item.close(reason="expired")
        return [sess.to_dict() for sess in sessions]

    def close_session(self, session_id: str, *, owner_plugin_id: str | None = None) -> dict[str, Any]:
        session = self.get_session(session_id, owner_plugin_id=owner_plugin_id)
        with self._lock:
            self._sessions.pop(session.session_id, None)
        return session.close(reason="closed")

    def clear(self) -> None:
        with self._lock:
            sessions = list(self._sessions.values())
            self._sessions.clear()
        for sess in sessions:
            sess.close(reason="closed")


_REGISTRY_LOCK = threading.Lock()
_DEFAULT_REGISTRY: StreamingVisionRegistry | None = None


def get_streaming_vision_registry(state: Any = None) -> StreamingVisionRegistry:
    """Return the StreamingVisionRegistry attached to BridgeState (or fallback singleton)."""
    global _DEFAULT_REGISTRY
    with _REGISTRY_LOCK:
        if state is None:
            if _DEFAULT_REGISTRY is None:
                _DEFAULT_REGISTRY = StreamingVisionRegistry()
            return _DEFAULT_REGISTRY
        registry = getattr(state, "_streaming_vision_registry", None)
        if not isinstance(registry, StreamingVisionRegistry):
            registry = StreamingVisionRegistry()
            setattr(state, "_streaming_vision_registry", registry)
        return registry


def reset_streaming_vision_registry(state: Any = None) -> None:
    """Clear active streaming vision sessions (intended for unit tests)."""
    global _DEFAULT_REGISTRY
    with _REGISTRY_LOCK:
        if state is None:
            if _DEFAULT_REGISTRY is not None:
                _DEFAULT_REGISTRY.clear()
                _DEFAULT_REGISTRY = None
            return
        registry = getattr(state, "_streaming_vision_registry", None)
        if isinstance(registry, StreamingVisionRegistry):
            registry.clear()


__all__ = [
    "DEFAULT_STREAM_VISION_TTL_SEC",
    "DEFAULT_VISION_CHANGE_THRESHOLD",
    "DEFAULT_VISION_HISTORY",
    "DEFAULT_VISION_INTERVAL_MS",
    "MAX_STREAM_VISION_SESSIONS",
    "MAX_VISION_INTERVAL_MS",
    "MIN_VISION_INTERVAL_MS",
    "StreamingVisionRegistry",
    "StreamingVisionSession",
    "VisionStreamResult",
    "get_streaming_vision_registry",
    "reset_streaming_vision_registry",
]
