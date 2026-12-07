"""Import SillyTavern embedded Lorebooks into the local Knowledge store and bind to characters."""

from __future__ import annotations

from typing import Any

from ai.knowledge.extraction import KnowledgeEntry, deduplicate_knowledge_entries
from ai.knowledge.operations import add_knowledge_entry
from application.knowledge.runtime import check_mem0_status, get_mem0
from core.knowledge.bindings import bind_character_knowledge, get_knowledge_binding_counts
from core.knowledge.catalog import NAMESPACE_KNOWLEDGE, get_knowledge_entry_counts
from core.knowledge.coordination import knowledge_operation_lock
from core.knowledge.lorebook import ParsedLorebook, format_lorebook_entry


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
    """Import an embedded ``character_book`` without blocking on remote model downloads."""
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
        if status.get("status") != "ready" and status.get("modelCached") is not True:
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
    with knowledge_operation_lock:
        for item in unique:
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
            saved += 1

    if binding_store is not None:
        binding_store.bind_character_knowledge(character_name, knowledge_id)
    else:
        bind_character_knowledge(character_name, knowledge_id)

    return {
        "status": "imported",
        "knowledgeId": knowledge_id,
        "entryCount": len(unique),
        "savedCount": saved,
        "duplicateCount": dup_count + stored_dups,
        "bound": True,
    }


__all__ = ["import_embedded_lorebook"]
