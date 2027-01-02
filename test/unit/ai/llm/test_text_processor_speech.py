"""Bracketed stage notes and machine IDs are cut from the text a voice reads."""

from __future__ import annotations

import pytest

from ai.llm.text_processor import TextProcessor

pytestmark = pytest.mark.unit

_TASK_ID = "at_59a99daf261b4b839ee89556c2762d3b"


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


@pytest.mark.parametrize(
    "line, spoken",
    [
        (f"唔，后台任务 `{_TASK_ID}` 已经开始了。", "唔，后台任务  已经开始了。"),
        (f"Task {_TASK_ID} is done.", "Task  is done."),
        (f"（无奈地汇报）问题 aq_{'0' * 32} 等你回答。", "问题  等你回答。"),
    ],
)
def test_machine_ids_are_not_read_aloud(line, spoken):
    assert TextProcessor().remove_parentheses(line) == spoken


@pytest.mark.parametrize(
    "line",
    [
        "the file my_notes_2024 is here",
        "hash deadbeef is short",
        "snake_case_word and at_home stay",
    ],
)
def test_ordinary_words_are_kept(line):
    assert TextProcessor().remove_parentheses(line) == line
