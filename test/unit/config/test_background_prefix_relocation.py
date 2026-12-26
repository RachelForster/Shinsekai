"""Unit tests for background directory relocation, export consistency, and crash recovery."""

from __future__ import annotations

import os
from pathlib import Path
from types import SimpleNamespace
import zipfile

from PIL import Image
import pytest

from application.backgrounds import (
    BackgroundOperation,
    BackgroundUseCase,
    parse_background_request,
)
from application.runtime.stores import AppStoresConfigBackend, build_app_stores
from config.background_ops import BackgroundProfileError, save_background_patch
from config.config_manager import ConfigManager
from config.models import Background, Sprite


def _make_png(path: Path, color: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (24, 24), color).save(path)
    return path


def _journal_files(state_dir: Path) -> list[Path]:
    jdir = state_dir / "prefix_relocations"
    if not jdir.is_dir():
        return []
    return [p for p in jdir.iterdir() if p.suffix == ".json"]


def test_edit_prefix_relocates_dirs_and_export_includes_all_assets(tmp_path: Path) -> None:
    stores = build_app_stores(tmp_path, bind_globals=False)
    try:
        cm = object.__new__(ConfigManager)
        cm._backend = AppStoresConfigBackend(stores)
        cm._config = None
        cm.reload()

        old_img = _make_png(stores.layout.media_dir("backgrounds") / "school" / "day.png", "blue")
        old_bgm = stores.layout.media_dir("bgm") / "school" / "bell.mp3"
        old_bgm.parent.mkdir(parents=True, exist_ok=True)
        old_bgm.write_bytes(b"ID3-bell")

        bg = Background(
            id="bg-school",
            name="School",
            sprite_prefix="school",
            sprites=[Sprite(path="data/backgrounds/school/day.png")],
            bgm_list=[old_bgm.as_posix()],
        )
        stores.backgrounds.put(bg.id, bg)

        state = SimpleNamespace(
            project_root_dir=str(tmp_path),
            config_manager=cm,
            background_manager=SimpleNamespace(),
            stores=stores,
        )
        uc = BackgroundUseCase(state, file_access_roots=(tmp_path,))
        saved = uc.execute(
            parse_background_request(
                BackgroundOperation.SAVE,
                {
                    "id": bg.id,
                    "originalName": "School",
                    "background": {"id": bg.id, "name": "School", "sprite_prefix": "academy"},
                },
            )
        )

        assert saved["sprite_prefix"] == "academy"
        assert saved["sprites"][0]["path"] == "data/backgrounds/academy/day.png"
        assert saved["bgm_list"] == [(stores.layout.media_dir("bgm") / "academy" / "bell.mp3").as_posix()]
        assert not old_img.exists()
        assert not old_bgm.exists()
        assert (stores.layout.media_dir("backgrounds") / "academy" / "day.png").is_file()
        assert (stores.layout.media_dir("bgm") / "academy" / "bell.mp3").is_file()

        result = uc.execute(parse_background_request(BackgroundOperation.EXPORT, {"name": "School"}))
        archive = tmp_path / result.path
        assert archive.is_file()
        with zipfile.ZipFile(archive, "r") as zf:
            names = set(zf.namelist())
            assert "sprites/academy/day.png" in names
            assert "bgm/academy/bell.mp3" in names
    finally:
        stores.close()


