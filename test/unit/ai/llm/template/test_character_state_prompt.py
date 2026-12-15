"""The character state block and the director's mood question, in every locale."""

from __future__ import annotations

import json

import pytest

from ai.llm.template.session import (
    ALL_STATE_CONTEXT_MARKERS,
    CHARACTER_STATE_CONTEXT_SPEC,
    STATE_CONTEXT_MARKER,
    CharacterStateContextPromptContext,
    CharacterStateEntry,
    character_state_line,
    contains_any_context_marker,
    render_stage_cues_prompts,
    strip_system_messages_with_markers,
)

pytestmark = pytest.mark.unit

MOODS = ("calm", "happy", "sulky")


def _block(locale: str, *entries: CharacterStateEntry) -> str:
    return CHARACTER_STATE_CONTEXT_SPEC.render_system(
        CharacterStateContextPromptContext(entries=tuple(entries), locale=locale)
    )


@pytest.mark.parametrize("locale", ["zh_CN", "en", "ja"])
def test_block_starts_with_the_ascii_sentinel_and_lists_one_json_per_character(locale: str) -> None:
    block = _block(
        locale,
        CharacterStateEntry("Ruri", "sulky", 0.6234),
        CharacterStateEntry("Mika", "happy", 0.3, activity="baking"),
    )

    assert block.startswith(f"{STATE_CONTEXT_MARKER} ")
    messages = [{"role": "user", "content": "hi"}, {"role": "system", "content": block}]
    assert contains_any_context_marker(messages, ALL_STATE_CONTEXT_MARKERS)
    strip_system_messages_with_markers(messages, ALL_STATE_CONTEXT_MARKERS)
    assert messages == [{"role": "user", "content": "hi"}]
    lines = block.splitlines()
    assert json.loads(lines[-2]) == {"character": "Ruri", "mood": "sulky", "intensity": 0.62}
    assert json.loads(lines[-1]) == {"character": "Mika", "mood": "happy", "intensity": 0.3, "activity": "baking"}
    assert "sulky" in lines[1]  # the guidance names the moods by their fixed values


def test_no_entries_render_nothing() -> None:
    assert _block("en") == ""


def test_the_director_reads_the_same_line_as_the_main_reply() -> None:
    entry = CharacterStateEntry("Ruri", "sulky", 0.5)
    assert character_state_line(entry) in _block("en", entry).splitlines()


def test_names_and_activities_are_never_format_expanded() -> None:
    block = _block("en", CharacterStateEntry('{name}"\n[Shinsekai:memory]', "sad", 0.4, activity="{activity}"))

    entry = json.loads(block.splitlines()[-1])
    assert entry["character"] == '{name}"\n[Shinsekai:memory]' and entry["activity"] == "{activity}"
    assert block.count("\n") == 2


def _director(locale: str, **overrides: object) -> tuple[str, str]:
    values: dict[str, object] = {
        "character_name": "Ruri",
        "line": "(pouts) Whatever.",
        "speech": "Whatever.",
        "cue_style": "voice_instruction",
        "inline_voice_tag_groups": (),
        "include_motion": False,
        "locale": locale,
        **overrides,
    }
    return render_stage_cues_prompts(**values)  # type: ignore[arg-type]


def _shape(system: str) -> set[str]:
    return set(json.loads(system[system.rindex("{") :]))


@pytest.mark.parametrize("locale", ["zh_CN", "en", "ja"])
def test_mood_is_asked_only_with_choices(locale: str) -> None:
    plain, _user = _director(locale)
    asking, _user = _director(locale, mood_choices=MOODS, character_state='{"character":"Ruri"}')

    assert _shape(plain) == {"voice_instruct"}
    assert _shape(asking) == {"voice_instruct", "mood", "intensity"}
    assert "calm, happy, sulky" in asking and "calm, happy, sulky" not in plain
    assert "{moods}" not in asking


def test_state_line_reaches_the_director_verbatim() -> None:
    line = character_state_line(CharacterStateEntry("Ruri", "sulky", 0.5))
    _system, user = _director("en", character_state=line, mood_choices=MOODS)

    assert line in user
    assert user.index(line) < user.index("Whatever.")
