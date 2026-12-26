"""User-facing memory operations backed by SOLID narrow ports."""

from __future__ import annotations

from collections.abc import Sequence
from contextvars import ContextVar, Token
from dataclasses import dataclass, replace
import inspect
import json
import logging
import os
from pathlib import Path
import threading
import time
from typing import Any
import urllib.error
import urllib.request

from ai.llm.template.integrations.localization import LocaleInput, resolve_dynamic_locale
from ai.llm.template.session import (
    MEMORY_CONTEXT_SPEC,
    MemoryContextPromptContext,
)
from ai.memory.constants import MEMORY_STORE_FILENAME
from ai.memory.deduplication import find_duplicate_memory, semantic_deduplication_threshold
from ai.memory.ebbinghaus import EbbinghausRetentionPolicy
from ai.memory.engine import (
    HybridMemoryEngine,
    resolve_memory_read_filter,
)
from ai.memory.orchestrator import is_roleplay_player_persona
from ai.memory.ports import (
    resolve_registered_memory_repository,
    resolve_registered_retention_policy,
)
from ai.memory.rule_recall_planner import RuleRecallPlanner
from ai.memory.runtime import ensure_mem0, peek_mem0
from core.chat_history.models import rollback_memory_for_timeline
from core.chat_history.sqlite_session_store import borrow_session_store_by_id
from core.vector_store.sqlite_hybrid_store import SqliteHybridStore
from sdk.adapters.memory import (
    SCOPE_CHAR_CANON,
    SCOPE_CHAR_CROSS_SAVE,
    SCOPE_SAVE_ISOLATED,
    SCOPE_SELF_PUBLIC,
    MemoryDraft,
    MemoryRecord,
    MemoryScopeFilter,
    RetentionPolicy,
    TurnRecallInput,
)
from sdk.adapters.session import (
    MEMORY_MODE_INHERIT_READONLY,
    MEMORY_MODE_SHARED,
    normalize_memory_mode,
)

logger = logging.getLogger(__name__)
_MEMORY_SERVICE_URL_ENV = "SHINSEKAI_MEMORY_SERVICE_URL"
_MEMORY_SERVICE_TOKEN_ENV = "SHINSEKAI_MEMORY_SERVICE_TOKEN"
_MEMORY_SERVICE_OWNER_ENV = "SHINSEKAI_MEMORY_SERVICE_OWNER"
_MEMORY_SERVICE_TIMEOUT_ENV = "SHINSEKAI_MEMORY_SERVICE_TIMEOUT_SEC"
_MEMORY_SERVICE_TOKEN_HEADER = "X-Shinsekai-Bridge-Token"
_MEMORY_SERVICE_READY_MESSAGE = "记忆系统已就绪，可以继续使用。"
_MEMORY_SERVICE_DEFAULT_TIMEOUT_SEC = 60.0
_MEMORY_SERVICE_READY_POLL_INTERVAL_SEC = 2.0
_MEMORY_SERVICE_READY_POLL_TIMEOUT_SEC = 300.0
_service_monitor_lock = threading.Lock()
_service_monitor_active = False
_mem0_operation_lock = threading.RLock()
_SEMANTIC_DEDUPLICATION_SEARCH_LIMIT = 5


@dataclass(frozen=True, slots=True)
class MemoryToolSessionContext:
    """Implicit session routing context bound during LLM tool execution."""

    session_id: str = ""
    memory_mode: str = ""
    player_character: str = ""
    self_persona_name: str = ""


_active_tool_context: ContextVar[MemoryToolSessionContext] = ContextVar(
    "shinsekai_memory_tool_context",
    default=MemoryToolSessionContext(),
)
_default_tool_context_lock = threading.RLock()
_default_tool_context = MemoryToolSessionContext()


def bind_memory_tool_context(
    *,
    session_id: str = "",
    memory_mode: str = "",
    player_character: str = "",
    self_persona_name: str = "",
) -> Token[MemoryToolSessionContext]:
    """Bind per-contextvar and process-default session metadata for LLM memory tools."""
    global _default_tool_context
    ctx = MemoryToolSessionContext(
        session_id=str(session_id or "").strip(),
        memory_mode=str(memory_mode or "").strip(),
        player_character=str(player_character or "").strip(),
        self_persona_name=str(self_persona_name or "").strip(),
    )
    with _default_tool_context_lock:
        _default_tool_context = ctx
    return _active_tool_context.set(ctx)


def reset_memory_tool_context(token: Token[MemoryToolSessionContext] | None = None) -> None:
    """Clear bound memory tool context."""
    global _default_tool_context
    with _default_tool_context_lock:
        _default_tool_context = MemoryToolSessionContext()
    if token is not None:
        try:
            _active_tool_context.reset(token)
            return
        except ValueError:
            pass
    _active_tool_context.set(MemoryToolSessionContext())


def update_memory_tool_context_mode(session_id: str, mode: str) -> None:
    """Update the mode shared by the chat runtime's command and model threads."""
    global _default_tool_context
    with _default_tool_context_lock:
        if _default_tool_context.session_id == session_id:
            _default_tool_context = replace(_default_tool_context, memory_mode=mode)


def current_memory_tool_context() -> MemoryToolSessionContext:
    ctx = _active_tool_context.get()
    with _default_tool_context_lock:
        default = _default_tool_context
    if (
        ctx.session_id == default.session_id
        and ctx.player_character == default.player_character
        and ctx.self_persona_name == default.self_persona_name
    ):
        return default
    return (
        ctx
        if ctx.session_id or ctx.memory_mode or ctx.player_character or ctx.self_persona_name
        else default
    )


def _memory_request_context(session_id: str | None) -> MemoryToolSessionContext:
    # Chat tools inherit the bound session. HTTP always supplies its own scope,
    # including an empty session ID for global memory.
    if session_id is None:
        return current_memory_tool_context()
    return MemoryToolSessionContext(session_id=str(session_id).strip())


