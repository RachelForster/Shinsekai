"""Unit tests for background package export resilience, validation, and round-trip contracts."""

from __future__ import annotations

from pathlib import Path
import shutil
from types import SimpleNamespace
import zipfile

from PIL import Image
import pytest
import yaml

from application.backgrounds import (
    BackgroundOperation,
    BackgroundUseCase,
    parse_background_request,
)
from application.runtime.stores import AppStoresConfigBackend, build_app_stores
from config.config_manager import ConfigManager
from config.models import Background, Sprite
from core.packaging.background_package import (
    export_background_package,
    stage_background_package_import,
)
from sdk.exception import AppError


def _make_png(path: Path, color: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (32, 24), color).save(path)
    return path


def test_export_import_multi_image_bgm_and_repeated_conflict_preserves_order_and_bytes(
    tmp_path: Path,
) -> None:
    src = tmp_path / "src"
    bg_dir = src / "data" / "backgrounds" / "academy"
    bgm_dir = src / "data" / "bgm" / "academy"
    img1 = _make_png(bg_dir / "01_morning.png", "skyblue")
    img2 = _make_png(bg_dir / "02_sunset.png", "orange")
    img3 = _make_png(bg_dir / "03_night.png", "navy")
    bgm1 = bgm_dir / "01_bell.mp3"
    bgm2 = bgm_dir / "02_piano.ogg"
    bgm1.parent.mkdir(parents=True, exist_ok=True)
    bgm1.write_bytes(b"ID3-bell")
    bgm2.write_bytes(b"OggS-piano")

    bg = Background(
        name="Academy",
        sprite_prefix="academy",
        sprites=[
            Sprite(path=img1.as_posix()),
            Sprite(path=img2.as_posix()),
            Sprite(path=img3.as_posix()),
        ],
        bg_tags="场景 1：清晨\n场景 2：黄昏\n场景 3：夜晚\n",
        bgm_list=[bgm1.as_posix(), bgm2.as_posix()],
        bgm_tags="音乐 1：钟声\n音乐 2：钢琴\n",
    )

    archive = tmp_path / "Academy.bg"
    export_background_package(
        [bg],
        archive,
        background_upload_dir=src / "data" / "backgrounds",
        bgm_upload_dir=src / "data" / "bgm",
        project_root=src,
    )

    with zipfile.ZipFile(archive, "r") as zf:
        names = set(zf.namelist())
        assert "sprites/academy/01_morning.png" in names
        assert "sprites/academy/02_sunset.png" in names
        assert "sprites/academy/03_night.png" in names
        assert "bgm/academy/01_bell.mp3" in names
        assert "bgm/academy/02_piano.ogg" in names
        entries = yaml.safe_load(zf.read("background.yaml").decode("utf-8"))
        assert [s["path"] for s in entries[0]["sprites"]] == [
            "01_morning.png",
            "02_sunset.png",
            "03_night.png",
        ]
        assert entries[0]["bgm_list"] == ["01_bell.mp3", "02_piano.ogg"]

    dst = tmp_path / "dst"
    first = stage_background_package_import(
        archive,
        existing_configs=[],
        background_upload_dir=dst / "data" / "backgrounds",
        bgm_upload_dir=dst / "data" / "bgm",
    ).backgrounds[0]
    second = stage_background_package_import(
        archive,
        existing_configs=[first],
        background_upload_dir=dst / "data" / "backgrounds",
        bgm_upload_dir=dst / "data" / "bgm",
    ).backgrounds[0]

    for item in (first, second):
        assert [Path(sp.path).read_bytes() for sp in item.sprites] == [
            img1.read_bytes(),
            img2.read_bytes(),
            img3.read_bytes(),
        ]
        assert [Path(p).read_bytes() for p in item.bgm_list] == [b"ID3-bell", b"OggS-piano"]
        assert item.bg_tags == bg.bg_tags
        assert item.bgm_tags == bg.bgm_tags
    assert second.name != first.name
    assert second.sprite_prefix != first.sprite_prefix


