"""The reply no longer carries CG lines: the role draws with its draw_picture tool."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from ai.llm.formats import configure_builtin_dialog_formats
from ai.llm.template import PROMPT_CATALOG
import ai.llm.template_generator as legacy
from config.models.api_settings import ApiConfig
from core.messaging.formats.registry import _reset_for_tests
from sdk.adapters.dialog_format import (
    DEFAULT_DIALOG_FORMAT_ID,
    RENPY_DIALOG_FORMAT_ID,
    XML_DIALOG_FORMAT_ID,
)

pytestmark = pytest.mark.unit

RULES = {
    DEFAULT_DIALOG_FORMAT_ID: ("dialog.r_cg", "dialog.r_cg_scene", None, None),
    XML_DIALOG_FORMAT_ID: (
        "dialog.xml_r_cg",
        "dialog.xml_r_cg_scene",
        "dialog.xml_example_cg",
        "dialog.xml_example_cg_scene",
    ),
    RENPY_DIALOG_FORMAT_ID: (
        "dialog.renpy_r_cg",
        "dialog.renpy_r_cg_scene",
        "dialog.renpy_example_cg",
        "dialog.renpy_example_cg_scene",
    ),
}


@pytest.fixture(autouse=True)
def _restore_registry():
    _reset_for_tests()
    configure_builtin_dialog_formats()
    yield
    _reset_for_tests()
    configure_builtin_dialog_formats()


def _use_config(monkeypatch, language: str, api_config) -> None:
    character = SimpleNamespace(
        name="Alice", sprites=[object()], emotion_tags="happy: 01", character_setting="Friendly guide."
    )
    manager = SimpleNamespace(
        get_character_by_name=lambda name: character if name == "Alice" else None,
        get_background_by_name=lambda _name: None,
        config=SimpleNamespace(
            api_config=api_config,
            system_config=SimpleNamespace(ui_language=language, voice_language=language),
        ),
    )
    monkeypatch.setattr(legacy, "config_manager", manager)
    monkeypatch.setattr(
        legacy,
        "_T",
        lambda key, **kwargs: PROMPT_CATALOG.translate(f"dialog.{key}", locale=language, **kwargs),
    )


def _template(output_format: str, *, use_cg: bool = True) -> str:
    text, _warning = legacy.TemplateGenerator(output_contract_patches=[]).generate_chat_template(
        selected_characters=["Alice"],
        bg_name="",
        use_effect=False,
        use_cg=use_cg,
        use_llm_translation=False,
        output_format=output_format,
    )
    return text


def _text(key: str, language: str) -> str:
    return PROMPT_CATALOG.translate(key, locale=language, cg="CG")


@pytest.mark.parametrize("language", ("zh_CN", "en", "ja"))
@pytest.mark.parametrize("output_format", tuple(RULES))
@pytest.mark.parametrize("api_config", (ApiConfig(stage_director_enabled=True), ApiConfig(stage_director_enabled=False), None))
def test_the_reply_carries_no_cg_lines_even_with_cg_on(monkeypatch, language: str, output_format: str, api_config) -> None:
    """Pictures come from the role's draw_picture tool, with or without the director."""
    _use_config(monkeypatch, language, api_config)

    text = _template(output_format)

    for key in RULES[output_format]:
        if key is not None:
            assert _text(key, language) not in text
    assert "masterpiece" not in text


@pytest.mark.parametrize("output_format", tuple(RULES))
def test_no_cg_rule_at_all_without_cg(monkeypatch, output_format: str) -> None:
    _use_config(monkeypatch, "en", ApiConfig(stage_director_enabled=True))
    old_rule, scene_rule, _old_example, _scene_example = RULES[output_format]

    text = _template(output_format, use_cg=False)

    assert _text(old_rule, "en") not in text and _text(scene_rule, "en") not in text
