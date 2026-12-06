"""Crash-recovery and atomic multi-character persistence tests for prefix relocation."""

from __future__ import annotations

import json
import os
from pathlib import Path
import sqlite3
from types import SimpleNamespace

import pytest

from application.characters.import_recovery import recover_prefix_relocations
from application.characters.persistence import CatalogCharacterTarget
from application.runtime.stores import build_app_stores
from config.character_ops import (
    PlannedDirRename,
    PrefixRelocationPlan,
    save_character_patch,
)
from config.models import Character, RelationEdge, RelationGraph, RelationNode, Sprite
from core.storage.prefix_relocation_journal import (
    FilePrefixRelocationJournal,
    PREFIX_RELOCATION_SUBDIR,
    recover_pending_prefix_relocations,
)


def _seed_character(tmp_path: Path, *, prefix: str = "char_1") -> tuple[Character, dict[str, Path]]:
    dirs = {
        "sprite": tmp_path / "data" / "sprite" / prefix,
        "speech": tmp_path / "data" / "speech" / prefix,
        "models": tmp_path / "data" / "models" / prefix,
    }
    for folder in dirs.values():
        folder.mkdir(parents=True, exist_ok=True)
    sprite_file = dirs["sprite"] / "01.png"
    voice_file = dirs["speech"] / "01.wav"
    model_file = dirs["models"] / "gpt.ckpt"
    sprite_file.write_bytes(b"PNG")
    voice_file.write_bytes(b"WAV")
    model_file.write_bytes(b"CKPT")

    char = Character(
        id="char-1",
        name="希耶尔",
        color="#ffffff",
        sprite_prefix=prefix,
        sprites=[
            Sprite(
                path=f"data/sprite/{prefix}/01.png",
                voice_path=f"data/speech/{prefix}/01.wav",
                voice_type="fallback",
            )
        ],
        gpt_model_path=f"data/models/{prefix}/gpt.ckpt",
    )
    return char, {"sprite": sprite_file, "speech": voice_file, "models": model_file}


def _journal_files(state_dir: Path) -> list[Path]:
    jdir = state_dir / PREFIX_RELOCATION_SUBDIR
    if not jdir.is_dir():
        return []
    return [p for p in jdir.iterdir() if p.suffix == ".json"]


def test_crash_after_first_dir_rename_rolls_back_on_startup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    char, _files = _seed_character(tmp_path, prefix="char_1")
    stores = build_app_stores(tmp_path, bind_globals=False)
    try:
        stores.characters.put(char.id, char)
        target = CatalogCharacterTarget(stores.characters, uow=stores.main_db)
        journal = FilePrefixRelocationJournal(stores.layout.state_dir)

        real_rename = os.rename
        calls = {"count": 0}

        def crash_on_second_rename(src, dst):
            calls["count"] += 1
            if calls["count"] == 2:
                raise KeyboardInterrupt("simulated kill after 1st dir rename")
            return real_rename(src, dst)

        monkeypatch.setattr("config.character_ops.prefix_relocation.os.rename", crash_on_second_rename)
        with pytest.raises(KeyboardInterrupt):
            save_character_patch(
                target,
                {"id": char.id, "name": "希耶尔", "sprite_prefix": "Ciel"},
                target_id=char.id,
                upload_dir=stores.layout.media_dir("sprite"),
                voice_dir=stores.layout.media_dir("speech"),
                model_dir=stores.layout.media_dir("models"),
                project_root=tmp_path,
                relocation_journal=journal,
            )

        assert (tmp_path / "data" / "sprite" / "Ciel" / "01.png").is_file()
        assert (tmp_path / "data" / "speech" / "char_1" / "01.wav").is_file()
        assert stores.characters.get(char.id).sprite_prefix == "char_1"
        assert len(_journal_files(stores.layout.state_dir)) == 1
    finally:
        stores.close()

    restarted = build_app_stores(tmp_path, bind_globals=False)
    try:
        assert (tmp_path / "data" / "sprite" / "char_1" / "01.png").is_file()
        assert (tmp_path / "data" / "speech" / "char_1" / "01.wav").is_file()
        assert (tmp_path / "data" / "models" / "char_1" / "gpt.ckpt").is_file()
        assert not (tmp_path / "data" / "sprite" / "Ciel").exists()
        assert restarted.characters.get(char.id).sprite_prefix == "char_1"
        assert _journal_files(restarted.layout.state_dir) == []
    finally:
        restarted.close()


