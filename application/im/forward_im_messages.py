"""Forward selected IM messages (single or merged) from one thread to another."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
import time
from typing import Any
from uuid import uuid4

from application.im.config import get_im_store, require_thread
from application.im.protocol.wire_models import (
    ImDetailType,
    ImIncomingCallInviteDto,
    ImMessageDto,
    ImThreadSummaryDto,
)
from application.im.protocol.wire_models import ImForwardResultDto
from application.im.send_im_message import generate_im_replies
from core.storage.stores.im_models import ImMessage, ImThread
from core.storage.stores.im_segments import (
    derive_alt_message,
    find_forward_segment,
    find_voice_segment,
    format_forward_alt,
    format_forward_for_llm,
    is_call_record_segments,
    make_forward_segment,
    make_text_segment,
    normalize_onebot_segments,
)
from sdk.exception import AppError


def _format_source_message_text(msg: ImMessage) -> str:
    segs = normalize_onebot_segments(msg.segments)
    if segs:
        if is_call_record_segments(segs):
            return derive_alt_message(segs)
        fwd = find_forward_segment(segs)
        if fwd is not None:
            return format_forward_for_llm(fwd["data"])
        text = derive_alt_message(segs)
        if text:
            return text
        voice = find_voice_segment(segs)
        if voice is not None:
            return str(voice["data"].get("text") or "").strip() or "[voice]"
    return str(msg.content or "").strip()


def _segments_for_single_forward(msg: ImMessage) -> list[dict[str, Any]]:
    segs = normalize_onebot_segments(msg.segments)
    if not segs:
        fallback = str(msg.content or "").strip()
        return [make_text_segment(fallback)] if fallback else []
    if is_call_record_segments(segs):
        return [make_text_segment(derive_alt_message(segs))]
    kept = [
        seg
        for seg in segs
        if str(seg.get("type") or "").lower()
        in {"text", "mention", "mention_all", "image", "file", "shinsekai.forward"}
    ]
    if kept:
        return kept
    text = _format_source_message_text(msg)
    return [make_text_segment(text)] if text else []


def _select_source_messages(
    store: Any,
    source_thread: ImThread,
    raw_ids: Any,
) -> list[ImMessage]:
    if not isinstance(raw_ids, Sequence) or isinstance(raw_ids, (str, bytes)):
        return []
    wanted = {str(item or "").strip() for item in raw_ids if str(item or "").strip()}
    if not wanted:
        return []
    return [msg for msg in store.list_messages(source_thread.id) if msg.id in wanted]


def forward_im_messages(
    state: Any,
    target_thread_id: str,
    payload: Mapping[str, Any],
) -> dict[str, Any]:
    """Forward selected messages from ``sourceThreadId`` into ``target_thread_id``."""
    store = get_im_store(state)
    target_thread = require_thread(store, target_thread_id)
    source_tid = str(
        payload.get("sourceThreadId") or payload.get("source_thread_id") or ""
    ).strip()
    if not source_tid:
        raise AppError(
            "im.forward_source_required",
            fallback_message="Source thread ID is required.",
            http_status=400,
        )
    source_thread = require_thread(store, source_tid)
    selected = _select_source_messages(
        store,
        source_thread,
        payload.get("messageIds") if "messageIds" in payload else payload.get("message_ids"),
    )
    if not selected:
        raise AppError(
            "im.empty_message",
            fallback_message="Select at least one valid message to forward.",
            http_status=400,
        )

    raw_mode = str(payload.get("mode") or "merged").strip().lower()
    mode = "single" if raw_mode == "single" else "merged"
    comment = str(payload.get("comment") or "").strip()
    user_speaker = target_thread.player_character or "User"
    now_ts = time.time()

    forwarded_rows: list[ImMessage] = []
    llm_text_parts: list[str] = []

    if mode == "merged":
        title = source_thread.title or " · ".join(source_thread.characters[:3]) or "Chat History"
        items: list[dict[str, Any]] = []
        for msg in selected:
            sender = (
                str(msg.speaker or "").strip()
                or (source_thread.player_character or "User" if msg.role == "user" else "Assistant")
            )
            created_ms = int(msg.created_at * 1000) if msg.created_at > 0 else 0
            nested_fwd = find_forward_segment(normalize_onebot_segments(msg.segments))
            if nested_fwd is not None:
                items.append(
                    {
                        "sender": sender,
                        "text": format_forward_alt(nested_fwd["data"]),
                        "created_at": created_ms,
                        "forward": nested_fwd["data"],
                    }
                )
                continue
            body = _format_source_message_text(msg)
            if not body:
                continue
            items.append(
                {
                    "sender": sender,
                    "text": body,
                    "created_at": created_ms,
                }
            )
        if not items:
            raise AppError(
                "im.empty_message",
                fallback_message="Selected messages contain no forwardable content.",
                http_status=400,
            )
        fwd_seg = make_forward_segment(title, items, source_thread_id=source_thread.id)
        fwd_row = store.append_message(
            target_thread.id,
            ImMessage(
                id=f"imm_{uuid4().hex[:20]}",
                thread_id=target_thread.id,
                role="user",
                speaker=user_speaker,
                content=derive_alt_message([fwd_seg]),
                message_type="text",
                segments=[fwd_seg],
                created_at=now_ts,
            ),
        )
        forwarded_rows.append(fwd_row)
        llm_text_parts.append(format_forward_for_llm(fwd_seg["data"]))
    else:
        for idx, msg in enumerate(selected):
            segs = _segments_for_single_forward(msg)
            if not segs:
                continue
            alt_text = derive_alt_message(segs)
            if not alt_text:
                continue
            saved = store.append_message(
                target_thread.id,
                ImMessage(
                    id=f"imm_{uuid4().hex[:20]}",
                    thread_id=target_thread.id,
                    role="user",
                    speaker=user_speaker,
                    content=alt_text,
                    message_type="text",
                    segments=segs,
                    created_at=now_ts + idx * 0.001,
                ),
            )
            forwarded_rows.append(saved)
            llm_text_parts.append(alt_text)

    if comment:
        comment_seg = make_text_segment(comment)
        saved_comment = store.append_message(
            target_thread.id,
            ImMessage(
                id=f"imm_{uuid4().hex[:20]}",
                thread_id=target_thread.id,
                role="user",
                speaker=user_speaker,
                content=comment,
                message_type="text",
                segments=[comment_seg],
                created_at=time.time(),
            ),
        )
        forwarded_rows.append(saved_comment)
        llm_text_parts.append(comment)

    if not forwarded_rows:
        raise AppError(
            "im.empty_message",
            fallback_message="Selected messages contain no forwardable content.",
            http_status=400,
        )

    reply = generate_im_replies(
        state,
        thread=target_thread,
        user_text="\n".join(llm_text_parts),
        user_message=None,
    )
    detail_type: ImDetailType = "group" if target_thread.chat_type == "group" else "private"
    invite = reply.get("incomingCall")
    invite_dto = (
        ImIncomingCallInviteDto(**invite) if isinstance(invite, Mapping) else None
    )
    return ImForwardResultDto(
        thread=ImThreadSummaryDto.model_validate(reply["thread"]),
        forwardedMessages=[
            ImMessageDto.from_message(row, detail_type=detail_type) for row in forwarded_rows
        ],
        appendedMessages=[
            ImMessageDto.model_validate(item) for item in (reply.get("appendedMessages") or ())
        ],
        recalledMemoryCount=int(reply.get("recalledMemoryCount") or 0),
        incomingCall=invite_dto,
        voiceWarning=reply.get("voiceWarning"),
    ).to_wire()


__all__ = ["forward_im_messages"]