def _is_self_agent_name(name: str, *, self_persona_name: str = "") -> bool:
    low = name.strip().casefold()
    if low in {"", "user", "__self__", "自设"}:
        return True
    clean_self = str(self_persona_name or "").strip()
    return bool(clean_self and low == clean_self.casefold())


def _resolve_agent_id(character_name: str | None, *, self_persona_name: str = "") -> str:
    name = (character_name or "").strip()
    if not name:
        return "user"
    clean_self = str(self_persona_name or "").strip()
    if clean_self and name.casefold() == clean_self.casefold():
        return "__self__"
    return name


def _memory_row(row: Any) -> dict[str, str]:
    if isinstance(row, dict):
        return {
            "id": str(row.get("id") or ""),
            "memory": str(row.get("memory") or row.get("content") or ""),
        }
    return {"id": "", "memory": str(row)}


def _search_mem0(mem: Any, query: str, *, filters: dict[str, str], limit: int) -> Any:
    """Search across duck-typed memory stores supporting either limit or top_k."""
    parameters = inspect.signature(mem.search).parameters
    pagination = {"top_k": limit} if "top_k" in parameters else {"limit": limit}
    return mem.search(query, filters=filters, **pagination)


def _memory_service_url() -> str:
    if str(os.environ.get(_MEMORY_SERVICE_OWNER_ENV) or "").strip() == "1":
        return ""
    return str(os.environ.get(_MEMORY_SERVICE_URL_ENV) or "").strip().rstrip("/")


def _memory_service_timeout_sec() -> float:
    raw = str(os.environ.get(_MEMORY_SERVICE_TIMEOUT_ENV) or "").strip()
    if not raw:
        return _MEMORY_SERVICE_DEFAULT_TIMEOUT_SEC
    try:
        timeout = float(raw)
    except ValueError:
        logger.warning("invalid %s=%r; using default timeout", _MEMORY_SERVICE_TIMEOUT_ENV, raw)
        return _MEMORY_SERVICE_DEFAULT_TIMEOUT_SEC
    if timeout <= 0:
        logger.warning("non-positive %s=%r; using default timeout", _MEMORY_SERVICE_TIMEOUT_ENV, raw)
        return _MEMORY_SERVICE_DEFAULT_TIMEOUT_SEC
    return timeout


def _memory_service_request(
    endpoint: str,
    payload: dict[str, Any],
    *,
    monitor_ready: bool = True,
) -> dict[str, Any] | None:
    base_url = _memory_service_url()
    if not base_url:
        return None

    headers = {
        "Accept": "application/json",
        "Content-Type": "application/json",
    }
    token = str(os.environ.get(_MEMORY_SERVICE_TOKEN_ENV) or "").strip()
    if token:
        headers[_MEMORY_SERVICE_TOKEN_HEADER] = token

    request = urllib.request.Request(
        f"{base_url}/{endpoint.strip('/')}",
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=_memory_service_timeout_sec()) as response:
            raw = response.read(1024 * 1024)
    except urllib.error.HTTPError as exc:
        try:
            detail = exc.read(4096).decode("utf-8", errors="replace")
        except Exception:
            detail = str(exc)
        return {"error": f"memory service HTTP {exc.code}: {detail}"}
    except Exception as exc:
        return {"error": f"memory service unavailable: {exc}"}

    try:
        data = json.loads(raw.decode("utf-8"))
    except Exception as exc:
        preview = raw[:200].decode("utf-8", errors="replace")
        return {"error": f"memory service returned invalid JSON: {exc}; body={preview!r}"}
    result = data if isinstance(data, dict) else {"result": data}
    if monitor_ready and result.get("status") == "loading":
        _start_memory_service_ready_monitor()
    return result


def memory_service_status(
    *,
    start_loading: bool,
    monitor_ready: bool = True,
) -> dict[str, Any] | None:
    """Return bridge-owned memory status without loading engine in this process."""
    return _memory_service_request(
        "status",
        {"startLoading": bool(start_loading)},
        monitor_ready=monitor_ready,
    )


def _start_memory_service_ready_monitor() -> None:
    global _service_monitor_active
    if not _memory_service_url():
        return
    with _service_monitor_lock:
        if _service_monitor_active:
            return
        _service_monitor_active = True

    def _monitor() -> None:
        global _service_monitor_active
        deadline = time.monotonic() + _MEMORY_SERVICE_READY_POLL_TIMEOUT_SEC
        try:
            while time.monotonic() < deadline:
                time.sleep(_MEMORY_SERVICE_READY_POLL_INTERVAL_SEC)
                status = _memory_service_request("status", {})
                if not isinstance(status, dict):
                    continue
                if status.get("status") == "ready":
                    try:
                        from sdk.tool_registry import notify_tool_ready

                        notify_tool_ready("memory", _MEMORY_SERVICE_READY_MESSAGE)
                    except Exception:
                        logger.exception("memory service ready notification failed")
                    return
                if status.get("status") in {"error", "missing_dependency"}:
                    return
        finally:
            with _service_monitor_lock:
                _service_monitor_active = False

    threading.Thread(target=_monitor, name="memory-service-ready-monitor", daemon=True).start()


def _serialize_memory_record(
    record: MemoryRecord,
    *,
    policy: RetentionPolicy,
    now_ts: float,
) -> dict[str, Any]:
    state = policy.evaluate(record, now_ts=now_ts)
    is_pinned = bool(
        record.pinned or record.scope == SCOPE_CHAR_CANON or record.kind == "canon"
    )
    return {
        "id": record.id,
        "memory": record.detail_text,
        "detail": record.detail_text,
        "gist": record.gist_text or record.detail_text,
        "clarity": state.tier,
        "retention": round(float(state.retention), 4),
        "kind": record.kind,
        "pinned": is_pinned,
        "scope": record.scope,
        "slotKey": record.slot_key,
        "topicTags": list(record.topic_tags),
        "entities": list(record.entities),
        "importance": round(float(record.importance), 3),
        "createdAt": float(record.created_at),
        "eventAt": float(record.event_at) if record.event_at is not None else None,
        "lastRecalledAt": (
            float(record.last_recalled_at)
            if record.last_recalled_at is not None
            else None
        ),
        "recallCount": int(record.recall_count),
        "sourceSessionId": record.source_session_id,
    }