def test_case_only_prefix_rename_works_and_collision_rolls_back_cleanly(tmp_path: Path) -> None:
    stores = build_app_stores(tmp_path, bind_globals=False)
    try:
        cm = object.__new__(ConfigManager)
        cm._backend = AppStoresConfigBackend(stores)
        cm._config = None
        cm.reload()

        img = _make_png(stores.layout.media_dir("backgrounds") / "school" / "room.png", "green")
        bg = Background(
            id="bg-school",
            name="School",
            sprite_prefix="school",
            sprites=[Sprite(path=img.as_posix())],
        )
        stores.backgrounds.put(bg.id, bg)
        state = SimpleNamespace(
            project_root_dir=str(tmp_path),
            config_manager=cm,
            background_manager=SimpleNamespace(),
            stores=stores,
        )
        uc = BackgroundUseCase(state, file_access_roots=(tmp_path,))

        # Case-only rename: school -> School
        renamed = uc.execute(
            parse_background_request(
                BackgroundOperation.SAVE,
                {
                    "id": bg.id,
                    "originalName": "School",
                    "background": {"id": bg.id, "name": "School", "sprite_prefix": "School"},
                },
            )
        )
        assert renamed["sprite_prefix"] == "School"
        assert "School" in [p.name for p in stores.layout.media_dir("backgrounds").iterdir()]
        assert Path(renamed["sprites"][0]["path"]).is_file()

        # Non-empty collision dir rejects rename cleanly
        occupied = stores.layout.media_dir("backgrounds") / "occupied"
        _make_png(occupied / "existing.png", "red")
        with pytest.raises(RuntimeError):
            uc.execute(
                parse_background_request(
                    BackgroundOperation.SAVE,
                    {
                        "id": bg.id,
                        "originalName": "School",
                        "background": {"id": bg.id, "name": "School", "sprite_prefix": "occupied"},
                    },
                )
            )
        assert stores.backgrounds.get(bg.id).sprite_prefix == "School"
        assert (stores.layout.media_dir("backgrounds") / "School" / "room.png").is_file()
    finally:
        stores.close()


