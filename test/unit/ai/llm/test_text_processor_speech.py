"""Bracketed stage notes are cut from the text a voice reads; the words around them are kept."""

from __future__ import annotations

import pytest

from ai.llm.text_processor import TextProcessor

pytestmark = pytest.mark.unit


@pytest.mark.parametrize(
    "line, spoken",
    [
        ("（轻轻笑了笑）我把图（181.3KB）发给你了。", "我把图发给你了。"),
        ("早（笑）今天也（伸懒腰）加油。", "早今天也加油。"),
        ("（叹气）好吧。", "好吧。"),
    ],
)
def test_words_between_two_brackets_are_spoken(line, spoken):
    assert TextProcessor().remove_parentheses(line) == spoken
