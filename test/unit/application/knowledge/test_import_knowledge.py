from __future__ import annotations

import json

import pytest

from ai.memory.token_estimator import estimate_message_tokens
from ai.knowledge.extraction import EXPECTED_OUTPUT_TOKENS_PER_CHUNK, KnowledgeExtractionError
from application.knowledge.import_knowledge import execute_knowledge_import, prepare_knowledge_import, preview_knowledge_import
from test.mocks import MockLLMAdapter


@pytest.fixture(autouse=True)
def supplied_store(monkeypatch):
    store = object()
    monkeypatch.setattr("application.knowledge.import_knowledge.get_mem0", lambda: store)
    return store


def test_import_extracts_knowledge_entries_and_preview_matches_requests(tmp_path, monkeypatch):
    source = tmp_path / "knowledge.txt"
    source.write_text("哈" * 600, encoding="utf-8")
    adapter = MockLLMAdapter(responses=['[{"content":"雾港多雾。","knowledge_id":"wrong"}]'])
    writes = []
    monkeypatch.setattr("application.knowledge.import_knowledge.add_knowledge_entry", lambda store, content, knowledge_id: writes.append((content, knowledge_id)) or {"ok": True})
    args = dict(knowledge_id="harbor", source_root=tmp_path, max_chunk_tokens=256)
    preview = preview_knowledge_import([source], **args)
    result = execute_knowledge_import([source], llm_adapter=adapter, **args)
    assert len(adapter.call_history) == result["chunkCount"] > 1
    assert writes == [("雾港多雾。", "harbor")]
    assert "characterName" not in result
    assert result["duplicateCount"] == result["chunkCount"] - 1
    assert result["memories"] == ["雾港多雾。"]
    expected_input = sum(estimate_message_tokens(call["messages"]) for call in adapter.call_history)
    assert preview["estimatedInputTokens"] == expected_input
    assert preview["estimatedTotalTokens"] == result["estimatedTotalTokens"] == expected_input + len(adapter.call_history) * EXPECTED_OUTPUT_TOKENS_PER_CHUNK


@pytest.mark.parametrize("write_result", [{}, {"ok": False}, {"status": "failed"}, None])
def test_import_raises_on_write_failure(tmp_path, monkeypatch, write_result):
    source = tmp_path / "knowledge.txt"
    source.write_text("雾港多雾。", encoding="utf-8")
    monkeypatch.setattr("application.knowledge.import_knowledge.add_knowledge_entry", lambda *args: write_result)
    with pytest.raises(RuntimeError, match="写入资料知识失败"):
        execute_knowledge_import([source], knowledge_id="harbor", source_root=tmp_path,
                             max_chunk_tokens=256, llm_adapter=MockLLMAdapter(responses=['[{"content":"雾港多雾。"}]']))


def test_bad_extraction_does_not_write(tmp_path, monkeypatch):
    source = tmp_path / "knowledge.txt"
    source.write_text("雾港多雾。", encoding="utf-8")
    calls = []
    monkeypatch.setattr("application.knowledge.import_knowledge.add_knowledge_entry", lambda *args: calls.append(args))
    with pytest.raises(KnowledgeExtractionError):
        execute_knowledge_import([source], knowledge_id="harbor", source_root=tmp_path,
                             max_chunk_tokens=256, llm_adapter=MockLLMAdapter(responses=['[{"content":']))
    assert calls == []


def test_preview_knowledge_import_counts_nonempty_txt_lines(tmp_path):
    source = tmp_path / "knowledge.txt"
    source.write_text("第一行\n\n第二行\n", encoding="utf-8")

    preview = preview_knowledge_import(
        [source],
        knowledge_id="ddlc",
        source_root=tmp_path,
        max_chunk_tokens=256,
    )
    assert preview["fileCount"] == 1
    assert preview["dialogueLineCount"] == 2
    assert preview["chunkCount"] == 1


def test_preparation_uses_knowledge_target_and_preserves_preview_fields(tmp_path):
    source = tmp_path / "notes.txt"
    source.write_text("雾港多雾。", encoding="utf-8")
    prepared = prepare_knowledge_import(
        [source], knowledge_id=" harbor ", source_root=tmp_path, max_chunk_tokens=256,
    )
    assert prepared.knowledge_id == "harbor"
    assert not hasattr(prepared, "character_name")
    preview = prepared.preview_payload()
    assert set(preview) == {
        "fileCount", "dialogueLineCount", "dialogueCharacters", "sourceTokens",
        "chunkCount", "estimatedInputTokens", "estimatedOutputTokens",
        "estimatedTotalTokens", "files", "warnings",
    }
    assert preview["files"] == [{
        "name": "notes.txt", "kind": "txt", "dialogueLineCount": 1,
        "dialogueCharacters": 5, "sourceTokens": preview["sourceTokens"], "chunkCount": 1,
    }]


