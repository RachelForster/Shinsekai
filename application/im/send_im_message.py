"""Stateless IM turn execution, reroll, and proactive contact/call triggers."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
import time
from typing import Any
from uuid import uuid4

from application.ai_gateway.run_llm import complete_gateway_llm
from application.im.history.compact_im_history import (
    compact_im_messages_if_needed,
    sanitize_im_llm_payload,
)
from application.im.config import get_im_store, require_thread
from application.im.history.context import (
    build_im_ephemeral_prompt,
    build_im_llm_messages,
    resolve_ui_locale,
)
from application.im.history.extract_im_memories import (
    extract_im_memories_before_compact,
    schedule_im_memory_extraction,
)
from application.im.history.memory_bridge import recall_shared_im_memory
from application.im.voice import should_synthesize_im_voice, synthesize_im_voice
from application.im.protocol.wire_models import (
    ImCallMode,
    ImDetailType,
    ImIncomingCallInviteDto,
    ImMessageDto,
    ImProactiveResultDto,
    ImSendResultDto,
    ImThreadSummaryDto,
)
from application.im.protocol.xml_protocol import parse_im_llm_reply_result
from core.storage.stores.im_models import ImMessage, ImThread
from core.storage.stores.im_segments import (
    derive_alt_message,
    make_file_segment,
    make_image_segment,
    make_text_segment,
    make_voice_segment,
    normalize_onebot_segments,
)
from sdk.adapters.usage import usage_feature
from sdk.exception import AppError
from sdk.logging import get_logger

logger = get_logger(__name__)


def _previous_assistant_text(history: Sequence[ImMessage]) -> str:
    for item in reversed(history):
        if item.role != "assistant":
            continue
        body = derive_alt_message(normalize_onebot_segments(item.segments)) or str(item.content or "")
        if body.strip():
            return body.strip()
    return ""


def _normalize_attachments(raw: Any) -> list[dict[str, Any]]:
    if not isinstance(raw, Sequence) or isinstance(raw, (str, bytes)):
        return []
    out: list[dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, Mapping):
            continue
        kind = "image" if str(item.get("kind") or "").lower() == "image" else "file"
        entry = {
            "kind": kind,
            "name": str(item.get("name") or "attachment").strip(),
            "path": str(item.get("path") or "").strip(),
        }
        if item.get("mimeType"):
            entry["mimeType"] = str(item["mimeType"])
        out.append(entry)
    return out


def _build_user_segments(
    payload: Mapping[str, Any],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], str]:
    raw_segments = normalize_onebot_segments(payload.get("message"))
    attachments = _normalize_attachments(payload.get("attachments"))
    text = str(payload.get("text") or "").strip()

    if raw_segments:
        alt_text = derive_alt_message(raw_segments)
        return raw_segments, attachments, alt_text

    segments: list[dict[str, Any]] = []
    if text:
        segments.append(make_text_segment(text))
    for att in attachments:
        name = str(att.get("name") or "").strip()
        path = str(att.get("path") or "").strip()
        file_id = path or name
        if not file_id:
            continue
        if att.get("kind") == "image":
            segments.append(make_image_segment(file_id, name=name or file_id, path=path))
        else:
            segments.append(make_file_segment(file_id, name=name or file_id, path=path))
    alt_text = text or derive_alt_message(segments)
    return segments, attachments, alt_text


def _generate_im_replies(
    state: Any,
    *,
    thread: ImThread,
    user_text: str,
    call_mode: str = "",
    caller: str = "",
    proactive_idle_minutes: int | None = None,
    proactive_allow_calls: bool | None = None,
    call_accepted_mode: str = "",
    sync_memory_write: bool = False,
    user_message: ImMessage | None = None,
) -> dict[str, Any]:
    store = get_im_store(state)
    checkpoint = store.get_latest_compact_checkpoint(thread.id)
    history = store.list_messages(
        thread.id,
        after_seq=checkpoint.up_to_seq if checkpoint is not None else None,
    )
    prev_assistant = _previous_assistant_text(history)
    if not prev_assistant and checkpoint is not None:
        prev_assistant = _previous_assistant_text(store.list_messages(thread.id, limit=6))

    memory_block, recalled_ids = recall_shared_im_memory(
        state,
        characters=thread.characters,
        user_text=user_text,
        previous_assistant_text=prev_assistant,
    )

    call_status = "active" if call_mode in {"voice", "video"} else "idle"
    base_messages, _binding = build_im_llm_messages(
        state,
        thread,
        history,
        memory_block=memory_block,
        call_status=call_status,
        call_mode=call_mode,
        caller=caller,
        checkpoint=checkpoint,
        include_seq_metadata=True,
        include_ephemeral_prompt=False,
    )
    compacted_messages, _compacted = compact_im_messages_if_needed(
        state,
        store=store,
        thread_id=thread.id,
        messages=base_messages,
        llm_complete=complete_gateway_llm,
        on_before_compact=lambda ctx: extract_im_memories_before_compact(
            state,
            store=store,
            thread_id=thread.id,
            context=ctx,
            llm_complete=complete_gateway_llm,
        ),
    )
    llm_messages = sanitize_im_llm_payload(compacted_messages)
    ephemeral = build_im_ephemeral_prompt(
        thread=thread,
        characters=thread.characters,
        locale=resolve_ui_locale(state),
        call_accepted_mode=call_accepted_mode,
        caller=caller,
        proactive_idle_minutes=proactive_idle_minutes,
        proactive_allow_calls=proactive_allow_calls,
    )
    if ephemeral is not None:
        if llm_messages and llm_messages[-1].get("role") == "user":
            prev_text = str(llm_messages[-1].get("content") or "").strip()
            ephem_text = str(ephemeral.get("content") or "").strip()
            llm_messages[-1]["content"] = (
                f"{prev_text}\n\n{ephem_text}" if prev_text else ephem_text
            )
        else:
            llm_messages.append(ephemeral)

    allow_calls = (
        bool(thread.proactive_allow_calls)
        if proactive_allow_calls is None
        else bool(proactive_allow_calls)
    )
    if call_status == "active" or call_accepted_mode:
        allow_calls = False
    allow_silent = not (call_status == "active" or bool(call_accepted_mode))

    reply_feature = "proactive" if proactive_idle_minutes is not None else "chat"
    with usage_feature(reply_feature):
        result = complete_gateway_llm(
            config=getattr(state, "config_manager", None),
            messages=llm_messages,
            extra_params={"response_format": {"type": "text"}},
        )
        parsed = parse_im_llm_reply_result(
            result.content,
            allowed_speakers=thread.characters,
            allow_calls=allow_calls,
        )
        parsed_items = list(parsed.items)
        call_invite = parsed.call_invite
        intentional_silent = bool(allow_silent and parsed.silent)
        if not parsed_items and call_invite is None and not intentional_silent:
            raw_content = str(getattr(result, "content", "") or "")
            raw_reasoning = str(getattr(result, "reasoning", "") or "")
            logger.warning(
                "IM LLM reply parsed empty; retrying once",
                extra={
                    "event": "im.reply.empty_retry",
                    "thread_id": thread.id,
                    "provider": getattr(result, "provider", ""),
                    "model": getattr(result, "model", ""),
                    "content_len": len(raw_content),
                    "reasoning_len": len(raw_reasoning),
                    "content_preview": raw_content[:200],
                },
            )
            result = complete_gateway_llm(
                config=getattr(state, "config_manager", None),
                messages=llm_messages,
                extra_params={"response_format": {"type": "text"}},
            )
            parsed = parse_im_llm_reply_result(
                result.content,
                allowed_speakers=thread.characters,
                allow_calls=allow_calls,
            )
            parsed_items = list(parsed.items)
            call_invite = parsed.call_invite
            intentional_silent = bool(allow_silent and parsed.silent)
            if not parsed_items and call_invite is None and not intentional_silent:
                retry_content = str(getattr(result, "content", "") or "")
                retry_reasoning = str(getattr(result, "reasoning", "") or "")
                logger.warning(
                    "IM LLM reply remained empty after retry",
                    extra={
                        "event": "im.reply.empty_after_retry",
                        "thread_id": thread.id,
                        "provider": getattr(result, "provider", ""),
                        "model": getattr(result, "model", ""),
                        "content_len": len(retry_content),
                        "reasoning_len": len(retry_reasoning),
                        "content_preview": retry_content[:200],
                    },
                )
                raise AppError(
                    "ai_gateway.llm_empty_response",
                    fallback_message="The language model returned an empty reply.",
                    http_status=502,
                )
        if not parsed_items and call_invite is None and intentional_silent:
            logger.info(
                "IM LLM intentionally chose not to reply",
                extra={
                    "event": "im.reply.silent",
                    "thread_id": thread.id,
                    "feature": reply_feature,
                },
            )

    appended: list[ImMessage] = []
    voice_warnings: list[str] = []
    effective_call_mode = call_mode or call_accepted_mode

    for index, item in enumerate(parsed_items):
        msg_type = "text"
        voice_id = ""
        voice_duration_ms = 0
        base_segments = list(item.segments) if item.segments else [make_text_segment(item.text)]
        msg_segments = list(base_segments)

        if should_synthesize_im_voice(
            voice_frequency=thread.voice_frequency,
            requested_type=item.message_type,
            call_mode=effective_call_mode,
            text=item.text,
            turn_index=index,
        ):
            tts_text = item.translate.strip() or item.text
            synth, warning = synthesize_im_voice(
                state,
                thread_id=thread.id,
                character_name=item.speaker,
                text=tts_text,
            )
            if synth is not None:
                voice_id = synth.voice_id
                voice_duration_ms = synth.duration_ms
                if effective_call_mode:
                    msg_segments = [
                        *base_segments,
                        make_voice_segment(
                            voice_id,
                            duration_ms=voice_duration_ms,
                            read=True,
                            translate=item.translate,
                        ),
                    ]
                else:
                    msg_type = "voice"
                    msg_segments = [
                        make_voice_segment(
                            voice_id,
                            duration_ms=voice_duration_ms,
                            read=False,
                            text=item.text,
                            translate=item.translate,
                        )
                    ]
            elif warning:
                voice_warnings.append(warning)

        row = ImMessage(
            id=f"imm_{uuid4().hex[:20]}",
            thread_id=thread.id,
            role="assistant",
            speaker=item.speaker,
            content=item.text,
            message_type=msg_type,
            voice_id=voice_id,
            voice_duration_ms=voice_duration_ms,
            voice_read=bool(effective_call_mode),
            segments=msg_segments,
            created_at=time.time(),
        )
        appended.append(store.append_message(thread.id, row))

    if appended:
        schedule_im_memory_extraction(
            state,
            store=store,
            thread_id=thread.id,
            llm_complete=complete_gateway_llm,
            sync=sync_memory_write,
        )

    refreshed = require_thread(store, thread.id)
    detail_type: ImDetailType = "group" if refreshed.chat_type == "group" else "private"
    invite_dto: ImIncomingCallInviteDto | None = None
    if call_invite is not None:
        invite_mode: ImCallMode = "video" if call_invite.mode == "video" else "voice"
        invite_dto = ImIncomingCallInviteDto(
            mode=invite_mode,
            caller=call_invite.caller,
            reason=call_invite.reason,
        )
    voice_warning = voice_warnings[0] if voice_warnings else None
    thread_dto = ImThreadSummaryDto.from_thread(refreshed)
    appended_dtos = [
        ImMessageDto.from_message(msg, detail_type=detail_type) for msg in appended
    ]
    if user_message is not None:
        return ImSendResultDto(
            thread=thread_dto,
            userMessage=ImMessageDto.from_message(user_message, detail_type=detail_type),
            appendedMessages=appended_dtos,
            recalledMemoryCount=len(recalled_ids),
            incomingCall=invite_dto,
            voiceWarning=voice_warning,
        ).to_wire()
    return ImProactiveResultDto(
        thread=thread_dto,
        appendedMessages=appended_dtos,
        recalledMemoryCount=len(recalled_ids),
        incomingCall=invite_dto,
        voiceWarning=voice_warning,
    ).to_wire()


def send_im_message(
    state: Any,
    thread_id: str,
    payload: Mapping[str, Any],
) -> dict[str, Any]:
    """Append a user message (OneBot 12 segments or shorthand) and run one stateless turn."""
    store = get_im_store(state)
    thread = require_thread(store, thread_id)
    segments, attachments, alt_text = _build_user_segments(payload)
    if not segments:
        raise AppError(
            "im.empty_message",
            fallback_message="Message text or attachment is required.",
            http_status=400,
        )

    call_mode = str(payload.get("callMode") or payload.get("call_mode") or "").strip().lower()
    if call_mode not in {"voice", "video"}:
        call_mode = ""
    caller = str(payload.get("caller") or "").strip()
    user_speaker = thread.player_character or "User"

    user_msg = ImMessage(
        id=f"imm_{uuid4().hex[:20]}",
        thread_id=thread.id,
        role="user",
        speaker=user_speaker,
        content=alt_text,
        message_type="text",
        attachments=attachments,
        segments=segments,
        created_at=time.time(),
    )
    saved_user = store.append_message(thread.id, user_msg)
    return _generate_im_replies(
        state,
        thread=thread,
        user_text=alt_text,
        call_mode=call_mode,
        caller=caller,
        user_message=saved_user,
    )


def reroll_im_message(state: Any, thread_id: str) -> dict[str, Any]:
    """Remove trailing assistant turn and regenerate reply for the last user turn."""
    store = get_im_store(state)
    thread = require_thread(store, thread_id)
    _deleted, last_user = store.delete_last_assistant_turn(thread.id)
    if last_user is None:
        raise AppError(
            "im.nothing_to_reroll",
            fallback_message="No previous user message found to regenerate.",
            http_status=400,
        )
    user_text = derive_alt_message(normalize_onebot_segments(last_user.segments)) or last_user.content
    return _generate_im_replies(
        state,
        thread=thread,
        user_text=user_text,
    )


def trigger_im_proactive(
    state: Any,
    thread_id: str,
    payload: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Generate a proactive check-in or call-accepted greeting on an IM thread."""
    body = payload if isinstance(payload, Mapping) else {}
    store = get_im_store(state)
    thread = require_thread(store, thread_id)

    accepted_mode = str(
        body.get("acceptedCallMode") or body.get("accepted_call_mode") or ""
    ).strip().lower()
    accepted_caller = str(
        body.get("acceptedCaller") or body.get("accepted_caller") or ""
    ).strip()

    if accepted_mode in {"voice", "video"}:
        return _generate_im_replies(
            state,
            thread=thread,
            user_text="",
            caller=accepted_caller,
            call_accepted_mode=accepted_mode,
        )

    raw_allow = (
        body.get("allowCalls") if "allowCalls" in body else body.get("allow_calls")
    )
    allow_calls = bool(thread.proactive_allow_calls) if raw_allow is None else bool(raw_allow)
    idle_minutes = max(1, int(body.get("idleMinutes") or 3))
    return _generate_im_replies(
        state,
        thread=thread,
        user_text="",
        proactive_idle_minutes=idle_minutes,
        proactive_allow_calls=allow_calls,
    )


__all__ = [
    "reroll_im_message",
    "send_im_message",
    "trigger_im_proactive",
]
