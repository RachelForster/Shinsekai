"""HTTP bridge route registrations for realtime streaming ASR sessions."""

from __future__ import annotations

from http import HTTPStatus
from typing import Any

from application.ai_gateway import (
    MAX_STREAM_ASR_CHUNK_BYTES,
    get_streaming_asr_registry,
)
from frontend_bridge_core.routes.ai_payloads import (
    decode_base64_payload,
    optional_float,
    optional_int,
    require_config_manager,
)
from frontend_bridge_core.routes.router import (
    ApiRequest,
    BodyKind,
    JsonResponse,
    Route,
    StreamResponse,
)
from frontend_bridge_core.routes.stream_payloads import (
    iter_bus_sse,
    query_bool,
    query_float,
    query_int,
)
from sdk.exception import AppError

_MAX_ASR_STREAM_BODY_BYTES = ((MAX_STREAM_ASR_CHUNK_BYTES * 4) // 3) + 65536


def _ai_asr_stream_list(request: ApiRequest) -> JsonResponse:
    registry = get_streaming_asr_registry(request.state)
    return JsonResponse({"sessions": registry.list_sessions(owner_plugin_id=request.auth_plugin_id)})


def _ai_asr_stream_create(request: ApiRequest) -> JsonResponse:
    config = require_config_manager(request)
    body = request.body
    registry = get_streaming_asr_registry(request.state)

    raw_sample_rate = body.get("sampleRate") if "sampleRate" in body else body.get("sample_rate")
    raw_channels = body.get("channels")
    raw_silence = (
        body.get("endpointSilenceSeconds")
        if "endpointSilenceSeconds" in body
        else body.get("endpoint_silence_seconds")
    )
    raw_partial_ms = (
        body.get("partialIntervalMs")
        if "partialIntervalMs" in body
        else body.get("partial_interval_ms")
    )

    sample_rate = optional_int(raw_sample_rate, field_name="sampleRate")
    channels = optional_int(raw_channels, field_name="channels")
    endpoint_silence = optional_float(raw_silence, field_name="endpointSilenceSeconds")
    partial_interval_ms = optional_int(raw_partial_ms, field_name="partialIntervalMs")

    session = registry.create_session(
        config=config,
        owner_plugin_id=request.auth_plugin_id,
        provider=str(body.get("provider") or "").strip() or None,
        language=str(body.get("language") or "auto").strip() or "auto",
        sample_rate=sample_rate if sample_rate is not None else 16000,
        channels=channels if channels is not None else 1,
        encoding=str(body.get("encoding") or "pcm_s16le"),
        endpoint_silence_seconds=endpoint_silence,
        partial_interval_ms=partial_interval_ms if partial_interval_ms is not None else 600,
    )
    return JsonResponse(session.to_dict(), status=HTTPStatus.CREATED)


def _ai_asr_stream_get(request: ApiRequest) -> JsonResponse:
    session_id = request.params["session_id"]
    session = get_streaming_asr_registry(request.state).get_session(
        session_id,
        owner_plugin_id=request.auth_plugin_id,
    )
    return JsonResponse(session.to_dict(include_finals=True))


def _ai_asr_stream_events(request: ApiRequest) -> StreamResponse:
    session_id = request.params["session_id"]
    session = get_streaming_asr_registry(request.state).get_session(
        session_id,
        owner_plugin_id=request.auth_plugin_id,
    )
    after_seq = max(0, query_int(request.query, "afterSeq", default=0) or 0)
    heartbeat = max(1.0, min(60.0, float(query_float(request.query, "heartbeatSec", default=15.0) or 15.0)))
    return StreamResponse(
        chunks=iter_bus_sse(
            session.bus,
            ready_payload=session.to_dict(),
            after_seq=after_seq,
            heartbeat_sec=heartbeat,
        ),
        content_type="text/event-stream; charset=utf-8",
        status=HTTPStatus.OK,
        headers={
            "X-Ai-Session-Id": session.session_id,
            "X-Ai-Provider": session.provider,
        },
    )


def _apply_asr_audio_end_flags(
    *,
    registry: Any,
    session: Any,
    owner_plugin_id: str | None,
    flush: bool,
    finish: bool,
) -> dict[str, Any]:
    if finish:
        return registry.finish_session(session.session_id, owner_plugin_id=owner_plugin_id)
    if flush:
        return session.flush()
    return session.to_dict()


def _ai_asr_stream_audio(request: ApiRequest) -> JsonResponse:
    session_id = request.params["session_id"]
    registry = get_streaming_asr_registry(request.state)
    session = registry.get_session(session_id, owner_plugin_id=request.auth_plugin_id)

    if request.body_stream is not None:
        sample_rate = query_int(request.query, "sampleRate")
        channels = query_int(request.query, "channels")
        flush = query_bool(request.query, "flush", default=False)
        finish = query_bool(request.query, "finish", default=False)
        after_seq = query_int(request.query, "afterSeq", default=None)
        cursor = session.bus.last_seq if after_seq is None else max(0, after_seq)
        streamed_bytes = 0
        for chunk in request.body_stream:
            if not chunk:
                continue
            if len(chunk) > MAX_STREAM_ASR_CHUNK_BYTES:
                raise AppError(
                    "ai_gateway.payload_too_large",
                    params={"maxBytes": MAX_STREAM_ASR_CHUNK_BYTES},
                    fallback_message="Audio chunk exceeds maximum allowed size (4 MiB).",
                    http_status=413,
                )
            session.push_audio(
                chunk,
                sample_rate=sample_rate,
                channels=channels,
                allow_partial_frame=True,
            )
            streamed_bytes += len(chunk)
        snapshot = _apply_asr_audio_end_flags(
            registry=registry,
            session=session,
            owner_plugin_id=request.auth_plugin_id,
            flush=flush,
            finish=finish,
        )
        events, last_seq = session.bus.snapshot(after_seq=cursor)
        snapshot["events"] = events
        snapshot["lastSeq"] = last_seq
        snapshot["streamedBytes"] = streamed_bytes
        return JsonResponse(snapshot)

    lower_ct = request.content_type.split(";", 1)[0].strip().lower()
    if request.raw_body or (lower_ct and lower_ct != "application/json"):
        sample_rate = query_int(request.query, "sampleRate")
        channels = query_int(request.query, "channels")
        flush = query_bool(request.query, "flush", default=False)
        finish = query_bool(request.query, "finish", default=False)
        after_seq = query_int(request.query, "afterSeq", default=None)
        if not request.raw_body and not flush and not finish:
            raise AppError(
                "ai_gateway.invalid_audio",
                fallback_message="Audio chunk payload is empty.",
                http_status=400,
            )
        cursor = session.bus.last_seq if after_seq is None else max(0, after_seq)
        if request.raw_body:
            session.push_audio(
                request.raw_body,
                sample_rate=sample_rate,
                channels=channels,
                allow_partial_frame=False,
            )
        snapshot = _apply_asr_audio_end_flags(
            registry=registry,
            session=session,
            owner_plugin_id=request.auth_plugin_id,
            flush=flush,
            finish=finish,
        )
        events, last_seq = session.bus.snapshot(after_seq=cursor)
        snapshot["events"] = events
        snapshot["lastSeq"] = last_seq
        return JsonResponse(snapshot)

    body = request.body
    raw_pcm = (
        body.get("pcmBase64")
        or body.get("pcm_base64")
        or body.get("audioBase64")
        or body.get("audio_base64")
    )
    sample_rate = optional_int(
        body.get("sampleRate") if "sampleRate" in body else body.get("sample_rate"),
        field_name="sampleRate",
    )
    channels = optional_int(body.get("channels"), field_name="channels")
    flush = bool(body.get("flush", False))
    finish = bool(body.get("finish", False))
    raw_after_seq = body.get("afterSeq") if "afterSeq" in body else body.get("after_seq")
    after_seq = optional_int(raw_after_seq, field_name="afterSeq")

    if (raw_pcm is None or not str(raw_pcm).strip()) and not flush and not finish:
        raise AppError(
            "ai_gateway.invalid_audio",
            fallback_message="pcmBase64 (or flush/finish) is required.",
            http_status=400,
        )

    cursor = session.bus.last_seq if after_seq is None else max(0, after_seq)
    if raw_pcm is not None and str(raw_pcm).strip():
        pcm_bytes, _mime = decode_base64_payload(
            raw_pcm,
            field_name="pcmBase64",
            max_bytes=MAX_STREAM_ASR_CHUNK_BYTES,
        )
        session.push_audio(
            pcm_bytes,
            sample_rate=sample_rate,
            channels=channels,
            allow_partial_frame=False,
        )

    snapshot = _apply_asr_audio_end_flags(
        registry=registry,
        session=session,
        owner_plugin_id=request.auth_plugin_id,
        flush=flush,
        finish=finish,
    )
    events, last_seq = session.bus.snapshot(after_seq=cursor)
    snapshot["events"] = events
    snapshot["lastSeq"] = last_seq
    return JsonResponse(snapshot)


def _ai_asr_stream_flush(request: ApiRequest) -> JsonResponse:
    session_id = request.params["session_id"]
    session = get_streaming_asr_registry(request.state).get_session(
        session_id,
        owner_plugin_id=request.auth_plugin_id,
    )
    after_seq = optional_int(
        request.body.get("afterSeq") if "afterSeq" in request.body else request.body.get("after_seq"),
        field_name="afterSeq",
    )
    cursor = session.bus.last_seq if after_seq is None else max(0, after_seq)
    snapshot = session.flush()
    events, last_seq = session.bus.snapshot(after_seq=cursor)
    snapshot["events"] = events
    snapshot["lastSeq"] = last_seq
    return JsonResponse(snapshot)


def _ai_asr_stream_finish(request: ApiRequest) -> JsonResponse:
    session_id = request.params["session_id"]
    registry = get_streaming_asr_registry(request.state)
    session = registry.get_session(session_id, owner_plugin_id=request.auth_plugin_id)
    after_seq = optional_int(
        request.body.get("afterSeq") if "afterSeq" in request.body else request.body.get("after_seq"),
        field_name="afterSeq",
    )
    cursor = session.bus.last_seq if after_seq is None else max(0, after_seq)
    summary = registry.finish_session(session_id, owner_plugin_id=request.auth_plugin_id)
    events, last_seq = session.bus.snapshot(after_seq=cursor)
    summary["events"] = events
    summary["lastSeq"] = last_seq
    return JsonResponse(summary)


def _ai_asr_stream_delete(request: ApiRequest) -> JsonResponse:
    session_id = request.params["session_id"]
    summary = get_streaming_asr_registry(request.state).close_session(
        session_id,
        owner_plugin_id=request.auth_plugin_id,
    )
    return JsonResponse(summary)


ASR_STREAM_ROUTES = (
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/ai/asr/stream/sessions",
        handler=_ai_asr_stream_list,
        body_kind=BodyKind.NONE,
        name="ai.asr.stream.list",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/ai/asr/stream/sessions",
        handler=_ai_asr_stream_create,
        body_kind=BodyKind.JSON,
        name="ai.asr.stream.create",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/ai/asr/stream/sessions/{session_id}",
        handler=_ai_asr_stream_get,
        body_kind=BodyKind.NONE,
        name="ai.asr.stream.get",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/ai/asr/stream/sessions/{session_id}/events",
        handler=_ai_asr_stream_events,
        body_kind=BodyKind.NONE,
        name="ai.asr.stream.events",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/ai/asr/stream/sessions/{session_id}/audio",
        handler=_ai_asr_stream_audio,
        body_kind=BodyKind.STREAM,
        name="ai.asr.stream.audio",
        max_body_bytes=_MAX_ASR_STREAM_BODY_BYTES,
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/ai/asr/stream/sessions/{session_id}/flush",
        handler=_ai_asr_stream_flush,
        body_kind=BodyKind.JSON,
        name="ai.asr.stream.flush",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/ai/asr/stream/sessions/{session_id}/finish",
        handler=_ai_asr_stream_finish,
        body_kind=BodyKind.JSON,
        name="ai.asr.stream.finish",
    ),
    Route(
        methods=frozenset({"DELETE"}),
        pattern="/api/ai/asr/stream/sessions/{session_id}",
        handler=_ai_asr_stream_delete,
        body_kind=BodyKind.NONE,
        name="ai.asr.stream.delete",
    ),
)

__all__ = ["ASR_STREAM_ROUTES"]
