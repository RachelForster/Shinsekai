"""Near-name matching of model-written outfit names against real sprite groups."""

from __future__ import annotations

import pytest

from config.sprites.group_match import match_sprite_group_name

WARDROBE = ["默认", "居家毛衣", "睡裙", "雨衣", "校服", "女仆装", "冬装", "Q版"]


@pytest.mark.parametrize(
    ("requested", "expected"),
    [
        ("睡裙", "睡裙"),
        ("「睡裙」", "睡裙"),
        ("q版", "Q版"),
        ("毛衣", "居家毛衣"),
        ("女仆", "女仆装"),
        ("默认服装", "默认"),
        ("睡衣", "睡裙"),
        ("冬日星雪披肩", "冬装"),
    ],
)
def test_exact_and_near_names_find_the_one_group_they_mean(requested, expected):
    assert match_sprite_group_name(requested, WARDROBE) == expected


@pytest.mark.parametrize("requested", ["", "   ", "泳装", "衣", "装", "swimsuit"])
def test_unclear_or_unknown_names_match_nothing(requested):
    assert match_sprite_group_name(requested, WARDROBE) is None


def test_latin_names_match_by_containment_only():
    groups = ["Default", "Pajama", "Uniform"]
    assert match_sprite_group_name("pajamas", groups) == "Pajama"
    assert match_sprite_group_name("school uniform", groups) == "Uniform"
    assert match_sprite_group_name("pants", groups) is None