def _count_repo_memories(repo: Any, scope_filter: MemoryScopeFilter) -> int | None:
    counter = getattr(repo, "count_memories", None)
    if not callable(counter):
        return None
    try:
        return int(counter(scope_filter))
    except Exception:
        logger.debug("count_memories failed", exc_info=True)
        return None


def memory_list(
    character_name: str | None = None,
    *,
    limit: int = 200,
    offset: int = 0,
    session_id: str = "",
) -> dict[str, Any]:
    """List one window of memories ordered pinned-first, newest-first.

    The result carries ``total`` (all matching memories, when the backend can count
    them) plus ``offset``/``limit`` so callers can page through large stores.
    """
    bound_ctx = current_memory_tool_context()
    agent_id = _resolve_agent_id(
        character_name, self_persona_name=bound_ctx.self_persona_name
    )
    sid = str(session_id or "").strip()
    max_items = max(1, int(limit))
    start = max(0, int(offset or 0))
    req_payload: dict[str, Any] = {"name": agent_id, "limit": max_items}
    if start:
        req_payload["offset"] = start
    if sid:
        req_payload["sessionId"] = sid
    service_result = _memory_service_request("list", req_payload)
    if service_result is not None:
        return service_result
    mem = ensure_mem0()
    fetch_limit = start + max_items
    if isinstance(mem, HybridMemoryEngine):
        read_filter = resolve_memory_read_filter(agent_id)
        policy = (
            getattr(mem.orchestrator, "retention_policy", None)
            or resolve_registered_retention_policy()
            or EbbinghausRetentionPolicy()
        )
        now_ts = time.time()
        with _mem0_operation_lock, borrow_session_store_by_id(sid) as sess_store:
            records_by_id: dict[str, MemoryRecord] = {}
            save_repo = (
                getattr(sess_store, "save_memory_repo", None)
                if sess_store is not None
                else None
            )
            save_filter = (
                MemoryScopeFilter(
                    scopes=(SCOPE_SAVE_ISOLATED,),
                    owner_ids=read_filter.owner_ids,
                    session_id=sid or None,
                )
                if save_repo is not None
                else None
            )
            repo_total = _count_repo_memories(mem.repo, read_filter)
            save_total = (
                _count_repo_memories(save_repo, save_filter)
                if save_repo is not None and save_filter is not None
                else 0
            )
            total: int | None = (
                None
                if repo_total is None or save_total is None
                else repo_total + save_total
            )
            repo_fetch_limit = fetch_limit if total is not None else fetch_limit + 1
            # Each repo returns its own top ``offset + limit`` rows (plus one lookahead
            # row when counting is unsupported); merging and slicing yields the window.
            for rec in mem.repo.list_by_scope(read_filter, limit=repo_fetch_limit):
                records_by_id[rec.id] = rec
            if save_repo is not None and save_filter is not None:
                for rec in save_repo.list_by_scope(save_filter, limit=repo_fetch_limit):
                    records_by_id[rec.id] = rec

        # Mirror the repository ORDER BY (pinned first, newest first) so windows stay
        # consistent across offsets.
        sorted_records = sorted(
            records_by_id.values(),
            key=lambda r: (0 if r.pinned else 1, -float(r.created_at)),
        )
        window = sorted_records[start:start + max_items]
        memories = [
            _serialize_memory_record(rec, policy=policy, now_ts=now_ts)
            for rec in window
        ]
        if total is None:
            # Backend cannot count: report what we know (a lower bound when the window is full).
            total = start + len(memories) + (1 if len(sorted_records) > start + max_items else 0)
        return {
            "agentId": agent_id,
            "count": len(memories),
            "memories": memories,
            "total": int(total),
            "offset": start,
            "limit": max_items,
        }

    with _mem0_operation_lock:
        parameters = inspect.signature(mem.get_all).parameters
        pagination = {"top_k": fetch_limit} if "top_k" in parameters else {"limit": fetch_limit}
        raw = mem.get_all(filters={"user_id": agent_id}, **pagination)
    rows = raw.get("results", []) if isinstance(raw, dict) else (raw if isinstance(raw, list) else [])
    memories = [_memory_row(row) for row in rows][start:start + max_items]
    result: dict[str, Any] = {"agentId": agent_id, "count": len(memories), "memories": memories}
    if start:
        result["offset"] = start
    if len(rows) < fetch_limit:
        # Fewer rows than requested means we saw everything.
        result["total"] = len(rows)
    return result


_DEFAULT_MEMORY_LIST = memory_list


def _list_all_repo_memories(
    repo: Any,
    scope_filter: MemoryScopeFilter,
    *,
    batch_size: int,
    bound: int | None,
) -> tuple[Sequence[MemoryRecord], int | None]:
    counted = _count_repo_memories(repo, scope_filter)
    if counted is not None:
        if counted <= 0:
            return (), 0
        target = counted if bound is None else min(counted, bound)
        return repo.list_by_scope(scope_filter, limit=target), counted
    if bound is not None:
        rows = repo.list_by_scope(scope_filter, limit=bound + 1)
        return rows, (len(rows) if len(rows) <= bound else None)
    probe = max(1, batch_size)
    while True:
        rows = repo.list_by_scope(scope_filter, limit=probe)
        if len(rows) < probe:
            return rows, len(rows)
        probe *= 2


