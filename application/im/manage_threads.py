"""Thread lifecycle, template context resolution, and history actions for IM."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
import shutil
import time
from typing import Any
from uuid import uuid4

from application.im.config import (
    apply_im_thread_patch,
    filter_ai_characters,
    format_im_call_record,
    get_im_store,
    require_thread,
    resolve_player_character_name,
    resolve_project_root_path,
)
from application.im.history.context import resolve_thread_template_context
from application.im.history import memory_bridge
from application.im.stage_directives import resolve_default_thread_background_path
from application.im.voice import is_tts_configured, warmup_im_voice
from application.im.protocol.wire_models import (
    ImDetailType,
    ImMessageDto,
    ImRecordCallResultDto,
    ImThreadContextDto,
    ImThreadDetailDto,
    ImThreadSummaryDto,
)
from core.storage.layout import StorageLayout
from core.storage.stores.im_models import (
    ImMessage,
    ImThread,
    clamp_im_proactive_interval,
    normalize_im_chat_type,
    normalize_im_voice_frequency,
)
from core.storage.stores.im_segments import make_call_record_segment
from sdk.exception import AppError


def list_im_threads(state: Any) -> dict[str, Any]:
    """List all standalone IM threads stored in ``data/shinsekai.db``."""
    store = get_im_store(state)
    return {
        "threads": [
            ImThreadSummaryDto.from_thread(thread).to_wire()
            for thread in store.list_threads()
        ],
    }


def _build_thread_context_dto(
    state: Any,
    thread: ImThread,
    *,
    start_memory_loading: bool = False,
) -> ImThreadContextDto:
    binding = resolve_thread_template_context(state, thread)
    if not thread.memory_enabled:
        mem_ready, mem_status = False, "disabled"
    else:
        mem_ready, mem_status = memory_bridge.is_shared_memory_available(
            start_loading=start_memory_loading
        )
    tts_ready, tts_provider = is_tts_configured(state)
    return ImThreadContextDto(
        templateId=binding.template_id,
        templateName=binding.template_name or thread.template_name,
        templateScenario=binding.scenario,
        hasCustomSystemPrompt=bool(str(thread.system_prompt or "").strip()),
        sharedMemoryAvailable=mem_ready,
        sharedMemoryStatus=mem_status,
        ttsConfigured=tts_ready,
        ttsProvider=tts_provider,
        defaultBackgroundPath=resolve_default_thread_background_path(state, thread),
    )


def get_im_thread(state: Any, thread_id: str) -> dict[str, Any]:
    """Switch to an IM thread: load history, template context, and warm voice silently."""
    store = get_im_store(state)
    thread = require_thread(store, thread_id)
    if thread.unread_count > 0:
        updated = store.mark_thread_read(thread.id)
        if updated is not None:
            thread = updated
    detail_type: ImDetailType = "group" if thread.chat_type == "group" else "private"
    messages = [
        ImMessageDto.from_message(msg, detail_type=detail_type)
        for msg in store.list_messages(thread.id)
    ]
    context = _build_thread_context_dto(
        state,
        thread,
        start_memory_loading=bool(thread.memory_enabled),
    )
    if thread.voice_frequency != "off" and context.ttsConfigured:
        warmup_im_voice(state, background=True)
    return ImThreadDetailDto(
        thread=ImThreadSummaryDto.from_thread(thread),
        messages=messages,
        context=context,
    ).to_wire()


def create_im_thread(state: Any, payload: Mapping[str, Any]) -> dict[str, Any]:
    """Create a new 1v1 or group IM thread in ``data/im.db`` without booting a stage process."""
    cfg_mgr = getattr(state, "config_manager", None)
    raw_chars = payload.get("characters")
    if not isinstance(raw_chars, Sequence) or isinstance(raw_chars, (str, bytes)):
        raw_chars = []
    player_char = resolve_player_character_name(
        cfg_mgr,
        payload.get("playerCharacter")
        if "playerCharacter" in payload
        else payload.get("player_character"),
    )
    characters = filter_ai_characters(cfg_mgr, raw_chars, player_character=player_char)
    if not characters:
        raise AppError(
            "im.characters_required",
            fallback_message="Select at least one character to start an IM thread.",
            http_status=400,
        )

    chat_type = normalize_im_chat_type(
        payload.get("chatType") if "chatType" in payload else payload.get("chat_type"),
        characters,
    )
    raw_title = str(payload.get("title") or "").strip()[:120]
    title = raw_title or " · ".join(characters[:3])
    template_id = str(
        payload.get("templateId") if "templateId" in payload else payload.get("template_id") or ""
    ).strip()
    template_name = str(
        payload.get("templateName")
        if "templateName" in payload
        else payload.get("template_name") or ""
    ).strip()[:120]
    system_prompt = str(
        payload.get("systemPrompt")
        if "systemPrompt" in payload
        else payload.get("system_prompt") or ""
    )
    topic = " ".join(str(payload.get("topic") or "").split())[:300]
    voice_frequency = normalize_im_voice_frequency(
        payload.get("voiceFrequency")
        if "voiceFrequency" in payload
        else payload.get("voice_frequency")
    )
    proactive_enabled = bool(
        payload.get("proactiveEnabled")
        if "proactiveEnabled" in payload
        else payload.get("proactive_enabled", True)
    )
    proactive_interval = clamp_im_proactive_interval(
        payload.get("proactiveIntervalSec")
        if "proactiveIntervalSec" in payload
        else payload.get("proactive_interval_sec")
    )
    proactive_allow_calls = bool(
        payload.get("proactiveAllowCalls")
        if "proactiveAllowCalls" in payload
        else payload.get("proactive_allow_calls", True)
    )
    raw_mem = (
        payload.get("memoryEnabled")
        if "memoryEnabled" in payload
        else payload.get("memory_enabled")
    )
    memory_enabled = True if raw_mem is None else bool(raw_mem)

    draft = ImThread(
        id=f"im_{uuid4().hex[:16]}",
        title=title,
        chat_type=chat_type,
        characters=characters,
        player_character=player_char,
        template_id=template_id,
        template_name=template_name,
        system_prompt=system_prompt,
        topic=topic,
        voice_frequency=voice_frequency,
        proactive_enabled=proactive_enabled,
        proactive_interval_sec=proactive_interval,
        proactive_allow_calls=proactive_allow_calls,
        memory_enabled=memory_enabled,
        updated_at=time.time(),
    )
    if template_id and not draft.template_name:
        binding = resolve_thread_template_context(state, draft)
        if binding.template_name:
            draft = draft.model_copy(update={"template_name": binding.template_name})

    store = get_im_store(state)
    created = store.create_thread(draft)
    return get_im_thread(state, created.id)


def update_im_thread(
    state: Any,
    thread_id: str,
    payload: Mapping[str, Any],
) -> dict[str, Any]:
    """Update thread template binding, cast, or IM behavior settings."""
    store = get_im_store(state)
    cfg_mgr = getattr(state, "config_manager", None)

    def _apply(current: ImThread) -> ImThread:
        updated = apply_im_thread_patch(current, payload, config_manager=cfg_mgr)
        if updated.template_id and not updated.template_name:
            binding = resolve_thread_template_context(state, updated)
            if binding.template_name:
                updated = updated.model_copy(update={"template_name": binding.template_name})
        return updated

    updated = store.update_thread(thread_id, _apply)
    if updated is None:
        require_thread(store, thread_id)
    return get_im_thread(state, thread_id)


def delete_im_thread(state: Any, thread_id: str) -> dict[str, Any]:
    """Delete an IM thread and its locally synthesized voice clips."""
    store = get_im_store(state)
    clean_id = str(thread_id or "").strip()
    removed = store.delete_thread(clean_id)
    if not removed:
        raise AppError(
            "im.thread_not_found",
            params={"threadId": clean_id},
            fallback_message=f"IM thread not found: {clean_id}",
            http_status=404,
        )
    if clean_id.replace("-", "").replace("_", "").isalnum():
        voice_dir = StorageLayout(resolve_project_root_path(state)).media_dir("im_voice", clean_id)
        shutil.rmtree(voice_dir, ignore_errors=True)
    return {"ok": True, "deletedThreadId": clean_id}


def clear_im_messages(
    state: Any,
    thread_id: str,
    *,
    after_seq: int | None = None,
) -> dict[str, Any]:
    """Clear all or trailing IM messages in one thread without affecting normal chat."""
    store = get_im_store(state)
    require_thread(store, thread_id)
    if after_seq is not None and int(after_seq) >= 0:
        deleted = store.delete_messages_after(thread_id, int(after_seq))
    else:
        deleted = store.clear_messages(thread_id)
    return {
        "ok": True,
        "deleted": deleted,
        **get_im_thread(state, thread_id),
    }


def mark_im_voice_read(state: Any, thread_id: str, message_id: str) -> dict[str, Any]:
    """Persist voice-note playback state into the isolated IM message table."""
    store = get_im_store(state)
    thread = require_thread(store, thread_id)
    updated = store.mark_voice_read(thread_id, message_id)
    if updated is None:
        raise AppError(
            "im.message_not_found",
            params={"messageId": message_id},
            fallback_message=f"IM message not found: {message_id}",
            http_status=404,
        )
    detail_type: ImDetailType = "group" if thread.chat_type == "group" else "private"
    return {"ok": True, "message": ImMessageDto.from_message(updated, detail_type=detail_type).to_wire()}


def record_im_call(
    state: Any,
    thread_id: str,
    payload: Mapping[str, Any],
) -> dict[str, Any]:
    """Record a voice/video call outcome pill into the isolated IM message table."""
    store = get_im_store(state)
    thread = require_thread(store, thread_id)
    mode = str(payload.get("mode") or "voice").strip().lower()
    outcome = str(payload.get("outcome") or "ended").strip().lower()
    duration_sec = max(0, int(payload.get("durationSec") or 0))
    caller = str(payload.get("caller") or (thread.characters[0] if thread.characters else "")).strip()
    marker = format_im_call_record(mode, outcome, duration_sec, caller)
    msg = ImMessage(
        id=f"imm_{uuid4().hex[:20]}",
        thread_id=thread.id,
        role="system",
        speaker=caller,
        content=marker,
        message_type="call_record",
        segments=[make_call_record_segment(mode, outcome, duration_sec, caller)],
        created_at=time.time(),
    )
    stored = store.append_message(thread.id, msg, preview=marker)
    refreshed = require_thread(store, thread.id)
    detail_type: ImDetailType = "group" if refreshed.chat_type == "group" else "private"
    return ImRecordCallResultDto(
        thread=ImThreadSummaryDto.from_thread(refreshed),
        message=ImMessageDto.from_message(stored, detail_type=detail_type),
    ).to_wire()


__all__ = [
    "clear_im_messages",
    "create_im_thread",
    "delete_im_thread",
    "get_im_thread",
    "list_im_threads",
    "mark_im_voice_read",
    "record_im_call",
    "update_im_thread",
]
