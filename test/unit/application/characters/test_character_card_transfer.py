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


def test_import_card_nonblocking_when_knowledge_unavailable(tmp_path, monkeypatch):
    stores = build_app_stores(tmp_path, bind_globals=False)
    try:
        card = {
            "spec": "chara_card_v2",
            "data": {
                "name": "NoModelChar",
                "description": "Works offline without HF downloads.",
                "character_book": {"name": "OfflineBook", "entries": [{"key": ["A"], "content": "Lore A", "disable": False}]},
            },
        }
        png_path = tmp_path / "nomodel.png"
        png_path.write_bytes(_make_card_png(card, keyword="chara"))

        monkeypatch.setattr(
            "application.knowledge.import_lorebook.check_mem0_status",
            lambda **kwargs: {"status": "not_started", "modelCached": False},
        )
        monkeypatch.setattr(
            "application.knowledge.import_lorebook.get_mem0",
            lambda: pytest.fail("Must not trigger get_mem0 when model is uncached"),
        )

        uc = _make_use_case(tmp_path, stores)
        imported = uc.execute(parse_character_request(CharacterOperation.IMPORT, {"paths": [str(png_path)]}))
        assert imported[0]["import_meta"]["lorebook"]["status"] == "skipped_unavailable"
        assert stores.characters.get_by_name("NoModelChar") is not None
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
