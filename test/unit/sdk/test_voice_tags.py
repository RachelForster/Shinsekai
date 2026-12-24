"""Tests for sdk.host.voice_tags inline tone tag parsing and trigger normalization."""

from __future__ import annotations

import pytest

from sdk.host.voice_tags import (
    dedupe_voice_trigger_tag,
    extract_leading_voice_tone_tag,
    normalize_voice_trigger_tag,
    split_voice_tone_segments,
    strip_voice_tone_tags,
)


def test_normalize_voice_trigger_tag_strict_and_coerced() -> None:
    assert normalize_voice_trigger_tag("") == ""
    assert normalize_voice_trigger_tag("   ") == ""
    assert normalize_voice_trigger_tag("{Happy_Soft-1}") == "happy_soft-1"
    assert normalize_voice_trigger_tag("gentle") == "gentle"

    with pytest.raises(ValueError):
        normalize_voice_trigger_tag("123bad")
    with pytest.raises(ValueError):
        normalize_voice_trigger_tag("happy soft")
    with pytest.raises(ValueError):
        normalize_voice_trigger_tag("开心")

    assert normalize_voice_trigger_tag("  ", coerce=True) == ""
    assert normalize_voice_trigger_tag("Soft Teasing!", coerce=True) == "soft_teasing"
    assert normalize_voice_trigger_tag("123 angry", coerce=True) == "tone_123_angry"
    assert normalize_voice_trigger_tag("开心!!!", coerce=True) == ""
    long_tag = normalize_voice_trigger_tag("a" * 60, coerce=True)
    assert len(long_tag) == 48

    for reserved in ("default", "RESET", "{none}"):
        with pytest.raises(ValueError, match="Reserved"):
            normalize_voice_trigger_tag(reserved)
        coerced = normalize_voice_trigger_tag(reserved, coerce=True)
        assert coerced.startswith("tone_")


def test_dedupe_voice_trigger_tag() -> None:
    used = {"happy", "happy_2"}
    assert dedupe_voice_trigger_tag("gentle", used) == "gentle"
    assert dedupe_voice_trigger_tag("happy", used) == "happy_3"
    assert dedupe_voice_trigger_tag("???", set()) == "tone"
    assert dedupe_voice_trigger_tag("default", set()) == "tone_default"
    assert dedupe_voice_trigger_tag("reset", {"tone_reset"}) == "tone_reset_2"


def test_split_voice_tone_segments() -> None:
    assert split_voice_tone_segments("") == []
    assert split_voice_tone_segments("  \n ") == []
    assert split_voice_tone_segments("Hello there.") == [(None, "Hello there.")]
    assert split_voice_tone_segments(
        "先说一句。{happy}太好了！{gentle}慢慢来。"
    ) == [
        (None, "先说一句。"),
        ("happy", "太好了！"),
        ("gentle", "慢慢来。"),
    ]
    assert split_voice_tone_segments("{Happy}Yay! {}Back to normal.") == [
        ("happy", "Yay!"),
        (None, "Back to normal."),
    ]
    assert split_voice_tone_segments("{a}{b}Only B applies.{default}Done.") == [
        ("b", "Only B applies."),
        (None, "Done."),
    ]
    assert split_voice_tone_segments("{a}First. {a}Second.") == [
        ("a", "First. Second."),
    ]
    assert split_voice_tone_segments(
        "本来不想去的，{happy}不过既然你这么说！"
    ) == [
        (None, "本来不想去的，"),
        ("happy", "不过既然你这么说！"),
    ]
    assert split_voice_tone_segments(
        "I tried to stay calm, {angry}then I snapped."
    ) == [
        (None, "I tried to stay calm,"),
        ("angry", "then I snapped."),
    ]
    assert split_voice_tone_segments("{happy}第一句。{happy}第二句。") == [
        ("happy", "第一句。第二句。"),
    ]


def test_extract_leading_voice_tone_tag() -> None:
    assert extract_leading_voice_tone_tag("Hello") is None
    assert extract_leading_voice_tone_tag("  {Happy}Hello") == "happy"
    assert extract_leading_voice_tone_tag("{happy}{gentle}Hello") == "gentle"
    assert extract_leading_voice_tone_tag("{happy}{}Hello") is None
    assert extract_leading_voice_tone_tag("{中文}Hello") is None


def test_strip_voice_tone_tags_preserves_newlines_and_non_tag_braces() -> None:
    assert strip_voice_tone_tags("") == ""
    assert (
        strip_voice_tone_tags("先说一句。{happy} 太好了！\n{default}我们走吧。")
        == "先说一句。太好了！\n我们走吧。"
    )
    assert (
        strip_voice_tone_tags("Hello {soft_laugh} world! {123} {中文}")
        == "Hello world! {123} {中文}"
    )
    assert (
        strip_voice_tone_tags("本来不想去的……{happy} 不过既然你这么说！")
        == "本来不想去的……不过既然你这么说！"
    )
    assert strip_voice_tone_tags("我其实 {happy} 很开心！") == "我其实很开心！"
    assert strip_voice_tone_tags("Hello {happy} {sad} world!") == "Hello world!"
    assert strip_voice_tone_tags("Wait, {happy} really?") == "Wait, really?"
    assert strip_voice_tone_tags("Good morning! {}See you.") == "Good morning! See you."
    assert strip_voice_tone_tags("Hello {happy}!") == "Hello!"
