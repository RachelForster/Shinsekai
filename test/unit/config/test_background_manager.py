from types import SimpleNamespace

import pytest

from config.background_ops.manager import BackgroundManager
from config.models import Background


class FakeConfigManager:
    def __init__(self, backgrounds):
        self.config = SimpleNamespace(background_list=backgrounds)
        self.save_count = 0

    def get_background_by_name(self, name):
        return next((background for background in self.config.background_list if background.name == name), None)

    def save_background_config(self):
        self.save_count += 1


def build_manager(backgrounds):
    manager = BackgroundManager.__new__(BackgroundManager)
    manager._config_manager = FakeConfigManager(backgrounds)
    return manager


def new_files(folder, *names):
    for name in names:
        (folder / name).write_bytes(b"new")
    return [SimpleNamespace(name=str(folder / name)) for name in names]


def test_upload_mixed_image_and_mp4_backgrounds_preserves_bytes_and_tag_order(tmp_path, monkeypatch):
    from pathlib import Path

    monkeypatch.setattr("config.background_ops.manager.BACKGROUND_UPLOAD_DIR", str(tmp_path / "uploaded"))
    sources = []
    for name in ("day.png", "rain.mp4", "night.gif"):
        source = tmp_path / name
        source.write_bytes(name.encode())
        sources.append(SimpleNamespace(name=str(source)))
    background = Background(name="School", sprite_prefix="school")
    manager = build_manager([background])

    _message, paths, tags = manager.upload_sprites("School", sources, "")

    assert [Path(path).name for path in paths] == ["day.png", "rain.mp4", "night.gif"]
    assert [Path(path).read_bytes() for path in paths] == [b"day.png", b"rain.mp4", b"night.gif"]
    assert tags == "场景 1：\n场景 2：\n场景 3：\n"
    assert background.model_dump(mode="json")["sprites"][1]["path"] == paths[1]
    assert manager._config_manager.save_count == 1


def test_add_background_updates_existing_tags():
    background = Background(name="School", sprite_prefix="school", bg_tags="Scene 1: old\n", bgm_tags="Music 1: old\n")
    manager = build_manager([background])

    manager.add_background(
        "School",
        "school",
        edit_as_name="School",
        bg_tags="Scene 1: classroom\n",
        bgm_tags="Music 1: calm\n",
    )

    assert background.bg_tags == "Scene 1: classroom\n"
    assert background.bgm_tags == "Music 1: calm\n"
    assert manager._config_manager.save_count == 1


def test_add_background_creates_when_edit_target_is_missing():
    manager = build_manager([])

    manager.add_background(
        "City",
        "city",
        edit_as_name="Missing",
        bg_tags="Scene 1: street\n",
        bgm_tags="Music 1: traffic\n",
    )

    assert len(manager._config_manager.config.background_list) == 1
    assert manager._config_manager.config.background_list[0].name == "City"
    assert manager._config_manager.config.background_list[0].bg_tags == "Scene 1: street\n"
    assert manager._config_manager.config.background_list[0].bgm_tags == "Music 1: traffic\n"
    assert manager._config_manager.save_count == 1


def test_background_creation_allocates_unique_prefixes_and_protects_shared_legacy_dirs(tmp_path):
    from config.models import Sprite

    manager = build_manager([])
    first, _, _ = manager.save_background_patch({"name": "樱花教室", "sprite_prefix": "temp"})
    second, _, _ = manager.save_background_patch({"name": "深夜卧室", "sprite_prefix": "temp"})
    assert first.sprite_prefix == "temp"
    assert second.sprite_prefix == "bg_1"

    import pytest
    from config.background_ops import BackgroundProfileError

    with pytest.raises(BackgroundProfileError):
        manager.save_background_patch(
            {"id": second.id, "name": "深夜卧室", "sprite_prefix": "temp"},
            target_id=second.id,
        )

    upload_root = tmp_path / "backgrounds"
    bgm_root = tmp_path / "bgm"
    shared_img_dir = upload_root / "legacy_shared"
    shared_img_dir.mkdir(parents=True)
    img_a = shared_img_dir / "a.png"
    img_b = shared_img_dir / "b.png"
    img_a.write_bytes(b"a")
    img_b.write_bytes(b"b")

    legacy_a = Background(name="旧背景A", sprite_prefix="legacy_shared", sprites=[Sprite(path=str(img_a))])
    legacy_b = Background(name="旧背景B", sprite_prefix="legacy_shared", sprites=[Sprite(path=str(img_b))])
    legacy_mgr = build_manager([legacy_a, legacy_b])

    from config.background_ops import ConfigManagerBackgroundTarget, delete_background_and_assets

    delete_background_and_assets(
        ConfigManagerBackgroundTarget(legacy_mgr._config_manager),
        "旧背景A",
        upload_dir=upload_root,
        bgm_dir=bgm_root,
    )
    assert not img_a.exists()
    assert img_b.exists()