def memory_list_all(
    character_name: str | None = None,
    *,
    session_id: str = "",
    batch_size: int = 500,
    max_items: int | None = None,
) -> dict[str, Any]:
    """Collect every memory for a character consistently, paging if needed."""
    size = max(1, int(batch_size))
    bound = None if max_items is None else max(1, int(max_items))
    bound_ctx = current_memory_tool_context()
    agent_id = _resolve_agent_id(
        character_name, self_persona_name=bound_ctx.self_persona_name
    )
    sid = str(session_id or "").strip()

    if memory_list is _DEFAULT_MEMORY_LIST and not _memory_service_url():
        mem = ensure_mem0()
        if isinstance(mem, HybridMemoryEngine):
            read_filter = resolve_memory_read_filter(agent_id)
            policy = (
                getattr(mem.orchestrator, "retention_policy", None)
                or resolve_registered_retention_policy()
                or EbbinghausRetentionPolicy()
            )
            now_ts = time.time()
            with _mem0_operation_lock, borrow_session_store_by_id(sid) as sess_store:
                records_by_id: dict[str, MemoryRecord] = {}
                repo_rows, repo_total = _list_all_repo_memories(
                    mem.repo,
                    read_filter,
                    batch_size=size,
                    bound=bound,
                )
                for rec in repo_rows:
                    records_by_id[rec.id] = rec
                total: int | None = repo_total
                save_repo = (
                    getattr(sess_store, "save_memory_repo", None)
                    if sess_store is not None
                    else None
                )
                if save_repo is not None:
                    save_filter = MemoryScopeFilter(
                        scopes=(SCOPE_SAVE_ISOLATED,),
                        owner_ids=read_filter.owner_ids,
                        session_id=sid or None,
                    )
                    save_rows, save_total = _list_all_repo_memories(
                        save_repo,
                        save_filter,
                        batch_size=size,
                        bound=bound,
                    )
                    for rec in save_rows:
                        records_by_id[rec.id] = rec
                    total = (
                        None
                        if total is None or save_total is None
                        else total + save_total
                    )

            sorted_records = sorted(
                records_by_id.values(),
                key=lambda r: (0 if r.pinned else 1, -float(r.created_at)),
            )
            selected_records = (
                sorted_records if bound is None else sorted_records[:bound]
            )
            memories = [
                _serialize_memory_record(rec, policy=policy, now_ts=now_ts)
                for rec in selected_records
            ]
            if bound is None:
                result_total = len(memories)
            elif total is not None:
                result_total = max(len(memories), int(total))
            else:
                result_total = len(memories) + (
                    1 if len(sorted_records) > bound else 0
                )
            return {
                "agentId": agent_id,
                "count": len(memories),
                "total": int(result_total),
                "memories": memories,
            }

    collected: list[dict[str, Any]] = []
    seen: set[str] = set()
    offset = 0
    known_total: int | None = None
    extra = {"session_id": session_id} if session_id else {}
    with _mem0_operation_lock:
        while bound is None or len(collected) < bound:
            req_size = size if bound is None else min(size, bound - len(collected))
            page = memory_list(character_name, limit=req_size, offset=offset, **extra)
            if not isinstance(page, dict) or page.get("error") or page.get("status") == "loading":
                return page
            if offset > 0 and page.get("offset") != offset:
                # Legacy backends ignore offset; stop instead of re-reading the first window.
                break
            agent_id = str(page.get("agentId") or agent_id)
            rows = page.get("memories") or []
            if isinstance(page.get("total"), int):
                known_total = page["total"]
            added_in_page = 0
            all_rows_had_ids = bool(rows)
            for row in rows:
                key = str(row.get("id") or "") if isinstance(row, dict) else ""
                if not key:
                    all_rows_had_ids = False
                if key and key in seen:
                    continue
                if key:
                    seen.add(key)
                collected.append(row)
                added_in_page += 1
                if bound is not None and len(collected) >= bound:
                    break
            offset += len(rows)
            if (
                len(rows) < req_size
                or (isinstance(known_total, int) and offset >= known_total)
                or (added_in_page == 0 and all_rows_had_ids)
            ):
                break
    result_total = (
        max(len(collected), known_total)
        if bound is not None and isinstance(known_total, int)
        else len(collected)
    )
    return {
        "agentId": agent_id,
        "count": len(collected),
        "total": int(result_total),
        "memories": collected,
    }


def memory_search(
    query: str,
    character_name: str | None = None,
    *,
    limit: int = 10,
    session_id: str | None = None,
    memory_mode: str = "",
) -> dict[str, Any]:
    q = (query or "").strip()
    if not q:
        return {"error": "query 不能为空"}

    ctx = _memory_request_context(session_id)
    eff_session_id = ctx.session_id
    eff_mode = str(memory_mode or ctx.memory_mode).strip()
    agent_id = _resolve_agent_id(character_name, self_persona_name=ctx.self_persona_name)

    payload: dict[str, Any] = {
        "query": q,
        "characterName": agent_id,
        "limit": limit,
    }
    if eff_session_id:
        payload["sessionId"] = eff_session_id
    if eff_mode:
        payload["memoryMode"] = eff_mode

    service_result = _memory_service_request("search", payload)
    if service_result is not None:
        return service_result
    mem = ensure_mem0()
    try:
        if isinstance(mem, HybridMemoryEngine):
            with _mem0_operation_lock, borrow_session_store_by_id(eff_session_id) as sess_store:
                save_repo = getattr(sess_store, "save_memory_repo", None) if sess_store is not None else None
                resolved_mode = (
                    normalize_memory_mode(eff_mode)
                    if eff_mode
                    else (
                        sess_store.get_memory_mode()
                        if sess_store is not None
                        else MEMORY_MODE_SHARED
                    )
                )
                if save_repo is None and (resolved_mode != MEMORY_MODE_SHARED or (eff_session_id and not eff_mode)):
                    return {"error": "save-scoped memory store unavailable"}
                mems = mem.orchestrator.search_for_tool(
                    q,
                    character_name=agent_id,
                    session_id=eff_session_id,
                    memory_mode=resolved_mode,
                    save_repo=save_repo,
                    limit=max(1, int(limit)),
                )
            return {
                "agent_id": agent_id,
                "query": q,
                "count": len(mems),
                "memories": mems,
            }

        with _mem0_operation_lock:
            results = _search_mem0(mem, q, filters={"user_id": agent_id}, limit=limit)
        if isinstance(results, dict) and "results" in results:
            mems = results["results"]
        elif isinstance(results, list):
            mems = results
        else:
            mems = []
        return {
            "agent_id": agent_id,
            "query": q,
            "count": len(mems),
            "memories": mems,
        }
    except Exception as e:
        logger.exception("memory_search 失败")
        return {"error": str(e)}


