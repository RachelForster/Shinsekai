"""Automatic shared memory extraction for IM threads via ``MemoryExtractor``."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from datetime import datetime
import logging
import threading
import time
from typing import Any

from ai.memory.extraction import MemoryExtractor, configured_memory_chunk_tokens
from application.ai_gateway.run_llm import complete_gateway_llm
from application.chat.runtime.feature_llm_adapters import create_feature_llm_adapter
from application.im.history.compact_im_history import GatewayLlmAdapter
from application.im.history.memory_bridge import is_shared_memory_available
from application.im.protocol.xml_protocol import unpack_im_assistant_history_to_lines
from config.models import is_self_persona
from config.providers.llm_features import feature_uses_dedicated_llm
from core.chat_history.models import is_compact_summary_message
from core.storage.stores.im_models import ImMessage, ImThread
from core.storage.stores.im_segments import (
    derive_alt_message,
    is_call_record_segments,
    normalize_onebot_segments,
)
from core.storage.stores.im_store import SqliteImStore
from sdk.adapters.memory import ExtractionWindow, MemoryDraft
from sdk.adapters.session import MEMORY_MODE_SHARED
from sdk.hooks import BeforeCompactContext
from sdk.lang import normalize_lang

logger = logging.getLogger(__name__)
_CALL_MARKER_PREFIX = "[Shinsekai:call|"
DEFAULT_IM_MEMORY_INTERVAL_TURNS = 5
DEFAULT_IM_MEMORY_BUFFER_MESSAGES = 16

_THREAD_LOCKS_GUARD = threading.Lock()
_THREAD_LOCKS: dict[str, threading.Lock] = {}


def _lock_for_thread(thread_id: str) -> threading.Lock:
    key = str(thread_id or "").strip()
    with _THREAD_LOCKS_GUARD:
        lock = _THREAD_LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _THREAD_LOCKS[key] = lock
        return lock


def _resolve_memory_extraction_settings(
    state: Any,
) -> tuple[bool, int, int, int, str, str]:
    cfg_mgr = getattr(state, "config_manager", None)
    cfg = getattr(cfg_mgr, "config", None)
    api_cfg = getattr(cfg, "api_config", None)
    sys_cfg = getattr(cfg, "system_config", None)

    auto_enabled = bool(getattr(api_cfg, "memory_auto_enabled", False))
    raw_interval = getattr(api_cfg, "memory_extract_interval_turns", None)
    raw_buffer = getattr(api_cfg, "memory_recent_buffer_messages", None)

    interval_turns = (
        max(1, int(raw_interval))
        if isinstance(raw_interval, (int, float)) and int(raw_interval) >= 1
        else DEFAULT_IM_MEMORY_INTERVAL_TURNS
    )
    recent_buffer = (
        max(2, int(raw_buffer))
        if isinstance(raw_buffer, (int, float)) and int(raw_buffer) >= 2
        else DEFAULT_IM_MEMORY_BUFFER_MESSAGES
    )
    chunk_tokens = configured_memory_chunk_tokens(cfg_mgr)
    locale = normalize_lang(getattr(sys_cfg, "ui_language", "zh_CN"))

    self_persona_name = ""
    for char in list(getattr(cfg, "characters", None) or ()):
        if is_self_persona(char):
            self_persona_name = str(getattr(char, "name", "") or "").strip()
            break

    return auto_enabled, interval_turns, recent_buffer, chunk_tokens, locale, self_persona_name


def _resolve_memory_adapter(config_manager: Any, complete_fn: Callable[..., Any]) -> Any:
    if (
        complete_fn is complete_gateway_llm
        and callable(getattr(config_manager, "merged_llm_factory_kwargs", None))
        and feature_uses_dedicated_llm(config_manager, "memory")
    ):
        dedicated = create_feature_llm_adapter(config_manager, "memory")
        if dedicated is not None:
            return dedicated
    return GatewayLlmAdapter(config_manager, complete_fn)


def _persist_extracted_drafts(
    drafts: Sequence[MemoryDraft],
    *,
    thread: ImThread,
    max_seq: int,
) -> int:
    if not drafts:
        return 0
    from ai.memory.operations import memory_remember

    persisted = 0
    player = str(thread.player_character or "").strip()
    for draft in drafts:
        char_target = "user" if draft.owner_id in {"__self__", "user", ""} else draft.owner_id
        tags = tuple(dict.fromkeys([*draft.topic_tags, "instant_message"]))
        memory_remember(
            draft.detail_text,
            char_target,
            gist_text=draft.gist_text,
            slot_key=draft.slot_key,
            kind=draft.kind,
            topic_tags=tags,
            entities=draft.entities,
            importance=float(draft.importance),
            event_at=draft.event_at,
            memory_mode=MEMORY_MODE_SHARED,
            player_character=player,
            source_session_id="",
            source_turn_seq=max_seq,
        )
        persisted += 1
    return persisted


def _run_window_extraction(
    state: Any,
    *,
    store: SqliteImStore,
    thread: ImThread,
    window_messages: Sequence[Mapping[str, Any]],
    max_seq: int,
    llm_complete: Callable[..., Any],
) -> int:
    if not window_messages or max_seq <= 0:
        return 0
    available, _status = is_shared_memory_available(start_loading=False)
    if not available:
        return 0

    _, _, _, chunk_tokens, locale, self_persona_name = _resolve_memory_extraction_settings(state)
    config_manager = getattr(state, "config_manager", None)
    adapter = _resolve_memory_adapter(config_manager, llm_complete)
    extractor = MemoryExtractor(
        adapter,
        locale=locale,
        self_persona_name=self_persona_name,
    )
    now_iso = datetime.fromtimestamp(time.time()).astimezone().isoformat(timespec="seconds")
    window = ExtractionWindow(
        messages=tuple(window_messages),
        character_names=tuple(thread.characters) or ("Assistant",),
        now_iso=now_iso,
        session_id="",
        turn_seq=max_seq,
    )
    try:
        drafts = extractor.extract(window, max_chunk_tokens=chunk_tokens)
        persisted = _persist_extracted_drafts(drafts, thread=thread, max_seq=max_seq)
        store.advance_memory_extracted_seq(thread.id, max_seq)
        return persisted
    except Exception as exc:
        logger.debug("IM automatic memory extraction skipped: %s", exc)
        return 0


def _filter_unextracted_messages(
    messages: Sequence[ImMessage],
) -> list[ImMessage]:
    out: list[ImMessage] = []
    for item in messages:
        if item.role not in {"user", "assistant"}:
            continue
        segs = normalize_onebot_segments(item.segments)
        if is_call_record_segments(segs) or item.message_type == "call_record":
            continue
        text = (derive_alt_message(segs) or str(item.content or "")).strip()
        if not text or text.startswith(_CALL_MARKER_PREFIX):
            continue
        out.append(item)
    return out


def _format_im_message_for_extraction(
    item: ImMessage,
    *,
    thread: ImThread,
    self_persona_name: str,
) -> dict[str, Any]:
    segs = normalize_onebot_segments(item.segments)
    text = (derive_alt_message(segs) or str(item.content or "")).strip()
    if item.role == "user":
        speaker = str(item.speaker or thread.player_character or self_persona_name or "user").strip()
    else:
        speaker = str(
            item.speaker or (thread.characters[0] if thread.characters else "Assistant")
        ).strip()
    return {
        "role": item.role,
        "content": f"{speaker}: {text}",
        "turn_seq": int(item.seq),
    }


def extract_im_memories_for_thread(
    state: Any,
    *,
    store: SqliteImStore,
    thread_id: str,
    llm_complete: Callable[..., Any] | None = None,
    force: bool = False,
) -> int:
    """Run ``MemoryExtractor`` over unextracted IM turns and persist shared memories."""
    _, interval_turns, recent_buffer, _, _, self_persona_name = (
        _resolve_memory_extraction_settings(state)
    )

    complete_fn = llm_complete or complete_gateway_llm
    with _lock_for_thread(thread_id):
        thread = store.get_thread(thread_id)
        if thread is None or not thread.characters or (not thread.memory_enabled and not force):
            return 0
        raw_unextracted = store.list_messages(
            thread.id,
            after_seq=thread.last_memory_extracted_seq,
        )
        filtered = _filter_unextracted_messages(raw_unextracted)
        user_turns = sum(1 for item in filtered if item.role == "user")
        if not filtered or (not force and user_turns < interval_turns):
            return 0
        slice_msgs = filtered[-recent_buffer:]
        window_messages = [
            _format_im_message_for_extraction(
                item,
                thread=thread,
                self_persona_name=self_persona_name,
            )
            for item in slice_msgs
        ]
        max_seq = max(int(item.seq) for item in slice_msgs)
        return _run_window_extraction(
            state,
            store=store,
            thread=thread,
            window_messages=window_messages,
            max_seq=max_seq,
            llm_complete=complete_fn,
        )


def schedule_im_memory_extraction(
    state: Any,
    *,
    store: SqliteImStore,
    thread_id: str,
    llm_complete: Callable[..., Any] | None = None,
    sync: bool = False,
) -> threading.Thread | int | None:
    """Trigger periodic ``MemoryExtractor`` run in a daemon thread when due."""
    _, interval_turns, _, _, _, _ = _resolve_memory_extraction_settings(state)
    thread = store.get_thread(thread_id)
    if thread is None or not thread.characters or not thread.memory_enabled:
        return None
    unextracted = _filter_unextracted_messages(
        store.list_messages(thread.id, after_seq=thread.last_memory_extracted_seq)
    )
    user_turns = sum(1 for item in unextracted if item.role == "user")
    if user_turns < interval_turns:
        return None

    complete_fn = llm_complete or complete_gateway_llm
    if sync:
        return extract_im_memories_for_thread(
            state,
            store=store,
            thread_id=thread_id,
            llm_complete=complete_fn,
        )

    available, _ = is_shared_memory_available(start_loading=False)
    if not available:
        return None

    worker = threading.Thread(
        target=extract_im_memories_for_thread,
        kwargs={
            "state": state,
            "store": store,
            "thread_id": thread_id,
            "llm_complete": complete_fn,
        },
        name="shinsekai-im-memory-extract",
        daemon=True,
    )
    worker.start()
    return worker


def _format_assistant_compact_content(text: str, fallback_speaker: str) -> str:
    return unpack_im_assistant_history_to_lines(text, fallback_speaker)


def extract_im_memories_before_compact(
    state: Any,
    *,
    store: SqliteImStore,
    thread_id: str,
    context: BeforeCompactContext,
    llm_complete: Callable[..., Any] | None = None,
) -> int:
    """Extract unpersisted IM memories from ``older_messages`` before compaction."""
    _, _, _, _, _, self_persona_name = _resolve_memory_extraction_settings(state)

    complete_fn = llm_complete or complete_gateway_llm
    with _lock_for_thread(thread_id):
        thread = store.get_thread(thread_id)
        if thread is None or not thread.characters or not thread.memory_enabled:
            return 0
        fallback_speaker = thread.characters[0] if thread.characters else "Assistant"
        user_label = str(thread.player_character or self_persona_name or "user").strip() or "user"

        window_messages: list[dict[str, Any]] = []
        seqs: list[int] = []
        for raw in context.older_messages or ():
            if not isinstance(raw, Mapping):
                continue
            role = str(raw.get("role") or "").strip()
            if role not in {"user", "assistant"} or is_compact_summary_message(raw):
                continue
            raw_seq = raw.get("_turn_seq")
            try:
                msg_seq = int(raw_seq) if raw_seq is not None else 0
            except (TypeError, ValueError):
                msg_seq = 0
            if msg_seq <= 0 or msg_seq <= int(thread.last_memory_extracted_seq):
                continue
            text = str(raw.get("content") or "").strip()
            if not text or text.startswith(_CALL_MARKER_PREFIX):
                continue
            if role == "user":
                formatted_content = f"{user_label}: {text}"
            else:
                formatted_content = _format_assistant_compact_content(text, fallback_speaker)
            window_messages.append({"role": role, "content": formatted_content, "turn_seq": msg_seq})
            seqs.append(msg_seq)

        if not window_messages or not seqs:
            return 0
        return _run_window_extraction(
            state,
            store=store,
            thread=thread,
            window_messages=window_messages,
            max_seq=max(seqs),
            llm_complete=complete_fn,
        )


__all__ = [
    "extract_im_memories_before_compact",
    "extract_im_memories_for_thread",
    "schedule_im_memory_extraction",
]