def test_use_case_export_resolves_project_root_when_cwd_differs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    project_root = tmp_path / "app"
    other_cwd = tmp_path / "elsewhere"
    project_root.mkdir()
    other_cwd.mkdir()
    monkeypatch.chdir(other_cwd)

    stores = build_app_stores(project_root, bind_globals=False)
    try:
        cm = object.__new__(ConfigManager)
        cm._backend = AppStoresConfigBackend(stores)
        cm._config = None
        cm.reload()

        img_file = stores.layout.media_dir("backgrounds") / "garden" / "day.png"
        bgm_file = stores.layout.media_dir("bgm") / "garden" / "wind.mp3"
        _make_png(img_file, "green")
        bgm_file.parent.mkdir(parents=True, exist_ok=True)
        bgm_file.write_bytes(b"ID3-wind")

        bg = Background(
            id="bg-garden",
            name="Garden",
            sprite_prefix="garden",
            sprites=[Sprite(path="data/backgrounds/garden/day.png")],
            bgm_list=["data/bgm/garden/wind.mp3"],
        )
        stores.backgrounds.put(bg.id, bg)

        state = SimpleNamespace(
            project_root_dir=str(project_root),
            config_manager=cm,
            background_manager=SimpleNamespace(),
            stores=stores,
        )
        uc = BackgroundUseCase(state, file_access_roots=(tmp_path,))
        result = uc.execute(parse_background_request(BackgroundOperation.EXPORT, {"name": "Garden"}))

        archive = project_root / result.path
        assert archive.is_file()
        assert not (other_cwd / "output").exists()
        with zipfile.ZipFile(archive, "r") as zf:
            names = set(zf.namelist())
            assert "sprites/garden/day.png" in names
            assert "bgm/garden/wind.mp3" in names
    finally:
        stores.close()


def test_export_rescues_mismatched_prefixes_and_deduplicates_collisions(tmp_path: Path) -> None:
    src = tmp_path / "src"
    img_a = _make_png(src / "data" / "backgrounds" / "bg_1" / "a.png", "red")
    img_b = _make_png(src / "data" / "backgrounds" / "bg_2" / "a.png", "blue")
    bgm_a = src / "data" / "bgm" / "bg_1" / "theme.mp3"
    bgm_b = src / "data" / "bgm" / "bg_2" / "theme.mp3"
    bgm_a.parent.mkdir(parents=True, exist_ok=True)
    bgm_b.parent.mkdir(parents=True, exist_ok=True)
    bgm_a.write_bytes(b"BGM_A")
    bgm_b.write_bytes(b"BGM_B")

    bg = Background(
        name="Classroom",
        sprite_prefix="classroom",
        sprites=[Sprite(path=img_a.as_posix()), Sprite(path=img_b.as_posix())],
        bgm_list=[bgm_a.as_posix(), bgm_b.as_posix()],
    )
    archive = tmp_path / "Classroom.bg"
    export_background_package(
        [bg],
        archive,
        background_upload_dir=src / "data" / "backgrounds",
        bgm_upload_dir=src / "data" / "bgm",
        project_root=src,
    )

    dst = tmp_path / "dst"
    restored = stage_background_package_import(
        archive,
        existing_configs=[],
        background_upload_dir=dst / "data" / "backgrounds",
        bgm_upload_dir=dst / "data" / "bgm",
    ).backgrounds[0]

    assert [Path(sp.path).name for sp in restored.sprites] == ["a.png", "a_1.png"]
    assert Path(restored.sprites[0].path).read_bytes() == img_a.read_bytes()
    assert Path(restored.sprites[1].path).read_bytes() == img_b.read_bytes()
    assert [Path(p).name for p in restored.bgm_list] == ["theme.mp3", "theme_1.mp3"]
    assert [Path(p).read_bytes() for p in restored.bgm_list] == [b"BGM_A", b"BGM_B"]


def test_export_import_preserves_subdirectory_sprites(tmp_path: Path) -> None:
    src = tmp_path / "src"
    day = _make_png(src / "data" / "backgrounds" / "sub" / "day" / "room.png", "yellow")
    night = _make_png(src / "data" / "backgrounds" / "sub" / "night" / "room.png", "purple")

    bg = Background(
        name="Sub",
        sprite_prefix="sub",
        sprites=[Sprite(path=day.as_posix()), Sprite(path=night.as_posix())],
    )
    archive = tmp_path / "Sub.bg"
    export_background_package(
        [bg],
        archive,
        background_upload_dir=src / "data" / "backgrounds",
        bgm_upload_dir=src / "data" / "bgm",
        project_root=src,
    )

    with zipfile.ZipFile(archive, "r") as zf:
        entries = yaml.safe_load(zf.read("background.yaml").decode("utf-8"))
        assert [s["path"] for s in entries[0]["sprites"]] == ["day/room.png", "night/room.png"]

    dst = tmp_path / "dst"
    restored = stage_background_package_import(
        archive,
        existing_configs=[],
        background_upload_dir=dst / "data" / "backgrounds",
        bgm_upload_dir=dst / "data" / "bgm",
    ).backgrounds[0]
    assert Path(restored.sprites[0].path).read_bytes() == day.read_bytes()
    assert Path(restored.sprites[1].path).read_bytes() == night.read_bytes()