def test_db_failure_rolls_back_background_directories_and_crash_recovery_converges(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    stores = build_app_stores(tmp_path, bind_globals=False)
    try:
        img = _make_png(stores.layout.media_dir("backgrounds") / "old_bg" / "scene.png", "orange")
        bgm = stores.layout.media_dir("bgm") / "old_bg" / "bgm.mp3"
        bgm.parent.mkdir(parents=True, exist_ok=True)
        bgm.write_bytes(b"ID3")
        bg = Background(
            id="bg-1",
            name="Scene",
            sprite_prefix="old_bg",
            sprites=[Sprite(path=f"data/backgrounds/old_bg/scene.png")],
            bgm_list=[f"data/bgm/old_bg/bgm.mp3"],
        )
        stores.backgrounds.put(bg.id, bg)

        class _FailingTarget:
            def get_by_id(self, bg_id: str):
                return stores.backgrounds.get(bg_id)

            def get_by_name(self, name: str):
                return stores.backgrounds.get_by_name(name)

            def list_all(self):
                return list(stores.backgrounds.list_all())

            def save_background(self, _background: Background) -> None:
                raise OSError("simulated db failure")

            def delete_background_record(self, _background: Background) -> bool:
                return False

        with pytest.raises(OSError, match="simulated db failure"):
            save_background_patch(
                _FailingTarget(),
                {"id": bg.id, "name": "Scene", "sprite_prefix": "new_bg"},
                target_id=bg.id,
                upload_dir=stores.layout.media_dir("backgrounds"),
                bgm_dir=stores.layout.media_dir("bgm"),
                project_root=tmp_path,
            )
        assert img.is_file()
        assert bgm.is_file()
        assert not (stores.layout.media_dir("backgrounds") / "new_bg").exists()
        assert not (stores.layout.media_dir("bgm") / "new_bg").exists()
    finally:
        stores.close()

    # Now simulate crash mid-rename with journal and verify startup recovery rolls back
    from core.storage.prefix_relocation_journal import FilePrefixRelocationJournal

    stores2 = build_app_stores(tmp_path, bind_globals=False)
    try:
        class _CatalogTarget:
            def get_by_id(self, bg_id: str):
                return stores2.backgrounds.get(bg_id)

            def get_by_name(self, name: str):
                return stores2.backgrounds.get_by_name(name)

            def list_all(self):
                return list(stores2.backgrounds.list_all())

            def save_background(self, background: Background) -> None:
                stores2.backgrounds.put(background.id, background)

            def delete_background_record(self, background: Background) -> bool:
                return bool(stores2.backgrounds.delete(background.id))

        real_rename = os.rename
        calls = {"count": 0}

        def _crash_on_second(src, dst):
            calls["count"] += 1
            if calls["count"] == 2:
                raise KeyboardInterrupt("simulated crash")
            return real_rename(src, dst)

        monkeypatch.setattr("config.character_ops.prefix_relocation.os.rename", _crash_on_second)
        journal = FilePrefixRelocationJournal(stores2.layout.state_dir)
        with pytest.raises(KeyboardInterrupt):
            save_background_patch(
                _CatalogTarget(),
                {"id": "bg-1", "name": "Scene", "sprite_prefix": "crashed_bg"},
                target_id="bg-1",
                upload_dir=stores2.layout.media_dir("backgrounds"),
                bgm_dir=stores2.layout.media_dir("bgm"),
                project_root=tmp_path,
                relocation_journal=journal,
            )
        assert (stores2.layout.media_dir("backgrounds") / "crashed_bg" / "scene.png").is_file()
        assert (stores2.layout.media_dir("bgm") / "old_bg" / "bgm.mp3").is_file()
        assert len(_journal_files(stores2.layout.state_dir)) == 1
    finally:
        monkeypatch.undo()
        stores2.close()

    restarted = build_app_stores(tmp_path, bind_globals=False)
    try:
        assert (restarted.layout.media_dir("backgrounds") / "old_bg" / "scene.png").is_file()
        assert (restarted.layout.media_dir("bgm") / "old_bg" / "bgm.mp3").is_file()
        assert not (restarted.layout.media_dir("backgrounds") / "crashed_bg").exists()
        assert restarted.backgrounds.get("bg-1").sprite_prefix == "old_bg"
        assert _journal_files(restarted.layout.state_dir) == []
    finally:
        restarted.close()


def test_legacy_shared_prefix_edit_preserves_sibling_files_and_exports_both(tmp_path: Path) -> None:
    stores = build_app_stores(tmp_path, bind_globals=False)
    try:
        cm = object.__new__(ConfigManager)
        cm._backend = AppStoresConfigBackend(stores)
        cm._config = None
        cm.reload()

        img_a = _make_png(stores.layout.media_dir("backgrounds") / "shared" / "a.png", "red")
        img_b = _make_png(stores.layout.media_dir("backgrounds") / "shared" / "b.png", "blue")
        bg_a = Background(id="bg-a", name="BgA", sprite_prefix="shared", sprites=[Sprite(path=img_a.as_posix())])
        bg_b = Background(id="bg-b", name="BgB", sprite_prefix="shared", sprites=[Sprite(path=img_b.as_posix())])
        stores.backgrounds.put(bg_a.id, bg_a)
        stores.backgrounds.put(bg_b.id, bg_b)

        state = SimpleNamespace(
            project_root_dir=str(tmp_path),
            config_manager=cm,
            background_manager=SimpleNamespace(),
            stores=stores,
        )
        uc = BackgroundUseCase(state, file_access_roots=(tmp_path,))
        saved_a = uc.execute(
            parse_background_request(
                BackgroundOperation.SAVE,
                {
                    "id": bg_a.id,
                    "originalName": "BgA",
                    "background": {"id": bg_a.id, "name": "BgA", "sprite_prefix": "unique_a"},
                },
            )
        )
        assert saved_a["sprite_prefix"] == "unique_a"
        assert img_a.is_file()
        assert img_b.is_file()

        res_a = uc.execute(parse_background_request(BackgroundOperation.EXPORT, {"name": "BgA"}))
        res_b = uc.execute(parse_background_request(BackgroundOperation.EXPORT, {"name": "BgB"}))
        with zipfile.ZipFile(tmp_path / res_a.path, "r") as zf_a:
            assert "sprites/unique_a/a.png" in set(zf_a.namelist())
        with zipfile.ZipFile(tmp_path / res_b.path, "r") as zf_b:
            assert "sprites/shared/b.png" in set(zf_b.namelist())
    finally:
        stores.close()