def memory_recall_turn(
    turn_input: TurnRecallInput,
    *,
    locale: LocaleInput = None,
) -> dict[str, Any]:
    """Execute Phase 3 hybrid turn recall (planner + Ebbinghaus + save-mode isolation)."""
    active_locale = resolve_dynamic_locale(locale) if locale is not None else None
    payload: dict[str, Any] = {
        "userText": turn_input.user_text,
        "previousAssistantText": turn_input.previous_assistant_text,
        "activeCharacterNames": list(turn_input.active_character_names),
        "sessionId": turn_input.session_id,
        "memoryMode": turn_input.memory_mode,
        "source": turn_input.source,
        "nowTs": turn_input.now_ts,
        "secondsSinceLastTurn": turn_input.seconds_since_last_turn,
        "inWindowTurnSeqs": sorted(int(x) for x in turn_input.in_window_turn_seqs),
        "recentlyInjectedIds": sorted(str(x) for x in turn_input.recently_injected_ids),
    }
    if active_locale is not None:
        payload["locale"] = active_locale
    service_result = _memory_service_request("recall", payload)
    if service_result is not None:
        return service_result

    mem = ensure_mem0()
    try:
        if isinstance(mem, HybridMemoryEngine):
            sid = str(turn_input.session_id or "").strip()
            with _mem0_operation_lock, borrow_session_store_by_id(sid) as sess_store:
                save_repo = getattr(sess_store, "save_memory_repo", None) if sess_store is not None else None
                explicit_mode = str(turn_input.memory_mode or "").strip()
                resolved_mode = (
                    sess_store.get_memory_mode()
                    if sess_store is not None and not explicit_mode
                    else normalize_memory_mode(explicit_mode or MEMORY_MODE_SHARED)
                )
                # Without a save there is still something to read: ``inherit_readonly`` then means the
                # shared memories alone, unchanged. A save that was named but is not there stays an error.
                reads_without_save = resolved_mode == MEMORY_MODE_INHERIT_READONLY and not sid
                if save_repo is None and not reads_without_save and (
                    resolved_mode != MEMORY_MODE_SHARED or (sid and not explicit_mode)
                ):
                    return {"error": "save-scoped memory store unavailable"}
                effective_input = replace(turn_input, memory_mode=resolved_mode)
                block = mem.orchestrator.recall_for_turn(
                    effective_input,
                    save_repo=save_repo,
                    locale=active_locale,
                )
            return {
                "ok": True,
                "rendered": block.rendered,
                "recalled_ids": list(block.recalled_ids),
            }

        planner = RuleRecallPlanner()
        plan = planner.plan(turn_input)
        if not plan.should_recall:
            return {"ok": True, "rendered": "", "recalled_ids": []}
        agent_id = (
            turn_input.active_character_names[0]
            if turn_input.active_character_names
            else "user"
        )
        q_text = plan.query_clauses[0] if plan.query_clauses else turn_input.user_text
        with _mem0_operation_lock:
            results = _search_mem0(mem, q_text, filters={"user_id": agent_id}, limit=plan.limit)
        rows = (
            results.get("results", [])
            if isinstance(results, dict)
            else (results if isinstance(results, list) else [])
        )
        recalled_ids: list[str] = []
        lines: list[str] = []
        for row in rows:
            normalized = _memory_row(row)
            if normalized["id"] and normalized["id"] in turn_input.recently_injected_ids:
                continue
            if normalized["memory"]:
                if normalized["id"]:
                    recalled_ids.append(normalized["id"])
                lines.append(f"- {normalized['memory']}")
        if not lines:
            return {"ok": True, "rendered": "", "recalled_ids": []}
        rendered = MEMORY_CONTEXT_SPEC.render_system(
            MemoryContextPromptContext(
                items=tuple(lines),
                tiered=False,
                locale=active_locale or resolve_dynamic_locale(None),
            )
        )
        return {"ok": True, "rendered": rendered, "recalled_ids": recalled_ids}
    except Exception as exc:
        logger.exception("memory_recall_turn 失败")
        return {"error": str(exc)}


