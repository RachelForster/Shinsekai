"""Stateless IM turn execution, reroll, and proactive contact/call triggers."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
import time
from typing import Any
from uuid import uuid4

from application.ai_gateway.run_llm import complete_gateway_llm
from application.im.compact_im_history import (
    compact_im_messages_if_needed,
    sanitize_im_llm_payload,
)
from application.im.config import get_im_store, require_thread
from application.im.context import (
    build_im_ephemeral_prompt,
    build_im_llm_messages,
    parse_im_llm_reply,
    resolve_ui_locale,
)
from application.im.extract_im_memories import (
    extract_im_memories_before_compact,
    schedule_im_memory_extraction,
)
from application.im.memory_bridge import recall_shared_im_memory
from application.im.voice import should_synthesize_im_voice, synthesize_im_voice
from core.storage.stores.im_models import ImMessage, ImThread
from sdk.adapters.usage import usage_feature
from sdk.exception import AppError


def _previous_assistant_text(history: Sequence[ImMessage]) -> str:
    for item in reversed(history):
        if item.role == "assistant" and item.content.strip():
            return item.content.strip()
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
        llm_messages.append(ephemeral)

    reply_feature = "proactive" if proactive_idle_minutes is not None else "chat"
    with usage_feature(reply_feature):
        result = complete_gateway_llm(
            config=getattr(state, "config_manager", None),
            messages=llm_messages,
            extra_params={"response_format": {"type": "json_object"}},
        )

    allow_calls = (
        bool(thread.proactive_allow_calls)
        if proactive_allow_calls is None
        else bool(proactive_allow_calls)
    )
    if call_status == "active" or call_accepted_mode:
        allow_calls = False

    parsed_items, call_invite = parse_im_llm_reply(
        result.content,
        allowed_speakers=thread.characters,
        allow_calls=allow_calls,
    )

    appended: list[ImMessage] = []
    voice_warnings: list[str] = []
    effective_call_mode = call_mode or call_accepted_mode

    for index, item in enumerate(parsed_items):
        msg_type = "text"
        voice_id = ""
        voice_duration_ms = 0
        if should_synthesize_im_voice(
            voice_frequency=thread.voice_frequency,
            requested_type=item.message_type,
            call_mode=effective_call_mode,
            text=item.text,
            turn_index=index,
        ):
            synth, warning = synthesize_im_voice(
                state,
                thread_id=thread.id,
                character_name=item.speaker,
                text=item.text,
            )
            if synth is not None:
                voice_id = synth.voice_id
                voice_duration_ms = synth.duration_ms
                if not effective_call_mode:
                    msg_type = "voice"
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
    out: dict[str, Any] = {
        "thread": refreshed.to_summary_dict(),
        "appendedMessages": [msg.to_message_dict() for msg in appended],
        "recalledMemoryCount": len(recalled_ids),
    }
    if call_invite is not None:
        out["incomingCall"] = {
            "mode": call_invite.mode,
            "caller": call_invite.caller,
            "reason": call_invite.reason,
        }
    if voice_warnings:
        out["voiceWarning"] = voice_warnings[0]
    return out


def send_im_message(
    state: Any,
    thread_id: str,
    payload: Mapping[str, Any],
) -> dict[str, Any]:
    """Append a user message and run a stateless LLM turn in ``thread_id``."""
    store = get_im_store(state)
    thread = require_thread(store, thread_id)
    text = str(payload.get("text") or "").strip()
    attachments = _normalize_attachments(payload.get("attachments"))
    if not text and not attachments:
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
        content=text,
        message_type="text",
        attachments=attachments,
        created_at=time.time(),
    )
    saved_user = store.append_message(thread.id, user_msg)
    reply_payload = _generate_im_replies(
        state,
        thread=thread,
        user_text=text,
        call_mode=call_mode,
        caller=caller,
    )
    return {
        **reply_payload,
        "userMessage": saved_user.to_message_dict(),
    }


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
    return _generate_im_replies(
        state,
        thread=thread,
        user_text=last_user.content,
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