def test_export_rescues_moved_portable_workspace_paths_and_empty_prefix(tmp_path: Path) -> None:
    project_root = tmp_path / "new_portable"
    actual_img = _make_png(project_root / "data" / "backgrounds" / "scene" / "room.png", "cyan")

    bg = Background(
        name="Portable Scene",
        sprite_prefix="",
        sprites=[Sprite(path="D:/old_portable/data/backgrounds/scene/room.png")],
    )
    archive = tmp_path / "Portable.bg"
    export_background_package(
        [bg],
        archive,
        background_upload_dir=project_root / "data" / "backgrounds",
        bgm_upload_dir=project_root / "data" / "bgm",
        project_root=project_root,
    )

    with zipfile.ZipFile(archive, "r") as zf:
        entries = yaml.safe_load(zf.read("background.yaml").decode("utf-8"))
        prefix = entries[0]["sprite_prefix"]
        assert prefix == "Portable_Scene"
        assert f"sprites/{prefix}/room.png" in set(zf.namelist())
        assert zf.read(f"sprites/{prefix}/room.png") == actual_img.read_bytes()


def test_export_validation_errors_leave_no_partial_archive(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    project_root = tmp_path / "app"
    bg_dir = project_root / "data" / "backgrounds" / "scene"
    bgm_dir = project_root / "data" / "bgm" / "scene"
    valid_img = _make_png(bg_dir / "valid.png", "white")
    outside_file = _make_png(tmp_path / "outside" / "secret.png", "black")
    bgm_dir.mkdir(parents=True, exist_ok=True)
    archive = tmp_path / "should_not_exist.bg"

    # 1) Missing source image
    missing_img_bg = Background(
        name="Scene",
        sprite_prefix="scene",
        sprites=[Sprite(path=(bg_dir / "missing.png").as_posix())],
    )
    with pytest.raises(AppError) as exc_missing_img:
        export_background_package(
            [missing_img_bg],
            archive,
            background_upload_dir=project_root / "data" / "backgrounds",
            bgm_upload_dir=project_root / "data" / "bgm",
            project_root=project_root,
        )
    assert exc_missing_img.value.error_code == "bg_export_image_missing"
    assert exc_missing_img.value.http_status == 400
    assert not archive.exists()

    # 2) Missing source BGM
    missing_bgm_bg = Background(
        name="Scene",
        sprite_prefix="scene",
        sprites=[Sprite(path=valid_img.as_posix())],
        bgm_list=[(bgm_dir / "missing.mp3").as_posix()],
    )
    with pytest.raises(AppError) as exc_missing_bgm:
        export_background_package(
            [missing_bgm_bg],
            archive,
            background_upload_dir=project_root / "data" / "backgrounds",
            bgm_upload_dir=project_root / "data" / "bgm",
            project_root=project_root,
        )
    assert exc_missing_bgm.value.error_code == "bg_export_bgm_missing"
    assert exc_missing_bgm.value.http_status == 400
    assert not archive.exists()

    # 3) Invalid empty / control-char / URL paths
    for bad_path in ("", "bad\x00.png", "https://example.com/room.png"):
        bad_bg = Background(
            name="Scene",
            sprite_prefix="scene",
            sprites=[Sprite(path=bad_path)],
        )
        with pytest.raises(AppError) as exc_invalid:
            export_background_package(
                [bad_bg],
                archive,
                background_upload_dir=project_root / "data" / "backgrounds",
                bgm_upload_dir=project_root / "data" / "bgm",
                project_root=project_root,
            )
        assert exc_invalid.value.error_code == "bg_export_asset_invalid"
        assert exc_invalid.value.http_status == 400
        assert not archive.exists()

    # 4) Path traversal and out-of-bounds absolute file
    for escape_path in ("../secret.png", outside_file.as_posix()):
        escape_bg = Background(
            name="Scene",
            sprite_prefix="scene",
            sprites=[Sprite(path=escape_path)],
        )
        with pytest.raises(AppError) as exc_bounds:
            export_background_package(
                [escape_bg],
                archive,
                background_upload_dir=project_root / "data" / "backgrounds",
                bgm_upload_dir=project_root / "data" / "bgm",
                project_root=project_root,
            )
        assert exc_bounds.value.error_code == "bg_export_asset_out_of_bounds"
        assert exc_bounds.value.http_status == 403
        assert not archive.exists()

    # 5) Invalid sprite_prefix
    bad_prefix_bg = Background(
        name="Scene",
        sprite_prefix="../evil",
        sprites=[Sprite(path=valid_img.as_posix())],
    )
    with pytest.raises(AppError) as exc_prefix:
        export_background_package(
            [bad_prefix_bg],
            archive,
            background_upload_dir=project_root / "data" / "backgrounds",
            bgm_upload_dir=project_root / "data" / "bgm",
            project_root=project_root,
        )
    assert exc_prefix.value.error_code == "bg_export_invalid_prefix"
    assert exc_prefix.value.http_status == 400
    assert not archive.exists()

    # 6) Copy failure (OSError during copy2)
    def _fail_copy2(*_args, **_kwargs):
        raise OSError("disk read error")

    monkeypatch.setattr(shutil, "copy2", _fail_copy2)
    valid_bg = Background(
        name="Scene",
        sprite_prefix="scene",
        sprites=[Sprite(path=valid_img.as_posix())],
    )
    with pytest.raises(AppError) as exc_copy:
        export_background_package(
            [valid_bg],
            archive,
            background_upload_dir=project_root / "data" / "backgrounds",
            bgm_upload_dir=project_root / "data" / "bgm",
            project_root=project_root,
        )
    assert exc_copy.value.error_code == "bg_export_copy_failed"
    assert exc_copy.value.http_status == 500
    assert not archive.exists()


def test_export_decoupled_data_root_resolves_relative_media_paths(tmp_path: Path) -> None:
    project_root = tmp_path / "app_install"
    project_root.mkdir(parents=True)

    # Case 1: decoupled data_root (e.g. Tauri desktop AppLocalData/data/{backgrounds,bgm})
    data_root = tmp_path / "local_data"
    bg_dir = data_root / "data" / "backgrounds" / "academy"
    bgm_dir = data_root / "data" / "bgm" / "academy"
    _make_png(bg_dir / "day.png", "#123456")
    bgm_dir.mkdir(parents=True, exist_ok=True)
    (bgm_dir / "theme.mp3").write_bytes(b"ID3decoupled")

    archive_1 = tmp_path / "decoupled_data.bg"
    export_background_package(
        [
            Background(
                name="Academy",
                sprite_prefix="academy",
                sprites=[Sprite(path="data/backgrounds/academy/day.png")],
                bgm_list=["data/bgm/academy/theme.mp3"],
            )
        ],
        archive_1,
        background_upload_dir=data_root / "data" / "backgrounds",
        bgm_upload_dir=data_root / "data" / "bgm",
        project_root=project_root,
    )
    with zipfile.ZipFile(archive_1, "r") as zf:
        names = set(zf.namelist())
        assert "sprites/academy/day.png" in names
        assert "bgm/academy/theme.mp3" in names

    # Case 2: custom media directories whose parent is not named "data"
    custom_bg_dir = tmp_path / "custom_storage" / "bg_media"
    custom_bgm_dir = tmp_path / "custom_storage" / "bgm_media"
    _make_png(custom_bg_dir / "academy" / "night.png", "#654321")
    (custom_bgm_dir / "academy").mkdir(parents=True, exist_ok=True)
    (custom_bgm_dir / "academy" / "night.mp3").write_bytes(b"ID3custom")

    archive_2 = tmp_path / "custom_dirs.bg"
    export_background_package(
        [
            Background(
                name="AcademyNight",
                sprite_prefix="academy",
                sprites=[Sprite(path="data/backgrounds/academy/night.png")],
                bgm_list=["data/bgm/academy/night.mp3"],
            )
        ],
        archive_2,
        background_upload_dir=custom_bg_dir,
        bgm_upload_dir=custom_bgm_dir,
        project_root=project_root,
    )
    with zipfile.ZipFile(archive_2, "r") as zf:
        names = set(zf.namelist())
        assert "sprites/academy/night.png" in names
        assert "bgm/academy/night.mp3" in names

