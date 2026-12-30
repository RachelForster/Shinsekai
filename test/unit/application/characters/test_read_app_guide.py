"""The app's manual as a character reads it: true to the screen, short enough, and without secrets."""

from __future__ import annotations

import json
import re
from pathlib import Path
from types import SimpleNamespace

import pytest

from application.agent.skills import read_bundled_skill
from application.characters.read_app_guide import MANUAL, read_app_guide
from config.models.api_settings import ApiConfig
from config.models.system_settings import SystemConfig
from sdk.lang import SUPPORTED_LANGS

MESSAGES = Path(__file__).resolve().parents[4] / "frontend/src/shared/i18n/messages"


def _shown(language):
    return {
        text.replace('\\"', '"').strip()
        for path in (MESSAGES / language).glob("*.ts")
        for text in re.findall(r'"((?:[^"\\]|\\.)*)"', path.read_text(encoding="utf-8"))
    }


def _config(**api):
    api_config = ApiConfig(**{
        "llm_provider": "Gemini", "llm_model": {"Gemini": "gemini-test"}, "llm_api_key": {"Gemini": "sk-verysecret"},
        "llm_base_url": "https://private.example", **api,
    })
    return SimpleNamespace(config=SimpleNamespace(api_config=api_config, system_config=SystemConfig()))


def _read(config, locale="zh_CN"):
    text = read_app_guide(SimpleNamespace(
        config=config.config, get_llm_api_config=lambda: ("Gemini", "gemini-test", "https://private.example", "sk-verysecret"),
    ), locale=locale)
    return text, json.loads(text.splitlines()[1])


def test_the_settings_of_this_moment_stand_before_the_manual():
    text, setup = _read(_config(tts_provider="none", perception_enabled=True))

    assert setup["chat_model"] == "Gemini / gemini-test"
    assert setup["voice_output"] == "off" and setup["screen_watching"] == "on"
    assert setup["app_version"]
    assert text.endswith(read_bundled_skill(MANUAL))
    assert not read_bundled_skill(MANUAL).startswith("---")


def test_a_service_from_a_plugin_is_named_by_its_id():
    _text, setup = _read(_config(tts_provider="my-voice-plugin"))
    assert setup["voice_output"] == "my-voice-plugin"


def test_keys_and_addresses_stay_out():
    text, _setup = _read(_config(gpt_sovits_url="http://192.168.7.7:9880", hugging_face_access_token="hf_verysecret"))
    for private in ("verysecret", "private.example", "192.168.7.7"):
        assert private not in text


@pytest.mark.parametrize("locale", SUPPORTED_LANGS)
def test_it_fits_into_one_tool_result(locale):
    """A longer one would lose its middle on the way into the conversation."""
    text, _setup = _read(_config(), locale)
    result = json.dumps({"ok": True, "skill": "app_guide", "instructions": text}, ensure_ascii=False)
    assert len(result) <= ApiConfig().max_tool_result_chars


def test_every_label_it_names_is_on_the_screen():
    """「…」 is kept for what the user can read in the app; renaming a button must reach the manual."""
    named = set(re.findall(r"「([^」]+)」", read_bundled_skill(MANUAL)))
    assert named
    assert sorted(named - _shown("zh_CN")) == []


def test_the_names_in_the_other_languages_are_on_the_screen_too():
    line = next(line for line in read_bundled_skill(MANUAL).splitlines() if line.startswith("- 名字对照"))
    entries = [entry.split(" / ") for entry in line.split("：", 1)[1].rstrip("。").split("；")]
    assert len(entries) >= 15
    assert [english for _, english, _ in entries if english not in _shown("en")] == []
    assert [japanese for _, _, japanese in entries if japanese.strip() not in _shown("ja")] == []
