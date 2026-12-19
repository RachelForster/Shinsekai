"""HTTP bridge routes for isolated Instant Messaging (/api/im/*)."""

from __future__ import annotations

from http import HTTPStatus
import re
from typing import Any
from urllib.parse import quote

from application.im import (
    clear_im_messages,
    create_im_thread,
    delete_im_thread,
    forward_im_messages,
    get_im_thread,
    list_im_threads,
    mark_im_voice_read,
    record_im_call,
    reroll_im_message,
    resolve_im_voice_file,
    send_im_message,
    trigger_im_proactive,
    update_im_thread,
    warmup_im_voice,
)
from frontend_bridge_core.routes.router import (
    ApiRequest,
    BodyKind,
    JsonResponse,
    Route,
)


def _enrich_message(thread_id: str, raw: Any) -> Any:
    if not isinstance(raw, dict):
        return raw
    effective_tid = str(raw.get("threadId") or thread_id).strip()
    segments = raw.get("message")
    if not effective_tid or not isinstance(segments, list):
        return raw
    enriched_segments: list[Any] = []
    changed = False
    for seg in segments:
        if (
            isinstance(seg, dict)
            and seg.get("type") == "voice"
            and isinstance(seg.get("data"), dict)
        ):
            data = dict(seg["data"])
            voice_id = str(data.get("file_id") or "").strip()
            if voice_id and not data.get("url"):
                data["url"] = (
                    f"/api/im/threads/{quote(effective_tid, safe='')}/voice/{quote(voice_id, safe='')}"
                )
                changed = True
                enriched_segments.append({**seg, "data": data})
                continue
        enriched_segments.append(seg)
    return {**raw, "message": enriched_segments} if changed else raw


def _enrich_payload(thread_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    out = dict(payload)
    for key in ("messages", "appendedMessages", "forwardedMessages"):
        if isinstance(out.get(key), list):
            out[key] = [_enrich_message(thread_id, item) for item in out[key]]
    for key in ("message", "userMessage"):
        if isinstance(out.get(key), dict):
            out[key] = _enrich_message(thread_id, out[key])
    return out


def _list_threads(request: ApiRequest) -> JsonResponse:
    return JsonResponse(list_im_threads(request.state))


def _create_thread(request: ApiRequest) -> JsonResponse:
    res = create_im_thread(request.state, request.body)
    tid = str((res.get("thread") or {}).get("id") or "")
    return JsonResponse(_enrich_payload(tid, res))


def _get_thread(request: ApiRequest) -> JsonResponse:
    tid = request.params["thread_id"]
    return JsonResponse(_enrich_payload(tid, get_im_thread(request.state, tid)))


def _update_thread(request: ApiRequest) -> JsonResponse:
    tid = request.params["thread_id"]
    return JsonResponse(_enrich_payload(tid, update_im_thread(request.state, tid, request.body)))


def _delete_thread(request: ApiRequest) -> JsonResponse:
    return JsonResponse(delete_im_thread(request.state, request.params["thread_id"]))


def _send_message(request: ApiRequest) -> JsonResponse:
    tid = request.params["thread_id"]
    return JsonResponse(_enrich_payload(tid, send_im_message(request.state, tid, request.body)))


def _forward_messages(request: ApiRequest) -> JsonResponse:
    tid = request.params["thread_id"]
    return JsonResponse(_enrich_payload(tid, forward_im_messages(request.state, tid, request.body)))


def _reroll_message(request: ApiRequest) -> JsonResponse:
    tid = request.params["thread_id"]
    return JsonResponse(_enrich_payload(tid, reroll_im_message(request.state, tid)))


def _trigger_proactive(request: ApiRequest) -> JsonResponse:
    tid = request.params["thread_id"]
    return JsonResponse(
        _enrich_payload(tid, trigger_im_proactive(request.state, tid, request.body))
    )


def _record_call(request: ApiRequest) -> JsonResponse:
    tid = request.params["thread_id"]
    return JsonResponse(_enrich_payload(tid, record_im_call(request.state, tid, request.body)))


def _clear_messages(request: ApiRequest) -> JsonResponse:
    tid = request.params["thread_id"]
    raw_after = (request.query.get("afterSeq") or [""])[0].strip()
    after_seq = int(raw_after) if raw_after else None
    return JsonResponse(
        _enrich_payload(tid, clear_im_messages(request.state, tid, after_seq=after_seq))
    )


def _mark_voice_read(request: ApiRequest) -> JsonResponse:
    tid = request.params["thread_id"]
    mid = request.params["message_id"]
    return JsonResponse(_enrich_payload(tid, mark_im_voice_read(request.state, tid, mid)))


def _warmup_voice(request: ApiRequest) -> JsonResponse:
    background = bool(request.body.get("background", True)) if isinstance(request.body, dict) else True
    return JsonResponse(warmup_im_voice(request.state, background=background))


IM_ROUTES = (
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/im/threads",
        handler=_list_threads,
        body_kind=BodyKind.NONE,
        name="im.threads.list",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/im/threads",
        handler=_create_thread,
        name="im.threads.create",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/im/threads/{thread_id}",
        handler=_get_thread,
        body_kind=BodyKind.NONE,
        name="im.threads.get",
    ),
    Route(
        methods=frozenset({"PUT", "POST"}),
        pattern="/api/im/threads/{thread_id}",
        handler=_update_thread,
        name="im.threads.update",
    ),
    Route(
        methods=frozenset({"DELETE"}),
        pattern="/api/im/threads/{thread_id}",
        handler=_delete_thread,
        body_kind=BodyKind.NONE,
        name="im.threads.delete",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/im/threads/{thread_id}/messages",
        handler=_send_message,
        name="im.messages.send",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/im/threads/{thread_id}/forward",
        handler=_forward_messages,
        name="im.messages.forward",
    ),
    Route(
        methods=frozenset({"DELETE"}),
        pattern="/api/im/threads/{thread_id}/messages",
        handler=_clear_messages,
        body_kind=BodyKind.NONE,
        name="im.messages.clear",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/im/threads/{thread_id}/reroll",
        handler=_reroll_message,
        body_kind=BodyKind.NONE,
        name="im.messages.reroll",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/im/threads/{thread_id}/proactive",
        handler=_trigger_proactive,
        name="im.threads.proactive",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/im/threads/{thread_id}/call-records",
        handler=_record_call,
        name="im.threads.call_records",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/im/threads/{thread_id}/messages/{message_id}/voice-read",
        handler=_mark_voice_read,
        body_kind=BodyKind.NONE,
        name="im.messages.voice_read",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/im/voice/warmup",
        handler=_warmup_voice,
        name="im.voice.warmup",
    ),
)

_IM_VOICE_PATH_RE = re.compile(
    r"/api/im/threads/([A-Za-z0-9_-]{3,64})/voice/([A-Za-z0-9_-]{6,64})"
)


def try_dispatch_im_voice(handler: Any, path: str, *, send_body: bool = True) -> bool:
    """Serve synthesized IM voice clips directly via ``resolve_im_voice_file``."""
    match = _IM_VOICE_PATH_RE.fullmatch(path)
    if not match:
        return False
    handler._require_authorized_media_read()
    voice_path = resolve_im_voice_file(handler.state, match[1], match[2])
    if send_body:
        handler._send_local_file(voice_path)
    else:
        handler._send_local_file(voice_path, send_body=False)
    return True


__all__ = ["IM_ROUTES", "try_dispatch_im_voice"]
