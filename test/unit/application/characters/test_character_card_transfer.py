from __future__ import annotations

import base64
import json
from pathlib import Path
import struct
from types import SimpleNamespace
import zipfile
import zlib

import pytest
import yaml

from application.characters import CharacterOperation, CharacterUseCase, parse_character_request
from application.runtime.stores import build_app_stores
from core.packaging.png_chunks import PNG_SIGNATURE


def _png_chunk(ctype: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(ctype + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", crc)


def _make_card_png(card: dict, *, keyword: str = "ccv3") -> bytes:
    ihdr = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
    idat = zlib.compress(b"\x00\xff\xff\xff")
    encoded = base64.b64encode(json.dumps(card, ensure_ascii=False).encode("utf-8"))
    text_chunk = _png_chunk(b"tEXt", keyword.encode("latin-1") + b"\x00" + encoded)
    return b"".join([PNG_SIGNATURE, _png_chunk(b"IHDR", ihdr), text_chunk, _png_chunk(b"IDAT", idat), _png_chunk(b"IEND", b"")])


def _make_use_case(tmp_path: Path, stores):
    class _Cfg:
        def __init__(self):
            self.config = SimpleNamespace(characters=stores.characters.list_all())

        def reload(self):
            self.config.characters = stores.characters.list_all()

    state = SimpleNamespace(
        stores=stores,
        config_manager=_Cfg(),
        project_root_dir=str(tmp_path),
        template_dir_path=str(tmp_path / "templates"),
    )
    return CharacterUseCase(state, file_access_roots=(tmp_path,))


def test_import_png_card_with_embedded_lorebook_binds_knowledge(tmp_path, monkeypatch):
    stores = build_app_stores(tmp_path, bind_globals=False)
    try:
        card = {
            "spec": "chara_card_v3",
            "spec_version": "3.0",
            "data": {
                "name": "Seraphina",
                "description": "{{char}} studies eldritch tomes.",
                "personality": "Calm scholar.",
                "character_book": {
                    "name": "Eldoria",
                    "entries": [
                        {"key": ["Spire"], "content": "{{char}} knows the Spire.", "disable": False},
                        {"key": ["Secret"], "content": "Hidden", "disable": True},
                    ],
                },
            },
        }
        png_path = tmp_path / "Seraphina.png"
        png_path.write_bytes(_make_card_png(card))

        writes = []
        fake_store = object()
        monkeypatch.setattr(
            "application.knowledge.import_lorebook.check_mem0_status",
            lambda **kwargs: {"status": "ready", "modelCached": True},
        )
        monkeypatch.setattr("application.knowledge.import_lorebook.get_mem0", lambda: fake_store)
        monkeypatch.setattr(
            "application.knowledge.import_lorebook.add_knowledge_entry",
            lambda store, content, kid: writes.append((store, content, kid)) or {"ok": True},
        )

        uc = _make_use_case(tmp_path, stores)
        imported = uc.execute(parse_character_request(CharacterOperation.IMPORT, {"paths": [str(png_path)]}))
        assert len(imported) == 1
        item = imported[0]
        assert item["name"] == "Seraphina"
        assert item["import_meta"]["sourceFormat"] == "character_card_v3"
        assert item["import_meta"]["spriteCount"] == 1
        assert item["import_meta"]["lorebook"] == {
            "status": "imported",
            "knowledgeId": "Eldoria",
            "entryCount": 1,
            "savedCount": 1,
            "duplicateCount": 0,
            "bound": True,
        }
        assert writes == [(fake_store, "[Spire]\nSeraphina knows the Spire.", "Eldoria")]
        assert stores.characters.get_by_name("Seraphina") is not None
        bindings_page = stores.knowledge_bindings.list_character_knowledge_bindings("Seraphina")
        assert [row["knowledge_id"] for row in bindings_page["bindings"]] == ["Eldoria"]
    finally:
        stores.hub.close_all()


@pytest.mark.parametrize(
    ("status_payload", "expected_reason"),
    [
        ({"status": "not_started", "modelCached": False}, "not_started"),
        ({"status": "not_started", "modelCached": True}, "not_started"),
        ({"status": "loading", "modelCached": True}, "loading"),
        ({"status": "error", "modelCached": True}, "error"),
    ],
)
def test_import_card_nonblocking_when_knowledge_not_ready(tmp_path, monkeypatch, status_payload, expected_reason):
    stores = build_app_stores(tmp_path, bind_globals=False)
    try:
        card = {
            "spec": "chara_card_v2",
            "data": {
                "name": "NoModelChar",
                "description": "Works offline without blocking on model initialization.",
                "character_book": {"name": "OfflineBook", "entries": [{"key": ["A"], "content": "Lore A", "disable": False}]},
            },
        }
        png_path = tmp_path / "nomodel.png"
        png_path.write_bytes(_make_card_png(card, keyword="chara"))

        monkeypatch.setattr(
            "application.knowledge.import_lorebook.check_mem0_status",
            lambda **kwargs: dict(status_payload),
        )
        monkeypatch.setattr(
            "application.knowledge.import_lorebook.get_mem0",
            lambda: pytest.fail("Must not trigger get_mem0 when store status is not ready"),
        )

        uc = _make_use_case(tmp_path, stores)
        imported = uc.execute(parse_character_request(CharacterOperation.IMPORT, {"paths": [str(png_path)]}))
        lorebook = imported[0]["import_meta"]["lorebook"]
        assert lorebook["status"] == "skipped_unavailable"
        assert lorebook["reason"] == expected_reason
        assert stores.characters.get_by_name("NoModelChar") is not None
    finally:
        stores.hub.close_all()


def test_import_card_sprite_paths_relative_when_cwd_differs_from_project_root(tmp_path, monkeypatch):
    project_root = tmp_path / "project_root"
    other_cwd = tmp_path / "other_cwd"
    project_root.mkdir()
    other_cwd.mkdir()
    monkeypatch.chdir(other_cwd)

    stores = build_app_stores(project_root, bind_globals=False)
    try:
        tiny_png = _make_card_png({"spec": "chara_card_v3", "data": {"name": "PngRootChar"}})
        png_path = project_root / "png_root.png"
        png_path.write_bytes(tiny_png)

        charx_path = project_root / "charx_root.charx"
        with zipfile.ZipFile(charx_path, "w") as zf:
            zf.writestr(
                "card.json",
                json.dumps(
                    {
                        "spec": "chara_card_v3",
                        "data": {
                            "name": "CharxRootChar",
                            "assets": [
                                {"type": "icon", "name": "main", "uri": "embeded://assets/icon/main.png", "ext": "png"}
                            ],
                        },
                    }
                ),
            )
            zf.writestr("assets/icon/main.png", tiny_png)

        uc = _make_use_case(project_root, stores)
        imported = uc.execute(
            parse_character_request(CharacterOperation.IMPORT, {"paths": [str(png_path), str(charx_path)]})
        )
        assert len(imported) == 2
        for char in imported:
            assert len(char["sprites"]) == 1
            sprite_path = char["sprites"][0]["path"]
            assert not Path(sprite_path).is_absolute()
            assert Path(sprite_path).as_posix().startswith("data/sprite/")
            assert (project_root / sprite_path).is_file()
    finally:
        stores.hub.close_all()


def test_import_card_keeps_character_if_lorebook_write_errors(tmp_path, monkeypatch):
    stores = build_app_stores(tmp_path, bind_globals=False)
    try:
        card = {
            "spec": "chara_card_v3",
            "data": {
                "name": "ResilientChar",
                "description": "Still persisted on lorebook error.",
                "character_book": {"name": "BrokenBook", "entries": [{"keys": ["K"], "content": "Body", "enabled": True}]},
            },
        }
        json_path = tmp_path / "resilient.json"
        json_path.write_text(json.dumps(card), encoding="utf-8")

        monkeypatch.setattr(
            "application.knowledge.import_lorebook.check_mem0_status",
            lambda **kwargs: {"status": "ready", "modelCached": True},
        )
        monkeypatch.setattr("application.knowledge.import_lorebook.get_mem0", lambda: object())
        monkeypatch.setattr(
            "application.knowledge.import_lorebook.add_knowledge_entry",
            lambda *args: {"ok": False, "error": "disk full"},
        )

        uc = _make_use_case(tmp_path, stores)
        imported = uc.execute(parse_character_request(CharacterOperation.IMPORT, {"paths": [str(json_path)]}))
        assert stores.characters.get_by_name("ResilientChar") is not None
        assert imported[0]["import_meta"]["lorebook"]["status"] == "error"
        assert "disk full" in imported[0]["import_meta"]["lorebook"]["error"]
    finally:
        stores.hub.close_all()


def test_char_package_import_preserves_legacy_response_shape(tmp_path):
    stores = build_app_stores(tmp_path, bind_globals=False)
    try:
        pkg = tmp_path / "legacy.char"
        with zipfile.ZipFile(pkg, "w") as zf:
            zf.writestr(
                "character.yaml",
                yaml.safe_dump([{"name": "LegacyChar", "color": "#abcdef", "sprite_prefix": "legacy", "sprites": []}]),
            )
        uc = _make_use_case(tmp_path, stores)
        imported = uc.execute(parse_character_request(CharacterOperation.IMPORT, {"paths": [str(pkg)]}))
        assert len(imported) == 1
        assert imported[0]["name"] == "LegacyChar"
        assert "import_meta" not in imported[0]
    finally:
        stores.hub.close_all()


def test_import_embedded_lorebook_collision_duplicates_empty_and_fallback(monkeypatch):
    from application.knowledge.import_lorebook import import_embedded_lorebook
    from core.knowledge.lorebook import LorebookEntry, ParsedLorebook

    empty_res = import_embedded_lorebook(
        ParsedLorebook(name="Empty", description="", entries=(LorebookEntry(keys=("k",), secondary_keys=(), content="  "),)),
        character_name="Mika",
        knowledge_store=object(),
    )
    assert empty_res["status"] == "skipped_empty"

    monkeypatch.setattr(
        "application.knowledge.import_lorebook.check_mem0_status",
        lambda **kw: {"status": "ready", "modelCached": True},
    )
    monkeypatch.setattr("application.knowledge.import_lorebook.get_mem0", lambda: None)
    none_res = import_embedded_lorebook(
        ParsedLorebook(name="Book", description="", entries=(LorebookEntry(keys=("k",), secondary_keys=(), content="Lore"),)),
        character_name="Mika",
    )
    assert none_res["status"] == "skipped_unavailable"

    bound_calls = []
    monkeypatch.setattr("application.knowledge.import_lorebook.get_knowledge_binding_counts", lambda: {"Shared": 1})
    monkeypatch.setattr(
        "application.knowledge.import_lorebook.get_knowledge_entry_counts",
        lambda client, col, refresh=False: {"Shared（1）": 2},
    )
    monkeypatch.setattr(
        "application.knowledge.import_lorebook.add_knowledge_entry",
        lambda store, content, kid: {"ok": True, "duplicate": "Dup" in content},
    )
    monkeypatch.setattr(
        "application.knowledge.import_lorebook.bind_character_knowledge",
        lambda char_name, kid: bound_calls.append((char_name, kid)),
    )
    fake_store = SimpleNamespace(vector_store=SimpleNamespace(client=object(), collection_name="knowledge"))
    res = import_embedded_lorebook(
        ParsedLorebook(
            name="Shared",
            description="",
            entries=(
                LorebookEntry(keys=("A",), secondary_keys=(), content="Unique line"),
                LorebookEntry(keys=("B",), secondary_keys=(), content="Dup line"),
            ),
        ),
        character_name="Mika",
        knowledge_store=fake_store,
    )
    assert res["status"] == "imported"
    assert res["knowledgeId"] == "Shared（2）"
    assert res["savedCount"] == 1
    assert res["duplicateCount"] == 1
    assert bound_calls == [("Mika", "Shared（2）")]


def test_embedded_lorebook_partial_write_rolls_back_entries_and_invalidates_cache(tmp_path, monkeypatch):
    from ai.knowledge import operations as knowledge_ops
    from ai.knowledge.config import HybridKnowledgeStore
    from application.knowledge.import_lorebook import import_embedded_lorebook
    from core.knowledge.catalog import get_knowledge_entry_counts, reset_knowledge_catalog
    from core.knowledge.lorebook import LorebookEntry, ParsedLorebook
    from core.vector_store.sqlite_hybrid_store import SqliteHybridStore

    reset_knowledge_catalog()
    stores = build_app_stores(tmp_path, bind_globals=False)
    hybrid = SqliteHybridStore(tmp_path / "knowledge.db", name="test.knowledge")
    try:
        dummy_embedder = SimpleNamespace(embed_query=lambda _text: [0.1, 0.2, 0.3, 0.4])
        store = HybridKnowledgeStore(embedder=dummy_embedder, port=hybrid, store=hybrid)

        card = {
            "spec": "chara_card_v3",
            "data": {
                "name": "RollbackChar",
                "character_book": {
                    "name": "RollbackBook",
                    "entries": [
                        {"keys": ["First"], "content": "First persisted line", "enabled": True},
                        {"keys": ["Second"], "content": "Second failing line", "enabled": True},
                    ],
                },
            },
        }
        json_path = tmp_path / "rollback.json"
        json_path.write_text(json.dumps(card), encoding="utf-8")

        real_add = knowledge_ops.add_knowledge_entry
        calls = {"count": 0}

        def _fail_second(target_store, content, kid):
            calls["count"] += 1
            if calls["count"] == 2:
                return {"ok": False, "error": "simulated failure"}
            res = real_add(target_store, content, kid)
            get_knowledge_entry_counts(hybrid, "knowledge", refresh=True)
            return res

        monkeypatch.setattr(
            "application.knowledge.import_lorebook.check_mem0_status",
            lambda **kwargs: {"status": "ready", "modelCached": True},
        )
        monkeypatch.setattr("application.knowledge.import_lorebook.get_mem0", lambda: store)
        monkeypatch.setattr("application.knowledge.import_lorebook.add_knowledge_entry", _fail_second)

        uc = _make_use_case(tmp_path, stores)
        imported = uc.execute(parse_character_request(CharacterOperation.IMPORT, {"paths": [str(json_path)]}))
        assert stores.characters.get_by_name("RollbackChar") is not None
        assert imported[0]["import_meta"]["lorebook"]["status"] == "error"
        assert hybrid.count_by_scope(namespace="knowledge") == {}
        assert get_knowledge_entry_counts(hybrid, "knowledge", refresh=False) == {}
        assert stores.knowledge_bindings.list_character_knowledge_bindings("RollbackChar")["bindings"] == []

        monkeypatch.setattr("application.knowledge.import_lorebook.add_knowledge_entry", real_add)
        retry = import_embedded_lorebook(
            ParsedLorebook(
                name="RollbackBook",
                description="",
                entries=(LorebookEntry(keys=("Retry",), secondary_keys=(), content="Clean retry line"),),
            ),
            character_name="RollbackChar",
            binding_store=stores.knowledge_bindings,
            knowledge_store=store,
        )
        assert retry["status"] == "imported"
        assert retry["knowledgeId"] == "RollbackBook"
        assert hybrid.count_by_scope(namespace="knowledge") == {"RollbackBook": 1}
    finally:
        reset_knowledge_catalog()
        hybrid.close()
        stores.hub.close_all()


def test_embedded_lorebook_bind_failure_rolls_back_written_entries(monkeypatch):
    from application.knowledge.import_lorebook import import_embedded_lorebook
    from core.knowledge.lorebook import LorebookEntry, ParsedLorebook

    deleted_ids: list[str] = []
    fake_store = SimpleNamespace(
        delete=lambda mid: deleted_ids.append(mid) or True,
        vector_store=SimpleNamespace(
            client=SimpleNamespace(scroll=lambda **_kw: ([SimpleNamespace(id="mem-1", payload={"user_id": "BindBook"})], None)),
            collection_name="knowledge",
        ),
    )
    monkeypatch.setattr("application.knowledge.import_lorebook.get_knowledge_binding_counts", lambda: {})
    monkeypatch.setattr("application.knowledge.import_lorebook.get_knowledge_entry_counts", lambda *_a, **_kw: {})
    monkeypatch.setattr(
        "application.knowledge.import_lorebook.add_knowledge_entry",
        lambda *_a: {"ok": True, "memory_id": "mem-1"},
    )
    monkeypatch.setattr(
        "application.knowledge.import_lorebook.bind_character_knowledge",
        lambda *_a: (_ for _ in ()).throw(RuntimeError("bind exploded")),
    )

    with pytest.raises(RuntimeError, match="bind exploded"):
        import_embedded_lorebook(
            ParsedLorebook(
                name="BindBook",
                description="",
                entries=(LorebookEntry(keys=("A",), secondary_keys=(), content="Body"),),
            ),
            character_name="Mika",
            knowledge_store=fake_store,
        )
    assert deleted_ids == ["mem-1"]

    get_all_deleted: list[str] = []
    get_all_store = SimpleNamespace(
        get_all=lambda **_kw: {"results": [{"id": "mem-fallback", "memory": "Body"}]},
        delete=lambda mid: get_all_deleted.append(mid) or True,
    )
    monkeypatch.setattr("application.knowledge.import_lorebook.add_knowledge_entry", lambda *_a: {"ok": True})
    with pytest.raises(RuntimeError, match="bind exploded"):
        import_embedded_lorebook(
            ParsedLorebook(
                name="BindBook2",
                description="",
                entries=(LorebookEntry(keys=("A",), secondary_keys=(), content="Body"),),
            ),
            character_name="Mika",
            knowledge_store=get_all_store,
        )
    assert get_all_deleted == ["mem-fallback"]

    broken_rollback_store = SimpleNamespace(
        delete=lambda _mid: (_ for _ in ()).throw(OSError("cleanup failed")),
    )
    with pytest.raises(RuntimeError, match="bind exploded"):
        import_embedded_lorebook(
            ParsedLorebook(
                name="BindBook3",
                description="",
                entries=(LorebookEntry(keys=("A",), secondary_keys=(), content="Body"),),
            ),
            character_name="Mika",
            knowledge_store=broken_rollback_store,
        )
