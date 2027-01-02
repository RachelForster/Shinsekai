"""Unit tests for sdk.session_setup contracts, validation, and registry integration."""

from __future__ import annotations

import pytest

from sdk import (
    CharacterSelectionConstraints,
    SessionLaunchContext,
    SessionSetupSpec,
    SetupBlockRef,
)
from sdk.register import PluginCapabilityRegistry
from sdk.session_behavior import BaseSessionBehavior, SessionBehaviorContribution
from sdk.session_setup import serialize_session_setup_spec, validate_session_setup_spec


class _DummyBehavior(BaseSessionBehavior):
    behavior_id = "werewolf"


def test_session_launch_context_roundtrip_accepts_camel_and_snake_case() -> None:
    ctx = SessionLaunchContext.from_mapping(
        {
            "template_id": "tpl-1",
            "templateName": "Class Trial",
            "systemPrompt": "Sys",
            "baseScenario": "Raw scene",
            "user_scenario": "Raw scene\n\nPreset",
            "selectedPresetIds": ["p1", "p2"],
            "character_names": ["Kirigiri", "Naegi"],
            "primaryCharacterNames": ["Kirigiri"],
            "playerCharacter": "Naegi",
            "background": "Trial Hall",
            "output_format": "xml_v1",
            "mediaSelectionMode": "semantic",
            "useCg": True,
            "voice_language": "ja",
        }
    )
    assert ctx.template_id == "tpl-1"
    assert ctx.template_name == "Class Trial"
    assert ctx.base_scenario == "Raw scene"
    assert ctx.user_scenario == "Raw scene\n\nPreset"
    assert ctx.selected_preset_ids == ("p1", "p2")
    assert ctx.character_names == ("Kirigiri", "Naegi")
    assert ctx.primary_character_names == ("Kirigiri",)
    assert ctx.player_character == "Naegi"
    assert ctx.output_format == "xml_v1"
    assert ctx.media_selection_mode == "semantic"
    assert ctx.use_cg is True
    assert ctx.to_dict()["templateName"] == "Class Trial"


def test_session_setup_spec_validation_and_serialization() -> None:
    spec = SessionSetupSpec(
        mode="composed",
        show_template_header=False,
        show_sidebar=False,
        blocks=(
            "behavior-config",
            SetupBlockRef(
                block_id="characters",
                slot="main",
                order=20,
                title="Players",
                i18n={"zh_CN": {"title": "参战角色"}},
            ),
            "output-format",
            SetupBlockRef(block_id="user-prompt", placeholder="Custom premise"),
        ),
        exclude_blocks=("system-prompt",),
        config_schema=[{"id": "g", "title": "Rules", "fields": []}],
        defaults={"output_format": "xml_v1", "memory_mode": "isolated", "use_cg": False},
        character_constraints=CharacterSelectionConstraints(
            min_count=5,
            max_count=12,
            allow_player_character=False,
        ),
        min_height=100,
    )
    validated = validate_session_setup_spec(spec)
    assert validated.min_height == 240
    assert all(isinstance(item, SetupBlockRef) for item in validated.blocks)

    serialized = serialize_session_setup_spec(spec)
    assert serialized["showTemplateHeader"] is False
    assert serialized["showSidebar"] is False
    assert serialized["defaults"] == {
        "outputFormat": "xml_v1",
        "memoryMode": "isolated",
        "useCg": False,
    }
    assert serialized["characterConstraints"] == {
        "minCount": 5,
        "maxCount": 12,
        "allowPlayerCharacter": False,
    }
    assert serialized["blocks"][1]["i18n"] == {"zh_CN": {"title": "参战角色"}}


def test_session_setup_validation_rejects_invalid_declarations() -> None:
    with pytest.raises(ValueError, match="custom_page"):
        validate_session_setup_spec(SessionSetupSpec(mode="custom_page", page_id=""))
    with pytest.raises(ValueError, match="Unsupported setup block_id"):
        validate_session_setup_spec(SessionSetupSpec(blocks=("unknown-block",)))
    with pytest.raises(ValueError, match="Duplicate setup block_id"):
        validate_session_setup_spec(SessionSetupSpec(blocks=("characters", "characters")))
    with pytest.raises(ValueError, match="exclude_blocks"):
        validate_session_setup_spec(SessionSetupSpec(exclude_blocks=("bad-block",)))
    with pytest.raises(ValueError, match="min_count"):
        CharacterSelectionConstraints(min_count=-1)
    with pytest.raises(ValueError, match="max_count"):
        CharacterSelectionConstraints(min_count=4, max_count=2)

    reg = PluginCapabilityRegistry()
    with pytest.raises(ValueError, match="custom_page"):
        reg.register_session_behavior(
            SessionBehaviorContribution(
                behavior_id="werewolf",
                factory=lambda _ctx: _DummyBehavior(),
                setup=SessionSetupSpec(mode="custom_page", page_id=""),
            )
        )
