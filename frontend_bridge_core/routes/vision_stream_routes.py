"""HTTP bridge route registrations for realtime streaming video recognition."""

from __future__ import annotations

from http import HTTPStatus

from application.ai_gateway import (
    DEFAULT_VISION_CHANGE_THRESHOLD,
    DEFAULT_VISION_INTERVAL_MS,
    MAX_VISION_IMAGE_BYTES,
    get_streaming_vision_registry,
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
    extract_multipart_boundary,
    iter_bus_sse,
    iter_mjpeg_frames,
    query_bool,
    query_float,
    query_int,
    query_str,
)
from sdk.exception import AppError

_MAX_VISION_STREAM_BODY_BYTES = ((MAX_VISION_IMAGE_BYTES * 4) // 3) + 65536


def _ai_vision_stream_list(request: ApiRequest) -> JsonResponse:
    registry = get_streaming_vision_registry(request.state)
    return JsonResponse({"sessions": registry.list_sessions(owner_plugin_id=request.auth_plugin_id)})


def _ai_vision_stream_create(request: ApiRequest) -> JsonResponse:
    config = require_config_manager(request)
    body = request.body
    registry = get_streaming_vision_registry(request.state)

    raw_interval = body.get("intervalMs") if "intervalMs" in body else body.get("interval_ms")
    raw_threshold = (
        body.get("changeThreshold") if "changeThreshold" in body else body.get("change_threshold")
    )
    raw_max_hist = body.get("maxHistory") if "maxHistory" in body else body.get("max_history")
    dedup_raw = body.get("dedupFrames") if "dedupFrames" in body else body.get("dedup_frames", True)
    emit_skipped_raw = (
        body.get("emitSkipped") if "emitSkipped" in body else body.get("emit_skipped", False)
    )
    include_prev_raw = (
        body.get("includePreviousContext")
        if "includePreviousContext" in body
        else body.get("include_previous_context", False)
    )

    interval_ms = optional_int(raw_interval, field_name="intervalMs")
    change_threshold = optional_float(raw_threshold, field_name="changeThreshold")
    max_history = optional_int(raw_max_hist, field_name="maxHistory")

    session = registry.create_session(
        config=config,
        owner_plugin_id=request.auth_plugin_id,
        provider=str(body.get("provider") or "auto").strip() or "auto",
        prompt=str(body.get("prompt") or ""),
        interval_ms=interval_ms if interval_ms is not None else DEFAULT_VISION_INTERVAL_MS,
        dedup_frames=bool(dedup_raw),
        change_threshold=(
            change_threshold if change_threshold is not None else DEFAULT_VISION_CHANGE_THRESHOLD
        ),
        emit_skipped=bool(emit_skipped_raw),
        include_previous_context=bool(include_prev_raw),
        max_history=max_history if max_history is not None else 32,
    )
    return JsonResponse(session.to_dict(), status=HTTPStatus.CREATED)


def _ai_vision_stream_get(request: ApiRequest) -> JsonResponse:
    session_id = request.params["session_id"]
    session = get_streaming_vision_registry(request.state).get_session(
        session_id,
        owner_plugin_id=request.auth_plugin_id,
    )
    return JsonResponse(session.to_dict(include_history=True))


def _ai_vision_stream_events(request: ApiRequest) -> StreamResponse:
    session_id = request.params["session_id"]
    session = get_streaming_vision_registry(request.state).get_session(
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


def _ai_vision_stream_frames(request: ApiRequest) -> JsonResponse:
    session_id = request.params["session_id"]
    session = get_streaming_vision_registry(request.state).get_session(
        session_id,
        owner_plugin_id=request.auth_plugin_id,
    )
    lower_ct = request.content_type.split(";", 1)[0].strip().lower()

    if lower_ct == "multipart/x-mixed-replace":
        if request.body_stream is None:
            raise AppError(
                "ai_gateway.invalid_stream_format",
                fallback_message="MJPEG upload requires Content-Length or Transfer-Encoding: chunked.",
                http_status=400,
            )
        boundary = extract_multipart_boundary(request.content_type)
        prompt = query_str(request.query, "prompt", "")
        force = query_bool(request.query, "force", default=False)
        wait = query_bool(request.query, "wait", default=False)
        wait_timeout = query_float(request.query, "waitTimeoutSec", default=30.0) or 30.0
        after_seq = query_int(request.query, "afterSeq", default=None)
        cursor = session.bus.last_seq if after_seq is None else max(0, after_seq)

        ingested = 0
        for frame_bytes, part_mime in iter_mjpeg_frames(
            request.body_stream,
            boundary=boundary,
            max_frame_bytes=MAX_VISION_IMAGE_BYTES,
        ):
            session.push_frame(
                frame_bytes,
                mime_type=part_mime,
                prompt=prompt,
                force=force,
                wait=wait,
                wait_timeout_sec=wait_timeout,
            )
            ingested += 1
        if ingested == 0:
            raise AppError(
                "ai_gateway.invalid_image",
                fallback_message="MJPEG stream contained no complete image frames.",
                http_status=400,
            )
        snapshot = session.to_dict()
        events, last_seq = session.bus.snapshot(after_seq=cursor)
        snapshot["ingestedFrames"] = ingested
        snapshot["events"] = events
        snapshot["lastSeq"] = last_seq
        return JsonResponse(snapshot)

    if request.body_stream is not None:
        parts: list[bytes] = []
        total = 0
        for chunk in request.body_stream:
            if not chunk:
                continue
            total += len(chunk)
            if total > MAX_VISION_IMAGE_BYTES:
                raise AppError(
                    "ai_gateway.payload_too_large",
                    params={"maxBytes": MAX_VISION_IMAGE_BYTES},
                    fallback_message="Video frame exceeds maximum allowed size (16 MiB).",
                    http_status=413,
                )
            parts.append(chunk)
        image_bytes = b"".join(parts)
        prompt = query_str(request.query, "prompt", "")
        cap_ms = query_int(request.query, "capturedAtMs", default=None)
        force = query_bool(request.query, "force", default=False)
        wait = query_bool(request.query, "wait", default=False)
        wait_timeout = query_float(request.query, "waitTimeoutSec", default=30.0) or 30.0
        after_seq = query_int(request.query, "afterSeq", default=None)
        cursor = session.bus.last_seq if after_seq is None else max(0, after_seq)
        snapshot = session.push_frame(
            image_bytes,
            mime_type=lower_ct,
            prompt=prompt,
            captured_at_ms=cap_ms,
            force=force,
            wait=wait,
            wait_timeout_sec=wait_timeout,
        )
        events, last_seq = session.bus.snapshot(after_seq=cursor)
        snapshot["events"] = events
        snapshot["lastSeq"] = last_seq
        return JsonResponse(snapshot)

    if request.raw_body or (lower_ct and lower_ct != "application/json"):
        prompt = query_str(request.query, "prompt", "")
        cap_ms = query_int(request.query, "capturedAtMs", default=None)
        force = query_bool(request.query, "force", default=False)
        wait = query_bool(request.query, "wait", default=False)
        wait_timeout = query_float(request.query, "waitTimeoutSec", default=30.0) or 30.0
        after_seq = query_int(request.query, "afterSeq", default=None)
        cursor = session.bus.last_seq if after_seq is None else max(0, after_seq)
        snapshot = session.push_frame(
            request.raw_body,
            mime_type=lower_ct,
            prompt=prompt,
            captured_at_ms=cap_ms,
            force=force,
            wait=wait,
            wait_timeout_sec=wait_timeout,
        )
        events, last_seq = session.bus.snapshot(after_seq=cursor)
        snapshot["events"] = events
        snapshot["lastSeq"] = last_seq
        return JsonResponse(snapshot)

    body = request.body
    raw_image = (
        body.get("imageBase64")
        or body.get("image_base64")
        or body.get("imageDataUrl")
        or body.get("image_data_url")
        or body.get("imageUrl")
        or body.get("image_url")
    )
    image_bytes, uri_mime = decode_base64_payload(
        raw_image,
        field_name="imageBase64",
        max_bytes=MAX_VISION_IMAGE_BYTES,
        allow_remote_rejection=True,
    )
    mime_type = str(body.get("mimeType") or body.get("mime_type") or uri_mime or "").strip()
    captured_at_ms = optional_int(
        body.get("capturedAtMs") if "capturedAtMs" in body else body.get("captured_at_ms"),
        field_name="capturedAtMs",
    )
    wait_timeout = optional_float(
        body.get("waitTimeoutSec") if "waitTimeoutSec" in body else body.get("wait_timeout_sec"),
        field_name="waitTimeoutSec",
    )
    after_seq = optional_int(
        body.get("afterSeq") if "afterSeq" in body else body.get("after_seq"),
        field_name="afterSeq",
    )
    cursor = session.bus.last_seq if after_seq is None else max(0, after_seq)
    snapshot = session.push_frame(
        image_bytes,
        mime_type=mime_type,
        prompt=str(body.get("prompt") or ""),
        captured_at_ms=captured_at_ms,
        force=bool(body.get("force", False)),
        wait=bool(body.get("wait", False)),
        wait_timeout_sec=wait_timeout if wait_timeout is not None else 30.0,
    )
    events, last_seq = session.bus.snapshot(after_seq=cursor)
    snapshot["events"] = events
    snapshot["lastSeq"] = last_seq
    return JsonResponse(snapshot)


def _ai_vision_stream_stop(request: ApiRequest) -> JsonResponse:
    session_id = request.params["session_id"]
    registry = get_streaming_vision_registry(request.state)
    session = registry.get_session(session_id, owner_plugin_id=request.auth_plugin_id)
    after_seq = optional_int(
        request.body.get("afterSeq") if "afterSeq" in request.body else request.body.get("after_seq"),
        field_name="afterSeq",
    )
    cursor = session.bus.last_seq if after_seq is None else max(0, after_seq)
    summary = registry.close_session(session_id, owner_plugin_id=request.auth_plugin_id)
    events, last_seq = session.bus.snapshot(after_seq=cursor)
    summary["events"] = events
    summary["lastSeq"] = last_seq
    return JsonResponse(summary)


def _ai_vision_stream_delete(request: ApiRequest) -> JsonResponse:
    session_id = request.params["session_id"]
    summary = get_streaming_vision_registry(request.state).close_session(
        session_id,
        owner_plugin_id=request.auth_plugin_id,
    )
    return JsonResponse(summary)


VISION_STREAM_ROUTES = (
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/ai/vision/stream/sessions",
        handler=_ai_vision_stream_list,
        body_kind=BodyKind.NONE,
        name="ai.vision.stream.list",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/ai/vision/stream/sessions",
        handler=_ai_vision_stream_create,
        body_kind=BodyKind.JSON,
        name="ai.vision.stream.create",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/ai/vision/stream/sessions/{session_id}",
        handler=_ai_vision_stream_get,
        body_kind=BodyKind.NONE,
        name="ai.vision.stream.get",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/ai/vision/stream/sessions/{session_id}/events",
        handler=_ai_vision_stream_events,
        body_kind=BodyKind.NONE,
        name="ai.vision.stream.events",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/ai/vision/stream/sessions/{session_id}/frames",
        handler=_ai_vision_stream_frames,
        body_kind=BodyKind.STREAM,
        name="ai.vision.stream.frames",
        max_body_bytes=_MAX_VISION_STREAM_BODY_BYTES,
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/ai/vision/stream/sessions/{session_id}/stop",
        handler=_ai_vision_stream_stop,
        body_kind=BodyKind.JSON,
        name="ai.vision.stream.stop",
    ),
    Route(
        methods=frozenset({"DELETE"}),
        pattern="/api/ai/vision/stream/sessions/{session_id}",
        handler=_ai_vision_stream_delete,
        body_kind=BodyKind.NONE,
        name="ai.vision.stream.delete",
    ),
)

__all__ = ["VISION_STREAM_ROUTES"]