def memory_remember(
    content: str,
    character_name: str | None = None,
    *,
    gist_text: str = "",
    slot_key: str = "",
    kind: str = "episodic",
    topic_tags: Sequence[str] = (),
    entities: Sequence[str] = (),
    importance: float = 0.5,
    pinned: bool = False,
    event_at: float | None = None,
    memory_mode: str = "",
    player_character: str = "",
    source_session_id: str | None = None,
    source_turn_seq: int | None = None,
) -> dict[str, Any]:
    text = (content or "").strip()
    if not text:
        return {"error": "content 不能为空"}

    ctx = _memory_request_context(source_session_id)
    clean_gist = str(gist_text or "").strip()
    clean_slot = str(slot_key or "").strip()
    clean_kind = str(kind or "episodic").strip() or "episodic"
    clean_topics = [str(t).strip() for t in topic_tags if str(t).strip()]
    clean_entities = [str(e).strip() for e in entities if str(e).strip()]
    clean_imp = float(max(0.0, min(1.0, float(importance))))
    clean_event = None if event_at is None else float(event_at)
    clean_session = ctx.session_id
    clean_mode = str(memory_mode or ctx.memory_mode).strip()
    clean_persona = str(player_character or ctx.player_character).strip()
    if clean_persona and _is_self_agent_name(
        clean_persona, self_persona_name=ctx.self_persona_name
    ):
        clean_persona = "__self__"
    clean_seq = None if source_turn_seq is None else int(source_turn_seq)
    agent_id = _resolve_agent_id(character_name, self_persona_name=ctx.self_persona_name)

    payload: dict[str, Any] = {
        "content": text,
        "characterName": agent_id,
    }
    if clean_gist:
        payload["gistText"] = clean_gist
    if clean_slot:
        payload["slotKey"] = clean_slot
    if clean_kind != "episodic":
        payload["kind"] = clean_kind
    if clean_topics:
        payload["topicTags"] = clean_topics
    if clean_entities:
        payload["entities"] = clean_entities
    if clean_imp != 0.5:
        payload["importance"] = clean_imp
    if pinned:
        payload["pinned"] = True
    if clean_event is not None:
        payload["eventAt"] = clean_event
    if clean_mode:
        payload["memoryMode"] = clean_mode
    if clean_persona:
        payload["playerCharacter"] = clean_persona
    if clean_session:
        payload["sourceSessionId"] = clean_session
    if clean_seq is not None:
        payload["sourceTurnSeq"] = clean_seq

    service_result = _memory_service_request("remember", payload)
    if service_result is not None:
        return service_result
    mem = ensure_mem0()
    try:
        if isinstance(mem, HybridMemoryEngine):
            with _mem0_operation_lock, borrow_session_store_by_id(
                clean_session,
                create_if_dir_exists=True,
            ) as sess_store:
                save_repo = getattr(sess_store, "save_memory_repo", None) if sess_store is not None else None
                resolved_mode = (
                    normalize_memory_mode(clean_mode)
                    if clean_mode
                    else (
                        sess_store.get_memory_mode()
                        if sess_store is not None
                        else MEMORY_MODE_SHARED
                    )
                )
                if save_repo is None and (
                    resolved_mode != MEMORY_MODE_SHARED
                    or is_roleplay_player_persona(clean_persona)
                    or (clean_session and not clean_mode)
                ):
                    return {"error": "save-scoped memory store unavailable"}

                is_self = _is_self_agent_name(
                    agent_id, self_persona_name=ctx.self_persona_name
                )
                effective_kind = (
                    "canon"
                    if (pinned and not is_self and clean_kind == "episodic")
                    else clean_kind
                )
                draft_scope = (
                    SCOPE_SELF_PUBLIC
                    if is_self
                    else (
                        SCOPE_CHAR_CANON
                        if (effective_kind == "canon" or pinned)
                        else SCOPE_CHAR_CROSS_SAVE
                    )
                )
                draft = MemoryDraft(
                    owner_id="__self__" if is_self else agent_id,
                    detail_text=text,
                    gist_text=clean_gist or text,
                    scope=draft_scope,
                    slot_key=clean_slot,
                    kind=effective_kind,
                    topic_tags=tuple(clean_topics),
                    entities=tuple(clean_entities),
                    importance=clean_imp,
                    pinned=bool(pinned),
                    event_at=clean_event,
                    source_session_id=clean_session,
                    source_turn_seq=clean_seq,
                )
                report = mem.orchestrator.ingest_drafts(
                    (draft,),
                    memory_mode=resolved_mode,
                    save_repo=save_repo,
                    player_character=clean_persona,
                )
                if report.skipped_duplicates > 0 and not report.added_ids:
                    return {
                        "ok": True,
                        "duplicate": True,
                        "agent_id": agent_id,
                        "scope": draft_scope,
                        "pinned": bool(pinned),
                        "content": text,
                    }
                out: dict[str, Any] = {
                    "ok": True,
                    "duplicate": False,
                    "agent_id": agent_id,
                    "scope": draft_scope,
                    "pinned": bool(pinned),
                    "content": text,
                }
                if report.added_ids:
                    out["id"] = report.added_ids[0]
                if report.superseded_ids:
                    out["superseded_ids"] = list(report.superseded_ids)
                return out

        if (
            (clean_mode and normalize_memory_mode(clean_mode) != MEMORY_MODE_SHARED)
            or is_roleplay_player_persona(clean_persona)
            or (clean_session and not clean_mode)
        ):
            return {"error": "save-scoped memory store unavailable"}
        with _mem0_operation_lock:
            candidates = _search_mem0(
                mem,
                text,
                filters={"user_id": agent_id},
                limit=_SEMANTIC_DEDUPLICATION_SEARCH_LIMIT,
            )
            duplicate = find_duplicate_memory(
                text,
                candidates,
                threshold=semantic_deduplication_threshold(),
            )
            if duplicate is not None:
                return {
                    "ok": True,
                    "duplicate": True,
                    "duplicate_type": duplicate.match_type,
                    "similarity": duplicate.similarity,
                    "existing_memory_id": duplicate.memory_id,
                    "existing_memory": duplicate.memory,
                    "agent_id": agent_id,
                    "content": text,
                }
            mem.add(text, user_id=agent_id, infer=False)
        return {"ok": True, "duplicate": False, "agent_id": agent_id, "content": text}
    except Exception as e:
        logger.exception("memory_remember 失败")
        return {"error": str(e)}


def memory_remember_and_list(
    content: str,
    character_name: str | None = None,
    *,
    pinned: bool = False,
    gist_text: str = "",
    slot_key: str = "",
    kind: str = "",
    session_id: str = "",
) -> dict[str, Any]:
    text = (content or "").strip()
    if not text:
        return {"error": "memory content is required"}
    extra_kwargs: dict[str, Any] = {}
    if pinned:
        extra_kwargs["pinned"] = True
        extra_kwargs["kind"] = kind or "profile"
    elif kind:
        extra_kwargs["kind"] = kind
    if gist_text:
        extra_kwargs["gist_text"] = gist_text
    if slot_key:
        extra_kwargs["slot_key"] = slot_key
    result = memory_remember(
        text,
        character_name=character_name,
        source_session_id=session_id,
        **extra_kwargs,
    )
    if isinstance(result, dict) and result.get("error"):
        return result
    if isinstance(result, dict) and result.get("status") == "loading":
        return result
    return memory_list(character_name, **({"session_id": session_id} if session_id else {}))