def test_import_reuses_one_store_for_all_writes(tmp_path, monkeypatch, supplied_store):
    source = tmp_path / "notes.txt"
    source.write_text("雾港多雾。港口封闭。", encoding="utf-8")
    acquired, writes = [], []
    monkeypatch.setattr("application.knowledge.import_knowledge.get_mem0", lambda: acquired.append(supplied_store) or supplied_store)
    monkeypatch.setattr("application.knowledge.import_knowledge.add_knowledge_entry", lambda store, content, knowledge_id: writes.append((store, content, knowledge_id)) or {"ok": True})
    result = execute_knowledge_import(
        [source], knowledge_id="harbor", source_root=tmp_path, max_chunk_tokens=256,
        llm_adapter=MockLLMAdapter(responses=['[{"content":"雾港多雾。"},{"content":"港口封闭。"}]']),
    )
    assert acquired == [supplied_store]
    assert result["savedCount"] == 2
    assert all(store is supplied_store and knowledge_id == "harbor" for store, _, knowledge_id in writes)


def test_cancel_before_writes_does_not_acquire_store(tmp_path, monkeypatch):
    source = tmp_path / "notes.txt"
    source.write_text("雾港多雾。", encoding="utf-8")
    monkeypatch.setattr("application.knowledge.import_knowledge.get_mem0", lambda: pytest.fail("loaded cancelled import"))
    checks = []

    def cancel():
        checks.append(True)
        if len(checks) == 2:
            raise RuntimeError("cancelled")

    with pytest.raises(RuntimeError, match="cancelled"):
        execute_knowledge_import(
            [source], knowledge_id="harbor", source_root=tmp_path, max_chunk_tokens=256,
            llm_adapter=MockLLMAdapter(responses=['[{"content":"雾港多雾。"}]']), cancel_callback=cancel,
        )


def test_lorebook_json_direct_import_skips_llm_and_writes_entries(tmp_path, monkeypatch, supplied_store):
    source = tmp_path / "eldoria.json"
    source.write_text(
        json.dumps(
            {
                "name": "Eldoria",
                "entries": {
                    "0": {"key": ["Crystal"], "comment": "Lore", "content": "Crystals glow warmly.", "disable": False},
                    "1": {"key": ["Gate"], "content": "East gate leads to harbor.", "disable": False},
                    "2": {"key": ["Skip"], "content": "Disabled entry", "disable": True},
                },
            }
        ),
        encoding="utf-8",
    )
    writes = []
    monkeypatch.setattr(
        "application.knowledge.import_knowledge.add_knowledge_entry",
        lambda store, content, knowledge_id: writes.append((content, knowledge_id)) or {"ok": True},
    )
    preview = preview_knowledge_import([source], knowledge_id="eldoria", source_root=tmp_path, max_chunk_tokens=256)
    assert preview["chunkCount"] == 0
    assert preview["estimatedInputTokens"] == 0
    assert preview["estimatedTotalTokens"] == 0
    assert preview["dialogueLineCount"] == 2
    assert preview["files"][0]["kind"] == "lorebook"

    result = execute_knowledge_import(
        [source],
        knowledge_id="eldoria",
        source_root=tmp_path,
        llm_adapter=None,
        llm_adapter_factory=lambda: pytest.fail("LLM factory should not run for pure Lorebook import"),
        max_chunk_tokens=256,
    )
    assert result["chunkCount"] == 0
    assert result["savedCount"] == 2
    assert len(writes) == 2
    assert all(kid == "eldoria" for _, kid in writes)


def test_mixed_txt_and_lorebook_json_import(tmp_path, monkeypatch, supplied_store):
    lorebook = tmp_path / "eldoria.json"
    lorebook.write_text(
        json.dumps({"entries": [{"keys": ["Tower"], "content": "Old bell tower.", "enabled": True}]}),
        encoding="utf-8",
    )
    notes = tmp_path / "notes.txt"
    notes.write_text("Mika visits the harbor daily.", encoding="utf-8")
    writes = []
    monkeypatch.setattr(
        "application.knowledge.import_knowledge.add_knowledge_entry",
        lambda store, content, knowledge_id: writes.append(content) or {"ok": True},
    )
    result = execute_knowledge_import(
        [lorebook, notes],
        knowledge_id="mixed",
        source_root=tmp_path,
        llm_adapter=MockLLMAdapter(responses=['[{"content":"Mika visits the harbor daily."}]']),
        max_chunk_tokens=256,
    )
    assert result["fileCount"] == 2
    assert result["chunkCount"] == 1
    assert result["savedCount"] == 2
    assert any("Old bell tower." in item for item in writes)
    assert "Mika visits the harbor daily." in writes
