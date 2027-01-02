"""The recent dialogue reader the stage director reads: the visible history as (speaker, text)."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from application.chat.history.recent_dialogue import (
    RECENT_DIALOGUE_MAX_CHARS,
    DialogueLine,
    read_recent_dialogue,
)
from application.chat.presentation.formatting import _format_dialog_html, _format_user_html

pytestmark = pytest.mark.unit


def _runtime(rows) -> SimpleNamespace:
    return SimpleNamespace(ui_update_manager=SimpleNamespace(chat_history=rows))


def _said(name: str, text: str) -> str:
    return _format_dialog_html(name, text, "#ff88aa", False)


def test_user_and_character_lines_come_back_oldest_first_without_notices_or_narration() -> None:
    rows = [
        _format_user_html("Shall we go out?"),
        _said("Ruri", "(smiles) Sure, go ahead.\nI'll stay."),
        _format_dialog_html("NARR", "The rain grows heavier.", "#ffffff", True),
        _format_dialog_html("System", "Voice failed.", "#84C2D5", True),
        _said("Kai", "Ruri: you sure?"),
    ]

    lines = read_recent_dialogue(_runtime(rows))

    assert lines == (
        DialogueLine("user", "Shall we go out?"),
        DialogueLine("Ruri", "(smiles) Sure, go ahead. I'll stay."),
        DialogueLine("Kai", "Ruri: you sure?"),
    )


def test_only_the_last_few_exchanges_are_read_and_long_lines_are_shortened() -> None:
    rows = []
    for turn in range(7):
        rows += [_format_user_html(f"question {turn}"), _said("Ruri", f"answer {turn}")]
    rows.append(_said("Ruri", "x" * 500))

    lines = read_recent_dialogue(_runtime(rows))

    assert lines[0] == DialogueLine("user", "question 3")
    assert [line.text for line in lines if line.speaker == "user"] == [f"question {n}" for n in range(3, 7)]
    assert len(lines[-1].text) == RECENT_DIALOGUE_MAX_CHARS and lines[-1].text.endswith("…")
    assert len(read_recent_dialogue(_runtime(rows), turns=99, max_lines=3)) == 3


@pytest.mark.parametrize(
    "runtime",
    [SimpleNamespace(), SimpleNamespace(ui_update_manager=MagicMock()), _runtime("not a list"), _runtime([])],
)
def test_no_readable_history_reads_as_no_dialogue(runtime) -> None:
    assert read_recent_dialogue(runtime) == ()