def memory_forget(
    memory_id: str, *, session_id: str | None = None, memory_mode: str = "",
) -> dict[str, Any]:
    mid = (memory_id or "").strip()
    if not mid:
        return {"error": "memory_id is required"}
    ctx = _memory_request_context(session_id)
    sid = ctx.session_id
    mode = str(memory_mode or ctx.memory_mode).strip()
    payload = {"memoryId": mid}
    if sid:
        payload["sessionId"] = sid
    if mode:
        payload["memoryMode"] = mode
    service_result = _memory_service_request("forget", payload)
    if service_result is not None:
        return service_result
    mem = ensure_mem0()
    try:
        with _mem0_operation_lock:
            if isinstance(mem, HybridMemoryEngine):
                with borrow_session_store_by_id(sid) as store:
                    save_repo = getattr(store, "save_memory_repo", None)
                    resolved_mode = (
                        store.get_memory_mode() if store is not None and not mode
                        else normalize_memory_mode(mode)
                    )
                    if save_repo is None and (sid or resolved_mode != MEMORY_MODE_SHARED):
                        return {"error": "save-scoped memory store unavailable"}
                    deleted = save_repo is not None and save_repo.delete(mid)
                    if not deleted and resolved_mode == MEMORY_MODE_SHARED:
                        deleted = mem.repo.delete(mid)
            else:
                if sid or normalize_memory_mode(mode) != MEMORY_MODE_SHARED:
                    return {"error": "save-scoped memory store unavailable"}
                result = mem.delete(mid)
                deleted = result is not False
        if not deleted:
            return {"error": "memory not found", "memory_id": mid}
        return {"ok": True, "memory_id": mid}
    except Exception as exc:
        logger.exception("memory_forget failed")
        return {"error": str(exc)}


def memory_forget_and_list(
    memory_id: str,
    character_name: str | None = None,
    *,
    session_id: str = "",
) -> dict[str, Any]:
    mid = (memory_id or "").strip()
    if not mid:
        return {"error": "memory id is required"}
    result = memory_forget(mid, session_id=session_id)
    if isinstance(result, dict) and result.get("error"):
        return result
    if isinstance(result, dict) and result.get("status") == "loading":
        return result
    return memory_list(character_name, **({"session_id": session_id} if session_id else {}))


def memory_forget_many_and_list(
    memory_ids: Sequence[str],
    character_name: str | None = None,
    *,
    session_id: str = "",
) -> dict[str, Any]:
    """Delete several memories, then return the refreshed list once.

    Individual failures do not abort the batch; they are reported in ``failed``.
    """
    seen: set[str] = set()
    ids: list[str] = []
    for raw in memory_ids or ():
        mid = str(raw or "").strip()
        if mid and mid not in seen:
            seen.add(mid)
            ids.append(mid)
    if not ids:
        return {"error": "memory ids are required"}
    deleted: list[str] = []
    failed: list[dict[str, str]] = []
    for mid in ids:
        result = memory_forget(mid, session_id=session_id)
        if isinstance(result, dict) and result.get("status") == "loading":
            return result
        if isinstance(result, dict) and result.get("error"):
            failed.append({"memoryId": mid, "error": str(result.get("error"))})
            continue
        deleted.append(mid)
    if not deleted and failed:
        return {"error": failed[0]["error"], "failed": failed}
    listed = memory_list(character_name, **({"session_id": session_id} if session_id else {}))
    if isinstance(listed, dict) and not listed.get("error"):
        listed = {**listed, "deleted": deleted, "failed": failed}
    return listed


def _update_repo_pin(repo: Any, memory_id: str, pinned: bool) -> bool:
    existing = repo.get(memory_id) if hasattr(repo, "get") else None
    if existing is None:
        return False
    if pinned and existing.scope == SCOPE_CHAR_CROSS_SAVE:
        repo.upsert(replace(existing, pinned=True, scope=SCOPE_CHAR_CANON))
        return True
    if not pinned and (existing.scope == SCOPE_CHAR_CANON or existing.kind == "canon"):
        demoted_scope = (
            SCOPE_SELF_PUBLIC
            if existing.owner_id == "__self__"
            else (
                SCOPE_SAVE_ISOLATED
                if existing.scope == SCOPE_SAVE_ISOLATED
                else SCOPE_CHAR_CROSS_SAVE
            )
        )
        demoted = replace(
            existing,
            pinned=False,
            scope=demoted_scope,
            kind="profile" if existing.kind == "canon" else existing.kind,
        )
        repo.upsert(demoted)
        return True
    return bool(repo.set_pinned(memory_id, bool(pinned)))


def _memory_mutation_repositories(engine: HybridMemoryEngine, store: Any, sid: str):
    if not sid:
        return (engine.repo,)
    save_repo = getattr(store, "save_memory_repo", None)
    if save_repo is None:
        raise ValueError("save-scoped memory store unavailable")
    if store.get_memory_mode() == MEMORY_MODE_SHARED:
        return (save_repo, engine.repo)
    return (save_repo,)


def memory_set_pinned(
    memory_id: str,
    pinned: bool,
    *,
    session_id: str | None = None,
) -> dict[str, Any]:
    mid = (memory_id or "").strip()
    if not mid:
        return {"error": "memory_id 不能为空"}
    sid = _memory_request_context(session_id).session_id
    req_payload: dict[str, Any] = {"memoryId": mid, "pinned": bool(pinned)}
    if sid:
        req_payload["sessionId"] = sid
    service_result = _memory_service_request("pin", req_payload)
    if service_result is not None:
        return service_result
    mem = ensure_mem0()
    try:
        updated = False
        with _mem0_operation_lock, borrow_session_store_by_id(sid) as sess_store:
            if isinstance(mem, HybridMemoryEngine):
                updated = any(
                    _update_repo_pin(repo, mid, pinned)
                    for repo in _memory_mutation_repositories(mem, sess_store, sid)
                )
            elif not sid and hasattr(mem, "set_pinned"):
                updated = bool(mem.set_pinned(mid, pinned))
        if not updated:
            return {"error": "memory not found in a writable scope", "memory_id": mid}
        return {"ok": True, "memory_id": mid, "pinned": bool(pinned), "updated": True}
    except Exception as exc:
        logger.exception("memory_set_pinned 失败")
        return {"error": str(exc)}


