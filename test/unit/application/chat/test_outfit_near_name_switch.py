"""A streamed outfit switch still lands when the model uses an older name of a renamed group."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

from application.chat.capabilities.outfit import OutfitRuntimeController
from config.models import Character, Sprite


def _character(tmp_path: Path) -> Character:
    base = tmp_path / "sprites"
    base.mkdir(parents=True, exist_ok=True)
    sprites = []
    for name, group in (("default", None), ("sweater", "居家毛衣"), ("pajama", "睡裙"), ("lounge", "内衣")):
        path = base / f"{name}.png"
        path.write_bytes(name.encode())
        sprites.append(Sprite(path=path, group=group) if group else Sprite(path=path))
    return Character(
        name="Gemini",
        color="#8a7cf0",
        sprite_prefix="gemini",
        sprites=sprites,
        sprite_groups=["默认", "居家毛衣", "睡裙", "内衣"],
        default_sprite_group="默认",
    )


def _controller(char: Character) -> OutfitRuntimeController:
    cfg = SimpleNamespace(
        config=SimpleNamespace(characters=[char]),
        get_character_by_name=lambda name: char if name == char.name else None,
    )
    controller = OutfitRuntimeController()
    controller.initialize(cfg, character_names=[char.name])
    return controller


def test_older_outfit_names_switch_to_the_renamed_group(tmp_path):
    char = _character(tmp_path)
    controller = _controller(char)

    assert controller.apply_streamed_outfit_switch(char, "睡衣") == (True, "睡裙")
    assert controller.apply_streamed_outfit_switch(char, "毛衣") == (True, "居家毛衣")
    assert controller.active_group_for(char) == "居家毛衣"


def test_unclear_outfit_names_keep_the_current_group(tmp_path):
    char = _character(tmp_path)
    controller = _controller(char)

    assert controller.apply_streamed_outfit_switch(char, "泳装") == (False, "默认")
    assert controller.active_group_for(char) == "默认"
