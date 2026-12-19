"""Tests for the legacy ``tools.file_util`` package facade."""

from __future__ import annotations

import zipfile

import yaml

from tools import file_util


def test_import_character_stages_the_yaml_temp_file_next_to_its_target(tmp_path, monkeypatch) -> None:
    unrelated_config_dir = tmp_path / "unrelated" / "config"
    target = tmp_path / "elsewhere" / "characters.yaml"
    for name, value in {
        "SPRITE_DIR": tmp_path / "sprite",
        "SPEECH_DIR": tmp_path / "speech",
        "MODEL_DIR": tmp_path / "models",
        "CONFIG_DIR": unrelated_config_dir,
        "CHARACTERS_CONFIG_PATH": target,
    }.items():
        monkeypatch.setattr(file_util, name, value)
    package = tmp_path / "mio.cha"
    with zipfile.ZipFile(package, "w") as archive:
        archive.writestr("character.yaml", "- name: Mio\n  color: '#ffffff'\n  sprite_prefix: mio\n")

    imported = file_util.import_character(str(package))

    assert [config.name for config in imported] == ["Mio"]
    assert [entry["name"] for entry in yaml.safe_load(target.read_text(encoding="utf-8"))] == ["Mio"]
    assert sorted(path.name for path in target.parent.iterdir()) == ["characters.yaml"]
    assert not unrelated_config_dir.exists()
