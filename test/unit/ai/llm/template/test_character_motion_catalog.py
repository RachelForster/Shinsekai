"""Every prompt that offers sprite motions offers exactly the ones the stage can play."""

from __future__ import annotations

import re

import pytest

from ai.llm.template.core.catalog import PROMPT_CATALOG
from ai.llm.template.session import TTS_STYLE_CONTEXT_SPEC, TtsStyleContextPromptContext
from core.messaging.stage_effects import CHARACTER_MOTIONS

pytestmark = pytest.mark.unit

LOCALES = ("zh_CN", "en", "ja")
_NAMED = re.compile(r"(?:^|[、,，:：]\s*)([a-z]+(?:_[a-z]+)?)\s*[（(]")
"""Names in a ``name (what it shows)`` list: at the start or after a list separator."""
_PIPED = re.compile(r'motion="([a-z_|]+)"')


def _catalog(locale: str, domain: str) -> dict[str, str]:
    prefix = f"{domain}."
    return {
        full_key.removeprefix(prefix): str(PROMPT_CATALOG.raw(full_key, locale=locale) or "")
        for full_key in PROMPT_CATALOG.keys(locale, domain=domain)
    }


def _motion_texts(locale: str) -> dict[str, str]:
    texts = {f"dialog.{key}": text for key, text in _catalog(locale, "dialog").items()}
    texts.update({f"session.{key}": text for key, text in _catalog(locale, "session").items()})
    return {key: text for key, text in texts.items() if "lean_in" in text or "{motions}" in text}


@pytest.mark.parametrize("locale", LOCALES)
def test_each_motion_list_names_every_motion_and_no_other(locale: str) -> None:
    texts = _motion_texts(locale)
    assert "dialog.character_motion_values" in texts

    for key, text in texts.items():
        if text.strip() == "" or "{motions}" in text:
            continue
        words = set(re.findall(r"[a-z]+(?:_[a-z]+)?", text))
        assert CHARACTER_MOTIONS <= words, f"{locale} {key} misses {sorted(CHARACTER_MOTIONS - words)}"
        for piped in _PIPED.findall(text):
            assert set(piped.split("|")) == CHARACTER_MOTIONS, f"{locale} {key}"
        named = set(_NAMED.findall(text))
        if named:
            assert named == CHARACTER_MOTIONS, f"{locale} {key}"


@pytest.mark.parametrize("locale", LOCALES)
def test_the_director_s_motion_rule_takes_the_shared_list(locale: str) -> None:
    assert "{motions}" in _catalog(locale, "session")["stage_cues_motion_rule"]


@pytest.mark.parametrize("locale", LOCALES)
def test_the_reply_still_gets_the_tag_list_and_its_usage(locale: str) -> None:
    groups = (("emotion", ("happy",)), ("delivery", ()), ("sound", ("laughs",)))
    rendered = TTS_STYLE_CONTEXT_SPEC.render_system(
        TtsStyleContextPromptContext(supports_inline_voice_tags=True, inline_voice_tag_groups=groups, locale=locale)
    )
    session = _catalog(locale, "session")

    assert "[happy]" in rendered and "[laughs]" in rendered
    assert session["tts_style_inline_tags_usage"] in rendered