def test_a_background_whose_files_are_in_use_still_counts_as_deleted(tmp_path, monkeypatch):
    from config.background_ops import ConfigManagerBackgroundTarget, delete_background_and_assets

    folder = tmp_path / "backgrounds" / "school"
    folder.mkdir(parents=True)
    manager = build_manager([Background(name="School", sprite_prefix="school")])

    def in_use(_path):
        raise PermissionError("in use")

    monkeypatch.setattr("config.background_ops.profile.shutil.rmtree", in_use)
    _message, names = delete_background_and_assets(
        ConfigManagerBackgroundTarget(manager._config_manager),
        "School",
        upload_dir=tmp_path / "backgrounds",
        bgm_dir=tmp_path / "bgm",
    )

    assert names == []
    assert manager._config_manager.config.background_list == []


@pytest.mark.parametrize(
    ("tags", "expected"),
    [
        ("场景 1：street\n场景 2：海边：夜晚\n场景 3：time 10:30\n", "场景 1：海边：夜晚\n场景 2：time 10:30\n"),
        ("street\nroof\nharbour", "场景 1：roof\n场景 2：harbour\n"),
    ],
)
def test_deleting_an_image_keeps_the_whole_tag_of_the_others(tags, expected):
    background = Background(
        name="School", sprite_prefix="school", sprites=[{"path": f"{n}.png"} for n in "abc"], bg_tags=tags
    )
    manager = build_manager([background])

    _message, paths, returned = manager.delete_single_sprite("School", 0)

    assert paths == ["b.png", "c.png"]
    assert returned == expected
    assert background.bg_tags == expected


@pytest.mark.parametrize(
    ("tags", "expected"),
    [
        ("音乐 1：calm\n音乐 2：风格：爵士\n", "音乐 1：风格：爵士\n"),
        ("calm\nlow", "音乐 1：low\n"),
    ],
)
def test_deleting_a_track_keeps_the_whole_tag_of_the_others(tags, expected):
    background = Background(name="School", sprite_prefix="school", bgm_list=["a.mp3", "b.mp3"], bgm_tags=tags)
    manager = build_manager([background])

    _message, tracks, returned = manager.delete_single_bgm("School", 0)

    assert tracks == ["b.mp3"]
    assert returned == expected
    assert background.bgm_tags == expected


@pytest.mark.parametrize("tags", ["室内、夜晚", "场景 1：室内、夜晚", "场景 1：室内、夜晚\n"])
def test_adding_images_keeps_a_tag_that_does_not_end_with_a_line_break(tags, tmp_path, monkeypatch):
    monkeypatch.setattr("config.background_ops.manager.BACKGROUND_UPLOAD_DIR", str(tmp_path / "uploaded"))
    background = Background(name="School", sprite_prefix="school", sprites=[{"path": "a.png"}], bg_tags=tags)
    manager = build_manager([background])

    _message, paths, returned = manager.upload_sprites("School", new_files(tmp_path, "b.png", "c.png"), "")

    assert len(paths) == 3
    assert returned == "场景 1：室内、夜晚\n场景 2：\n场景 3：\n"
    assert background.bg_tags == returned


@pytest.mark.parametrize(
    ("stored", "sent", "expected"),
    [
        ("安静", None, "音乐 1：安静\n音乐 2：\n"),
        ("音乐 1：安静\n", "音乐 1：风格：爵士", "音乐 1：风格：爵士\n音乐 2：\n"),
    ],
)
def test_adding_a_track_keeps_a_tag_that_does_not_end_with_a_line_break(stored, sent, expected, tmp_path):
    from config.background_ops import ConfigManagerBackgroundTarget, upload_background_bgms

    background = Background(name="School", sprite_prefix="school", bgm_list=["a.mp3"], bgm_tags=stored)
    manager = build_manager([background])

    _message, tracks, returned = upload_background_bgms(
        ConfigManagerBackgroundTarget(manager._config_manager),
        "School",
        new_files(tmp_path, "b.mp3"),
        bgm_dir=tmp_path / "bgm",
        bgm_tags=sent,
    )

    assert len(tracks) == 2
    assert returned == expected
    assert background.bgm_tags == expected
