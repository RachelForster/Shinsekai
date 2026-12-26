"""The director's request is put together from prompt parts: rules, answer fields and material."""

from __future__ import annotations

import json

import pytest

from ai.llm.template.session import (
    DirectorAnswerField,
    DirectorMaterial,
    DirectorRule,
    render_stage_cues_prompts,
)

pytestmark = pytest.mark.unit

CONTEXT = DirectorRule("context_rule", "session.stage_cues_context_rule", 55)


def _render(*parts: object, locale: str = "en") -> tuple[str, str]:
    return render_stage_cues_prompts(
        character_name="Ruri", line="(sighs) Late.", speech="Late.", parts=parts, locale=locale  # type: ignore[arg-type]
    )


def test_a_rule_two_parts_share_is_said_once() -> None:
    twice, _user = _render(CONTEXT, CONTEXT)
    once, _user = _render(CONTEXT)

    assert twice == once


def test_answer_fields_are_listed_by_priority_and_the_shape_comes_last() -> None:
    system, _user = _render(
        DirectorAnswerField("sprite", 52),
        DirectorAnswerField("voice_text", 20, lambda tr: "copied text"),
        DirectorAnswerField("motion", 50),
    )

    shape = system[system.rindex("{") :]
    assert list(json.loads(shape)) == ["voice_text", "motion", "sprite"]
    assert json.loads(shape)["voice_text"] == "copied text"


def test_material_comes_before_the_line_by_priority_or_after_it() -> None:
    _system, user = _render(
        DirectorMaterial("after", "session.stage_cues_user_sprites", "AFTER", 70),
        DirectorMaterial("before", "session.stage_cues_user_previous", "BEFORE", 30),
    )

    assert user.index("BEFORE") < user.index("(sighs) Late.") < user.index("AFTER")


@pytest.mark.parametrize("locale", ["zh_CN", "en", "ja"])
def test_without_parts_the_request_shows_only_the_line(locale: str) -> None:
    system, user = _render(locale=locale)

    assert json.loads(system[system.rindex("{") :]) == {}
    assert user.count("\n") == 2 and "Ruri" in user and "Late." in user


def test_material_is_never_format_expanded() -> None:
    _system, user = _render(DirectorMaterial("recent", "session.stage_cues_user_recent", "{emotion} {0}", 10, block=True))

    assert "{emotion} {0}" in user
