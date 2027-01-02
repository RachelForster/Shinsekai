"""Import SillyTavern embedded Lorebooks into the local Knowledge store and bind to characters."""

from __future__ import annotations

import logging
from typing import Any

from ai.knowledge.extraction import KnowledgeEntry, deduplicate_knowledge_entries
from ai.knowledge.operations import add_knowledge_entry
from application.knowledge.runtime import check_mem0_status, get_mem0
from core.knowledge.bindings import bind_character_knowledge, get_knowledge_binding_counts
from core.knowledge.catalog import (
    NAMESPACE_KNOWLEDGE,
    collect_knowledge_entry_ids,
    get_knowledge_entry_counts,
    invalidate_catalog_after_write,
    list_store_entries,
)
from core.knowledge.coordination import knowledge_operation_lock
from core.knowledge.lorebook import ParsedLorebook, format_lorebook_entry

logger = logging.getLogger(__name__)


def _rollback_imported_lorebook_entries(
    store: Any,
    knowledge_id: str,
    written_ids: list[str],
) -> None:
    """Best-effort cleanup of partially written lorebook entries for a newly created scope."""
    try:
        with knowledge_operation_lock, invalidate_catalog_after_write():
            port = getattr(store, "port", None)
            delete_scope = getattr(port, "delete_scope", None) if port is not None else None
            if callable(delete_scope):
                delete_scope(
                    namespace=getattr(store, "namespace", NAMESPACE_KNOWLEDGE),
                    scope_id=knowledge_id,
                )
                return

            seen: set[str] = set()
            ids: list[str] = []
            for raw_id in written_ids:
                text_id = str(raw_id or "").strip()
                if text_id and text_id not in seen:
                    seen.add(text_id)
                    ids.append(text_id)

            vs = getattr(store, "vector_store", None)
            if vs is not None:
                client = getattr(vs, "client", vs)
                collection_name = getattr(vs, "collection_name", NAMESPACE_KNOWLEDGE)
                try:
                    for mid in collect_knowledge_entry_ids(client, collection_name, knowledge_id):
                        if mid and mid not in seen:
                            seen.add(mid)
                            ids.append(mid)
                except Exception:
                    pass

            if not ids and callable(getattr(store, "get_all", None)):
                try:
                    for row in list_store_entries(store.get_all, knowledge_id, 1000):
                        mid = str(row.get("id") or "").strip()
                        if mid and mid not in seen:
                            seen.add(mid)
                            ids.append(mid)
                except Exception:
                    pass

            delete_entry = getattr(store, "delete", None)
            if callable(delete_entry):
                for mid in ids:
                    delete_entry(mid)
    except Exception:
        logger.exception("Failed to roll back partial lorebook entries for %s", knowledge_id)


def _resolve_unique_knowledge_id(
    base_name: str,
    *,
    store: Any,
    binding_store: Any,
) -> str:
    clean_base = str(base_name or "").strip() or "Lorebook"
    existing_ids: set[str] = set()

    if binding_store is not None and hasattr(binding_store, "get_knowledge_binding_counts"):
        existing_ids.update(binding_store.get_knowledge_binding_counts().keys())
    else:
        try:
            existing_ids.update(get_knowledge_binding_counts().keys())
        except Exception:
            pass

    vs = getattr(store, "vector_store", None)
    if vs is not None:
        client = getattr(vs, "client", vs)
        collection_name = getattr(vs, "collection_name", NAMESPACE_KNOWLEDGE)
        try:
            existing_ids.update(
                get_knowledge_entry_counts(client, collection_name, refresh=False).keys()
            )
        except Exception:
            pass

    existing_folded = {item.casefold() for item in existing_ids if item}
    if clean_base.casefold() not in existing_folded:
        return clean_base

    counter = 1
    candidate = f"{clean_base}（{counter}）"
    while candidate.casefold() in existing_folded:
        counter += 1
        candidate = f"{clean_base}（{counter}）"
    return candidate


def import_embedded_lorebook(
    lorebook: ParsedLorebook,
    *,
    character_name: str,
    binding_store: Any = None,
    knowledge_store: Any = None,
) -> dict[str, Any]:
    """Import an embedded ``character_book`` without blocking when the store is not ready."""
    formatted = [
        text
        for entry in lorebook.entries
        if (text := format_lorebook_entry(entry, char_name=character_name))
    ]
    if not formatted:
        return {
            "status": "skipped_empty",
            "knowledgeId": None,
            "entryCount": 0,
            "savedCount": 0,
            "duplicateCount": 0,
            "bound": False,
        }

    if knowledge_store is None:
        status = check_mem0_status(start_loading=False)
        if status.get("status") != "ready":
            return {
                "status": "skipped_unavailable",
                "knowledgeId": None,
                "entryCount": len(formatted),
                "savedCount": 0,
                "duplicateCount": 0,
                "bound": False,
                "reason": str(status.get("status") or "unavailable"),
            }
        store = get_mem0()
    else:
        store = knowledge_store

    if store is None:
        return {
            "status": "skipped_unavailable",
            "knowledgeId": None,
            "entryCount": len(formatted),
            "savedCount": 0,
            "duplicateCount": 0,
            "bound": False,
            "reason": "unavailable",
        }

    base_name = lorebook.name.strip() or f"{character_name} Lorebook"
    knowledge_id = _resolve_unique_knowledge_id(
        base_name,
        store=store,
        binding_store=binding_store,
    )

    rows: list[KnowledgeEntry] = [
        {"knowledge_id": knowledge_id, "content": text} for text in formatted
    ]
    unique, dup_count = deduplicate_knowledge_entries(rows)

    saved = 0
    stored_dups = 0
    attempted_writes = 0
    written_ids: list[str] = []
    try:
        with knowledge_operation_lock:
            for item in unique:
                attempted_writes += 1
                result = add_knowledge_entry(store, item["content"], item["knowledge_id"])
                if not isinstance(result, dict) or result.get("ok") is not True:
                    detail = (
                        (result.get("error") or result.get("message") or result.get("status"))
                        if isinstance(result, dict)
                        else result
                    )
                    raise RuntimeError(
                        f"Failed to store embedded lorebook entry: {detail or 'unknown error'}"
                    )
                if result.get("duplicate") is True:
                    stored_dups += 1
                    continue
                mid = result.get("memory_id") or result.get("id")
                if isinstance(mid, str) and mid.strip():
                    written_ids.append(mid.strip())
                saved += 1

        if binding_store is not None:
            binding_store.bind_character_knowledge(character_name, knowledge_id)
        else:
            bind_character_knowledge(character_name, knowledge_id)
    except Exception:
        if attempted_writes > 0:
            _rollback_imported_lorebook_entries(store, knowledge_id, written_ids)
        raise

    return {
        "status": "imported",
        "knowledgeId": knowledge_id,
        "entryCount": len(unique),
        "savedCount": saved,
        "duplicateCount": dup_count + stored_dups,
        "bound": True,
    }


__all__ = ["import_embedded_lorebook"]