def memory_set_pinned_and_list(
    memory_id: str,
    pinned: bool,
    character_name: str | None = None,
    *,
    session_id: str = "",
) -> dict[str, Any]:
    result = memory_set_pinned(memory_id, pinned, session_id=session_id)
    if isinstance(result, dict) and result.get("error"):
        return result
    if isinstance(result, dict) and result.get("status") == "loading":
        return result
    return memory_list(character_name, **({"session_id": session_id} if session_id else {}))


def memory_awaken(
    memory_id: str,
    *,
    session_id: str | None = None,
) -> dict[str, Any]:
    mid = (memory_id or "").strip()
    if not mid:
        return {"error": "memory_id 不能为空"}
    sid = _memory_request_context(session_id).session_id
    req_payload: dict[str, Any] = {"memoryId": mid}
    if sid:
        req_payload["sessionId"] = sid
    service_result = _memory_service_request("awaken", req_payload)
    if service_result is not None:
        return service_result
    mem = ensure_mem0()
    try:
        awakened = 0
        now_ts = time.time()
        with _mem0_operation_lock, borrow_session_store_by_id(sid) as sess_store:
            if isinstance(mem, HybridMemoryEngine):
                for repo in _memory_mutation_repositories(mem, sess_store, sid):
                    awakened = int(repo.record_recall((mid,), recalled_at=now_ts))
                    if awakened:
                        break
            elif not sid and hasattr(mem, "record_recall"):
                awakened = int(mem.record_recall((mid,), recalled_at=now_ts))
        if not awakened:
            return {"error": "memory not found in a writable scope", "memory_id": mid}
        return {"ok": True, "memory_id": mid, "awakened": awakened}
    except Exception as exc:
        logger.exception("memory_awaken 失败")
        return {"error": str(exc)}


def memory_awaken_and_list(
    memory_id: str,
    character_name: str | None = None,
    *,
    session_id: str = "",
) -> dict[str, Any]:
    result = memory_awaken(memory_id, session_id=session_id)
    if isinstance(result, dict) and result.get("error"):
        return result
    if isinstance(result, dict) and result.get("status") == "loading":
        return result
    return memory_list(character_name, **({"session_id": session_id} if session_id else {}))


def memory_rollback_after_turn(
    session_id: str,
    turn_seq: int,
    *,
    protected_turn_seqs: Sequence[int] = (),
) -> dict[str, Any]:
    """Roll back unpinned memories created after turn_seq and restore superseded slots."""
    sid = str(session_id or "").strip()
    cutoff = max(0, int(turn_seq))
    if not sid:
        return {"ok": True, "session_id": "", "turn_seq": cutoff, "rolled_back": 0}

    payload: dict[str, Any] = {"sessionId": sid, "turnSeq": cutoff}
    if protected_turn_seqs:
        payload["protectedTurnSeqs"] = list(protected_turn_seqs)
    service_result = _memory_service_request(
        "rollback",
        payload,
        monitor_ready=False,
    )
    if service_result is not None:
        return service_result

    try:
        with _mem0_operation_lock:
            loaded = peek_mem0()
            if isinstance(loaded, HybridMemoryEngine):
                removed = rollback_memory_for_timeline(loaded.repo.rollback_after_turn, sid, cutoff, protected_turn_seqs)
                return {
                    "ok": True,
                    "session_id": sid,
                    "turn_seq": cutoff,
                    "rolled_back": int(removed),
                }
            if loaded is not None and hasattr(loaded, "rollback_after_turn"):
                removed = rollback_memory_for_timeline(loaded.rollback_after_turn, sid, cutoff, protected_turn_seqs)
                return {
                    "ok": True,
                    "session_id": sid,
                    "turn_seq": cutoff,
                    "rolled_back": int(removed),
                }

            registered_repo = resolve_registered_memory_repository()
            if registered_repo is not None:
                try:
                    removed = rollback_memory_for_timeline(registered_repo.rollback_after_turn, sid, cutoff, protected_turn_seqs)
                finally:
                    close_fn = getattr(registered_repo, "close", None)
                    if callable(close_fn):
                        close_fn()
                return {
                    "ok": True,
                    "session_id": sid,
                    "turn_seq": cutoff,
                    "rolled_back": int(removed),
                }

            db_path = Path.cwd() / "data" / "memory" / MEMORY_STORE_FILENAME
            if not db_path.is_file():
                return {
                    "ok": True,
                    "session_id": sid,
                    "turn_seq": cutoff,
                    "rolled_back": 0,
                }
            transient_store = SqliteHybridStore(db_path, max_idle_connections=1)
            try:
                removed = transient_store.rollback_after_turn(sid, cutoff, protected_turn_seqs=protected_turn_seqs)
            finally:
                transient_store.close()
            return {
                "ok": True,
                "session_id": sid,
                "turn_seq": cutoff,
                "rolled_back": int(removed),
            }
    except Exception as exc:
        logger.exception("memory_rollback_after_turn 失败")
        return {"error": str(exc)}


def memory_rollback_count(
    session_id: str, turn_seq: int, *, protected_turn_seqs: Sequence[int] = (),
) -> int:
    """Convenience adapter returning integer rolled_back count for session truncation."""
    res = memory_rollback_after_turn(session_id, turn_seq, protected_turn_seqs=protected_turn_seqs)
    if not isinstance(res, dict) or res.get("error"):
        return 0
    try:
        return int(res.get("rolled_back") or 0)
    except (TypeError, ValueError):
        return 0