def test_crash_after_all_renames_before_db_commit_rolls_back_on_startup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    char, _files = _seed_character(tmp_path, prefix="char_1")
    stores = build_app_stores(tmp_path, bind_globals=False)
    try:
        stores.characters.put(char.id, char)
        target = CatalogCharacterTarget(stores.characters, uow=stores.main_db)
        journal = FilePrefixRelocationJournal(stores.layout.state_dir)

        monkeypatch.setattr(
            target,
            "save_character",
            lambda _char: (_ for _ in ()).throw(SystemExit("simulated abrupt exit before commit")),
        )
        with pytest.raises(SystemExit):
            save_character_patch(
                target,
                {"id": char.id, "name": "希耶尔", "sprite_prefix": "Ciel"},
                target_id=char.id,
                upload_dir=stores.layout.media_dir("sprite"),
                voice_dir=stores.layout.media_dir("speech"),
                model_dir=stores.layout.media_dir("models"),
                project_root=tmp_path,
                relocation_journal=journal,
            )

        assert (tmp_path / "data" / "sprite" / "Ciel" / "01.png").is_file()
        assert (tmp_path / "data" / "speech" / "Ciel" / "01.wav").is_file()
        assert (tmp_path / "data" / "models" / "Ciel" / "gpt.ckpt").is_file()
        assert len(_journal_files(stores.layout.state_dir)) == 1
    finally:
        stores.close()

    restarted = build_app_stores(tmp_path, bind_globals=False)
    try:
        assert (tmp_path / "data" / "sprite" / "char_1" / "01.png").is_file()
        assert (tmp_path / "data" / "speech" / "char_1" / "01.wav").is_file()
        assert (tmp_path / "data" / "models" / "char_1" / "gpt.ckpt").is_file()
        assert not (tmp_path / "data" / "sprite" / "Ciel").exists()
        assert restarted.characters.get(char.id).sprite_prefix == "char_1"
        assert _journal_files(restarted.layout.state_dir) == []
    finally:
        restarted.close()


def test_crash_mid_case_only_rename_restores_exact_casing_on_startup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    sprite_dir = tmp_path / "data" / "sprite"
    (sprite_dir / "ciel").mkdir(parents=True)
    (sprite_dir / "ciel" / "01.png").write_bytes(b"PNG")
    char = Character(
        id="char-case",
        name="Ciel",
        color="#ffffff",
        sprite_prefix="ciel",
        sprites=[Sprite(path="data/sprite/ciel/01.png")],
    )
    stores = build_app_stores(tmp_path, bind_globals=False)
    try:
        stores.characters.put(char.id, char)
        target = CatalogCharacterTarget(stores.characters, uow=stores.main_db)
        journal = FilePrefixRelocationJournal(stores.layout.state_dir)

        real_rename = os.rename
        calls = {"count": 0}

        def crash_between_temp_steps(src, dst):
            calls["count"] += 1
            if calls["count"] == 2:
                raise KeyboardInterrupt("crash between temp rename steps")
            return real_rename(src, dst)

        with monkeypatch.context() as mp:
            mp.setattr(
                "config.character_ops.prefix_relocation._is_same_entry",
                lambda first, second: (
                    first.parent == second.parent
                    and first.name.casefold() == second.name.casefold()
                    and (first.exists() or second.exists())
                ),
            )
            mp.setattr(
                "config.character_ops.prefix_relocation.os.rename",
                crash_between_temp_steps,
            )
            with pytest.raises(KeyboardInterrupt):
                save_character_patch(
                    target,
                    {"id": char.id, "name": "Ciel", "sprite_prefix": "Ciel"},
                    target_id=char.id,
                    upload_dir=stores.layout.media_dir("sprite"),
                    voice_dir=stores.layout.media_dir("speech"),
                    model_dir=stores.layout.media_dir("models"),
                    project_root=tmp_path,
                    relocation_journal=journal,
                )

        entries = [entry.name for entry in sprite_dir.iterdir()]
        assert any(".reloc-" in name for name in entries)
        assert len(_journal_files(stores.layout.state_dir)) == 1
    finally:
        stores.close()

    restarted = build_app_stores(tmp_path, bind_globals=False)
    try:
        assert [entry.name for entry in sprite_dir.iterdir()] == ["ciel"]
        assert (sprite_dir / "ciel" / "01.png").is_file()
        assert _journal_files(restarted.layout.state_dir) == []
    finally:
        restarted.close()


def test_crash_after_db_commit_rolls_forward_remaining_dirs_and_cleans_journal(
    tmp_path: Path,
) -> None:
    sprite_dir = tmp_path / "data" / "sprite"
    speech_dir = tmp_path / "data" / "speech"
    model_dir = tmp_path / "data" / "models"
    (sprite_dir / "Ciel").mkdir(parents=True)
    (sprite_dir / "Ciel" / "01.png").write_bytes(b"PNG")
    (speech_dir / "char_1").mkdir(parents=True)
    (speech_dir / "char_1" / "01.wav").write_bytes(b"WAV")
    model_dir.mkdir(parents=True)

    stores = build_app_stores(tmp_path, bind_globals=False)
    try:
        committed_char = Character(
            id="char-fwd",
            name="希耶尔",
            color="#ffffff",
            sprite_prefix="Ciel",
            sprites=[
                Sprite(
                    path="data/sprite/Ciel/01.png",
                    voice_path="data/speech/Ciel/01.wav",
                    voice_type="fallback",
                )
            ],
        )
        stores.characters.put(committed_char.id, committed_char)

        journal = FilePrefixRelocationJournal(stores.layout.state_dir)
        plan = PrefixRelocationPlan(
            tx_id="a" * 32,
            character_id="char-fwd",
            old_prefix="char_1",
            new_prefix="Ciel",
            entries=(
                PlannedDirRename(
                    category="sprite",
                    base_dir=sprite_dir.resolve(),
                    old_dir=sprite_dir.resolve() / "char_1",
                    new_dir=sprite_dir.resolve() / "Ciel",
                ),
                PlannedDirRename(
                    category="speech",
                    base_dir=speech_dir.resolve(),
                    old_dir=speech_dir.resolve() / "char_1",
                    new_dir=speech_dir.resolve() / "Ciel",
                ),
            ),
        )
        lease = journal.begin(plan)
        lease.preserve()

        state = SimpleNamespace(stores=stores, project_root_dir=str(tmp_path))
        recovered = recover_prefix_relocations(state)
        assert recovered == 1
        assert (speech_dir / "Ciel" / "01.wav").is_file()
        assert not (speech_dir / "char_1").exists()
        assert _journal_files(stores.layout.state_dir) == []
    finally:
        stores.close()


