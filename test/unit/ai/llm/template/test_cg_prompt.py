"""The CG image-prompt request: always English, cast and dialogue passed as data."""

from __future__ import annotations

import json

import pytest

from ai.llm.template import PROMPT_CATALOG, PromptLanguagePolicy
from ai.llm.template.session.cg_prompt import (
    CG_PROMPT_SPEC,
    CgCastEntry,
    render_cg_prompt_prompts,
)

pytestmark = pytest.mark.unit

CAST = (
    CgCastEntry(name="Ruri", setting="Silver hair in a low ponytail, red eyes.", outfit="pajamas"),
    CgCastEntry(name="Mika"),
)
DIALOGUE = (("user", "Let's watch the fireworks."), ("Ruri", "Only if you hold my hand."))


def test_the_prompt_is_locked_to_english() -> None:
    assert CG_PROMPT_SPEC.language_policy is PromptLanguagePolicy.LOCKED_CONTRACT
    assert CG_PROMPT_SPEC.resolve_locale("ja") == "en" and CG_PROMPT_SPEC.resolve_locale("zh_CN") == "en"

    system, user = render_cg_prompt_prompts(scene="Ruri on the roof at night.", cast=CAST)

    assert system.startswith(PROMPT_CATALOG.translate("session.cg_prompt_system", locale="en").split("\n")[0])
    assert PROMPT_CATALOG.translate("session.cg_prompt_user_scene", locale="en") in user
    assert json.loads(system[system.rindex("{") :]) == {
        "prompt": PROMPT_CATALOG.translate("session.cg_prompt_output_hint", locale="en")
    }


def test_scene_cast_and_dialogue_reach_the_user_message_as_data() -> None:
    _system, user = render_cg_prompt_prompts(scene="Ruri on the roof at night.", cast=CAST, recent_dialogue=DIALOGUE)

    lines = user.splitlines()
    assert json.dumps({"speaker": "user", "text": "Let's watch the fireworks."}) in lines
    assert json.loads(lines[lines.index(PROMPT_CATALOG.translate("session.cg_prompt_user_cast", locale="en")) + 1]) == {
        "name": "Ruri",
        "setting": "Silver hair in a low ponytail, red eyes.",
        "outfit": "pajamas",
    }
    assert json.dumps({"name": "Mika"}) in lines
    assert lines[-1] == "Ruri on the roof at night."
    assert user.index("fireworks") < user.index("ponytail") < user.index("on the roof")


def test_without_cast_or_dialogue_only_the_scene_is_sent() -> None:
    _system, user = render_cg_prompt_prompts(scene="An empty beach at dawn.")

    assert user == PROMPT_CATALOG.translate("session.cg_prompt_user_scene", locale="en") + "\nAn empty beach at dawn."


def test_session_text_is_never_format_expanded() -> None:
    _system, user = render_cg_prompt_prompts(
        scene="{cg} {0} {scene}",
        cast=(CgCastEntry(name="{name}", setting="{setting}", outfit="{}"),),
        recent_dialogue=(("user", "{text}"),),
    )

    for raw in ("{cg} {0} {scene}", '"{name}"', '"{setting}"', '"{}"', '"{text}"'):
        assert raw in user