def test_combined_name_and_prefix_edit_is_atomic_when_other_character_save_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    char_a, _ = _seed_character(tmp_path, prefix="char_1")
    char_a = char_a.model_copy(
        update={
            "relation_graph": RelationGraph(
                nodes=[RelationNode(key="希耶尔"), RelationNode(key="Bob")],
                edges=[RelationEdge(source="希耶尔", target="Bob", content="friend")],
            )
        }
    )
    char_b = Character(
        id="char-b",
        name="Bob",
        color="#ffffff",
        sprite_prefix="bob",
        relation_graph=RelationGraph(
            nodes=[RelationNode(key="Bob"), RelationNode(key="希耶尔")],
            edges=[RelationEdge(source="Bob", target="希耶尔", content="friend")],
        ),
    )

    stores = build_app_stores(tmp_path, bind_globals=False)
    try:
        stores.characters.put(char_a.id, char_a)
        stores.characters.put(char_b.id, char_b)
        target = CatalogCharacterTarget(stores.characters, uow=stores.main_db)
        journal = FilePrefixRelocationJournal(stores.layout.state_dir)

        real_put = stores.characters.put
        call_count = {"n": 0}

        def fail_on_second_put(key, item):
            call_count["n"] += 1
            if call_count["n"] == 2:
                raise sqlite3.OperationalError("simulated second-row constraint failure")
            return real_put(key, item)

        monkeypatch.setattr(stores.characters, "put", fail_on_second_put)

        with pytest.raises(sqlite3.OperationalError, match="simulated second-row"):
            save_character_patch(
                target,
                {"id": char_a.id, "name": "塞蕾斯", "sprite_prefix": "Ciel"},
                target_id=char_a.id,
                upload_dir=stores.layout.media_dir("sprite"),
                voice_dir=stores.layout.media_dir("speech"),
                model_dir=stores.layout.media_dir("models"),
                project_root=tmp_path,
                relocation_journal=journal,
            )

        # First put was rolled back by SqliteEngine.atomic(), leaving A and B intact!
        persisted_a = stores.characters.get(char_a.id)
        persisted_b = stores.characters.get(char_b.id)
        assert persisted_a.name == "希耶尔"
        assert persisted_a.sprite_prefix == "char_1"
        assert persisted_a.sprites[0].path == "data/sprite/char_1/01.png"
        assert [n.key for n in persisted_b.relation_graph.nodes] == ["Bob", "希耶尔"]

        assert (tmp_path / "data" / "sprite" / "char_1" / "01.png").is_file()
        assert (tmp_path / "data" / "speech" / "char_1" / "01.wav").is_file()
        assert not (tmp_path / "data" / "sprite" / "Ciel").exists()
        assert _journal_files(stores.layout.state_dir) == []
    finally:
        stores.close()


def test_recover_ignores_out_of_root_journal_paths(tmp_path: Path) -> None:
    state_dir = tmp_path / "data" / "state"
    jdir = state_dir / PREFIX_RELOCATION_SUBDIR
    jdir.mkdir(parents=True)
    outside = tmp_path / "outside_secret"
    outside.mkdir()
    (outside / "keep.txt").write_text("secret", encoding="utf-8")

    tx_id = "f" * 32
    forged = {
        "version": 1,
        "tx_id": tx_id,
        "character_id": "char-1",
        "old_prefix": "char_1",
        "new_prefix": "Ciel",
        "entries": [
            {
                "category": "sprite",
                "base_dir": outside.parent.as_posix(),
                "old_dir": outside.as_posix(),
                "new_dir": (tmp_path / "evil").as_posix(),
                "temp_dir": None,
                "case_only": False,
                "removed_empty_target": False,
            }
        ],
    }
    (jdir / f"{tx_id}.json").write_text(json.dumps(forged), encoding="utf-8")

    count = recover_pending_prefix_relocations(
        state_dir,
        allowed_roots={
            "sprite": tmp_path / "data" / "sprite",
            "speech": tmp_path / "data" / "speech",
            "models": tmp_path / "data" / "models",
        },
        get_character_prefix=lambda _cid: "char_1",
    )
    assert count == 0
    assert (outside / "keep.txt").read_text(encoding="utf-8") == "secret"
