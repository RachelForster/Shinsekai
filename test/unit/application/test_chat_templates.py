import sys
from types import ModuleType, SimpleNamespace

import pytest

from application.chat.templates import (
    MARK_METADATA,
    MARK_SCENARIO,
    MARK_SYSTEM,
    _compose_runtime_template,
    _compose_stored_template,
    _generate_template_summary,
    _has_untranslated_template_keys,
    _history_id_from_scenario,
    _list_templates,
    _load_template_session_payload,
    _load_user_prompt_presets,
    _parse_stored_template,
    _parse_stored_template_metadata,
    _rename_template_session_character,
    _save_template_summary,
    _scenario_from_template_like,
    _safe_session_int,
    _save_template_session_payload,
    _save_user_prompt_presets,
    _template_session_to_frontend,
)
from ai.llm.template_generator import NoValidCharactersError, TemplateGenerator


def test_stored_template_round_trips_scenario_and_system_sections():
    raw = _compose_stored_template("  opening\r\nscene  ", " system\r\nrules ")

    assert raw == (
        f'{MARK_METADATA}\n{{"mediaSelectionMode":"indexed"}}\n'
        f"{MARK_SCENARIO}\n  opening\nscene\n{MARK_SYSTEM}\n system\nrules\n"
    )
    assert _parse_stored_template(raw) == ("  opening\nscene", " system\nrules")


def test_parse_stored_template_handles_legacy_single_body_text():
    assert _parse_stored_template("legacy template") == ("legacy template", "")
    assert _parse_stored_template("  \n") == ("", "")
    assert _parse_stored_template_metadata("legacy template") == {
        "mediaSelectionMode": "indexed",
        "playerCharacter": "",
        "readPlayerSpeech": False,
        "allowPlayerDialogue": True,
    }


def test_stored_template_round_trips_semantic_media_metadata():
    raw = _compose_stored_template("scene", "system", media_selection_mode="semantic")

    assert _parse_stored_template_metadata(raw) == {
        "mediaSelectionMode": "semantic",
        "playerCharacter": "",
        "readPlayerSpeech": False,
        "allowPlayerDialogue": True,
    }


@pytest.mark.parametrize("allow_dialogue", [True, False])
def test_stored_template_round_trips_player_metadata(allow_dialogue):
    raw = _compose_stored_template(
        "scene",
        "system",
        player_character="神羽",
        read_player_speech=True,
        allow_player_dialogue=allow_dialogue,
    )

    assert _parse_stored_template_metadata(raw) == {
        "mediaSelectionMode": "indexed",
        "playerCharacter": "神羽",
        "readPlayerSpeech": True,
        "allowPlayerDialogue": allow_dialogue,
    }


def test_legacy_player_template_enables_ai_dialogue_by_default():
    raw = f'{MARK_METADATA}\n{{"playerCharacter":"神羽","readPlayerSpeech":false}}\n{MARK_SCENARIO}\nscene\n{MARK_SYSTEM}\nsystem'
    metadata = _parse_stored_template_metadata(raw)
    assert metadata["playerCharacter"] == "神羽"
    assert metadata["allowPlayerDialogue"] is True
    assert metadata["readPlayerSpeech"] is False


def test_history_id_uses_effective_scenario_and_selected_characters():
    scenario_id = _history_id_from_scenario("scenario", ["Alice", "Bob"])
    assert scenario_id == _history_id_from_scenario(" scenario ", ["Bob", "Alice", "Alice"])
    assert scenario_id != _history_id_from_scenario("scenario", ["Alice"])
    assert scenario_id != _history_id_from_scenario("another scenario", ["Alice", "Bob"])
    assert _history_id_from_scenario("") == _history_id_from_scenario(
        "你扮演一个RPG系统。",
    )


def test_runtime_template_places_json_reminder_after_user_scenario(monkeypatch):
    monkeypatch.setattr(
        "application.chat.templates.json_format_reminder",
        lambda: "必须以规定的 JSON 格式回复。",
    )

    assert _compose_runtime_template("system rules", "user scenario") == (
        "system rules\nuser scenario\n必须以规定的 JSON 格式回复。\n"
    )


def test_runtime_template_places_json_reminder_after_default_scenario(monkeypatch):
    monkeypatch.setattr(
        "application.chat.templates.json_format_reminder",
        lambda: "必须以规定的 JSON 格式回复。",
    )

    assert _compose_runtime_template("system rules", "") == (
        "system rules\n你扮演一个RPG系统。\n必须以规定的 JSON 格式回复。\n"
    )


def test_generate_template_summary_returns_canonical_resolved_characters(monkeypatch):
    character = SimpleNamespace(
        name="Alice",
        sprites=[],
        emotion_tags="",
        character_setting="",
    )
    config_manager = SimpleNamespace(
        get_character_by_name=lambda name: character if name.lower() == "alice" else None,
    )
    monkeypatch.setattr(
        "ai.llm.template_generator.config_manager",
        config_manager,
    )
    monkeypatch.setattr(
        "ai.llm.template_generator._T",
        lambda key, **kwargs: f"{key}:{kwargs}\n",
    )
    state = SimpleNamespace(
        config_manager=config_manager,
        template_generator=TemplateGenerator(output_contract_patches=[]),
    )

    summary = _generate_template_summary(
        state,
        {
            "backgroundName": "",
            "characters": ["Deleted", " alice "],
            "name": "restored",
            "scenario": "Restored scenario",
            "useTranslation": False,
        },
    )

    assert summary["resolvedCharacters"] == ["Alice"]
    assert "Alice" in summary["system"]
    assert "Deleted" not in summary["system"]


def test_generate_template_summary_uses_full_primary_profile_and_supporting_brief(monkeypatch):
    characters = {
        "alice": SimpleNamespace(
            name="Alice",
            sprites=[],
            emotion_tags="",
            character_brief="Alice brief",
            character_setting="Alice full profile",
        ),
        "mika": SimpleNamespace(
            name="Mika",
            sprites=[],
            emotion_tags="",
            character_brief="Mika short brief",
            character_setting="Mika full profile",
        ),
    }
    config_manager = SimpleNamespace(
        get_character_by_name=lambda name: characters.get(str(name).strip().lower()),
    )
    monkeypatch.setattr("ai.llm.template_generator.config_manager", config_manager)
    monkeypatch.setattr(
        "ai.llm.template_generator._T",
        lambda key, **kwargs: f"{key}:{kwargs}\n",
    )
    state = SimpleNamespace(
        config_manager=config_manager,
        template_generator=TemplateGenerator(output_contract_patches=[]),
    )

    summary = _generate_template_summary(
        state,
        {
            "backgroundName": "",
            "characterPromptMode": "compact",
            "characters": ["Alice", "Mika"],
            "mediaSelectionMode": "semantic",
            "primaryCharacters": ["Alice", "Deleted"],
            "useTranslation": False,
        },
    )

    assert "Alice full profile" in summary["system"]
    assert "Mika short brief" in summary["system"]
    assert "Mika full profile" not in summary["system"]
    assert "r_vibe:" in summary["system"]
    assert "Output field contract" not in summary["system"]
    assert "sprite (string, required)" not in summary["system"]


def test_generated_template_keeps_effect_rules_independent_of_runtime_selection(monkeypatch):
    character = SimpleNamespace(
        name="Alice",
        sprites=[],
        emotion_tags="",
        character_setting="Alice profile",
    )
    effect = SimpleNamespace(
        name="Items",
        audio_tags="特效 1：rain\n",
        audio_list=["rain.wav"],
        image_tags="图片 1：letter\n",
        image_list=["letter.png"],
        image_audio_list=[],
    )
    config_manager = SimpleNamespace(
        get_character_by_name=lambda _name: character,
        list_effects=lambda: [effect],
    )
    monkeypatch.setattr("ai.llm.template_generator.config_manager", config_manager)
    monkeypatch.setattr(
        "ai.llm.template_generator._T",
        lambda key, **_kwargs: f"<{key}>\n",
    )
    state = SimpleNamespace(
        config_manager=config_manager,
        template_generator=TemplateGenerator(output_contract_patches=[]),
    )

    selected = _generate_template_summary(
        state,
        {
            "backgroundName": "",
            "characters": ["Alice"],
            "effectNames": ["Items", "Missing"],
            "useEffect": True,
            "useTranslation": False,
        },
    )
    unselected = _generate_template_summary(
        state,
        {
            "backgroundName": "",
            "characters": ["Alice"],
            "effectNames": [],
            "useEffect": True,
            "useTranslation": False,
        },
    )

    assert "- rain\n- letter" not in selected["system"]
    assert selected["system"] == unselected["system"]
    assert "<json_line_effect>" in selected["system"]
    assert "<r_effect>" in selected["system"]
    assert "<effects_header>" not in unselected["system"]
    assert "<json_line_effect>" in unselected["system"]
    assert "<r_effect>" in unselected["system"]


def test_generate_template_summary_rejects_all_stale_characters(monkeypatch):
    config_manager = SimpleNamespace(get_character_by_name=lambda _name: None)
    monkeypatch.setattr(
        "ai.llm.template_generator.config_manager",
        config_manager,
    )
    monkeypatch.setattr(
        "ai.llm.template_generator._T",
        lambda key, **kwargs: f"template_gen.{key}",
    )
    state = SimpleNamespace(
        config_manager=config_manager,
        template_generator=TemplateGenerator(output_contract_patches=[]),
    )

    with pytest.raises(NoValidCharactersError, match="template_gen.err_no_characters"):
        _generate_template_summary(
            state,
            {
                "backgroundName": "",
                "characters": ["Deleted"],
                "name": "restored",
                "scenario": "Restored scenario",
                "useTranslation": False,
            },
        )


@pytest.mark.parametrize("show_initial_sprite", [True, False])
@pytest.mark.parametrize("allow_dialogue", [True, False])
def test_save_template_session_persists_only_resolved_characters_and_their_default_sprite(monkeypatch, show_initial_sprite, allow_dialogue):
    character = SimpleNamespace(
        name="Alice",
        sprites=[SimpleNamespace(path="sprites/alice.png")],
    )
    config_manager = SimpleNamespace(
        config=SimpleNamespace(characters=[character]),
        get_character_by_name=lambda name: character if name.lower() == "alice" else None,
    )
    saved: dict[str, object] = {}
    settings_package = ModuleType("ui.settings_ui")
    settings_package.__path__ = []
    services_package = ModuleType("ui.settings_ui.services")
    services_package.__path__ = []
    storage_module = ModuleType("application.chat.history.session_store")
    storage_module.save_template_session = lambda _path, data, as_setup_draft=False: saved.update(data)
    storage_module.load_template_session = lambda _path: dict(saved)
    storage_module.load_template_setup_draft = lambda _path: None
    storage_module.save_template_setup_draft = lambda _path, _data: None
    monkeypatch.setitem(sys.modules, "ui.settings_ui", settings_package)
    monkeypatch.setitem(sys.modules, "ui.settings_ui.services", services_package)
    monkeypatch.setitem(sys.modules, "application.chat.history.session_store", storage_module)
    state = SimpleNamespace(
        config_manager=config_manager,
        template_dir_path="unused",
    )

    restored = _save_template_session_payload(
        state,
        {
            "background": "School",
            "backgroundNames": ["School", "Roof"],
            "enableMobileAccess": True,
            "effectNames": [" Rain ", ""],
            "initSpritePath": "",
            "showInitialSprite": show_initial_sprite,
            "allowPlayerDialogue": allow_dialogue,
            "characterPromptMode": "compact",
            "mediaSelectionMode": "semantic",
            "primaryCharacters": [" alice ", "Deleted"],
            "scenario": "Restored scenario",
            "selectedCharacters": ["Deleted", " alice "],
            "system": "Generated system",
        },
    )

    assert saved["selected_characters"] == ["Alice"]
    assert saved["background"] == "School"
    assert saved["background_names"] == ["School", "Roof"]
    assert saved["effect_names"] == ["Rain"]
    assert saved["enable_mobile_access"] is True
    assert saved["init_sprite_path"] == "sprites/alice.png"
    assert saved["show_initial_sprite"] is show_initial_sprite
    assert restored["showInitialSprite"] is show_initial_sprite
    assert saved["allow_player_dialogue"] is allow_dialogue
    assert restored["allowPlayerDialogue"] is allow_dialogue
    assert saved["character_prompt_mode"] == "compact"
    assert saved["primary_characters"] == ["Alice"]
    assert saved["media_selection_mode"] == "semantic"
    assert restored["effectNames"] == ["Rain"]
    assert restored["selectedCharacters"] == ["Alice"]
    assert restored["backgroundNames"] == ["School", "Roof"]
    assert restored["initSpritePath"] == "sprites/alice.png"
    assert restored["characterPromptMode"] == "compact"
    assert restored["primaryCharacters"] == ["Alice"]
    assert restored["mediaSelectionMode"] == "semantic"


def test_scenario_from_template_like_falls_back_only_for_none():
    assert _scenario_from_template_like({"scenario": None, "content": "legacy"}) == "legacy"
    assert _scenario_from_template_like({"scenario": "", "content": "legacy"}) == ""
    assert _scenario_from_template_like({"content": "legacy"}) == "legacy"


def test_template_session_to_frontend_normalizes_types_and_defaults():
    assert _template_session_to_frontend(None) is None
    assert _template_session_to_frontend(
        {
            "background": "校门",
            "background_names": ["校门", "操场"],
            "enable_mobile_access": True,
            "effect_names": ["Rain", "", 42],
            "filename_stub": "demo",
            "history_file": "/tmp/history.json",
            "init_sprite_path": "/tmp/sprite.png",
            "max_dialog_items": "8",
            "max_speech_chars": "bad",
            "room_id": 123,
            "scenario_text": "场景",
            "selected_characters": ["Alice", "", 42],
            "system_template_text": "系统",
            "template_file_dropdown": "demo.txt",
            "workflow_path": "test/e2e/live_bridge_runtime.yaml",
            "use_cg_yes": True,
            "use_choice_yes": False,
            "use_cot_yes": True,
            "use_effect_yes": False,
            "use_narration_yes": False,
            "use_stat_yes": False,
            "use_tr_yes": False,
            "voice_lang": "ja",
        }
    ) == {
        "background": "校门",
        "backgroundNames": ["校门", "操场"],
        "enableMobileAccess": True,
        "effectNames": ["Rain", "42"],
        "filenameStub": "demo",
        "historyPath": "/tmp/history.json",
        "initSpritePath": "/tmp/sprite.png",
        "showInitialSprite": True,
        "maxDialogItems": 8,
        "maxSpeechChars": 0,
        "mediaSelectionMode": "indexed",
        "playerCharacter": "",
        "readPlayerSpeech": False,
        "roomId": "123",
        "allowPlayerDialogue": True,
        "scenario": "场景",
        "selectedCharacters": ["Alice", "42"],
        "system": "系统",
        "templateFileDropdown": "demo.txt",
        "workflowPath": "test/e2e/live_bridge_runtime.yaml",
        "useCg": True,
        "useChoice": False,
        "useCot": True,
        "useEffect": False,
        "useNarration": False,
        "useStat": False,
        "useTranslation": False,
        "voiceLanguage": "ja",
    }


def test_character_rename_updates_persisted_template_selection(monkeypatch):
    characters = {
        "b": SimpleNamespace(name="B", sprites=[]),
        "c": SimpleNamespace(name="C", sprites=[]),
    }
    stored = {
        "selected_characters": ["A", "B"],
        "primary_characters": ["A"],
        "init_sprite_path": "",
        "scenario_text": "scene",
    }
    storage_module = ModuleType("application.chat.history.session_store")
    storage_module.load_template_session = lambda _path: dict(stored)
    storage_module.save_template_session = lambda _path, data: stored.update(data)
    storage_module.load_template_setup_draft = lambda _path: None
    storage_module.save_template_setup_draft = lambda _path, _data: None
    monkeypatch.setitem(sys.modules, "application.chat.history.session_store", storage_module)
    state = SimpleNamespace(
        config_manager=SimpleNamespace(
            get_character_by_name=lambda name: characters.get(str(name).lower()),
        ),
        template_dir_path="unused",
    )

    _rename_template_session_character(state, "A", "C")

    assert stored["selected_characters"] == ["C", "B"]
    assert stored["primary_characters"] == ["C"]


def test_loading_template_session_removes_historical_stale_names(monkeypatch):
    character = SimpleNamespace(name="B", sprites=[])
    stored = {
        "selected_characters": ["A", "B"],
        "character_prompt_mode": "compact",
        "primary_characters": ["A"],
        "init_sprite_path": "sprites/a.png",
        "scenario_text": "scene",
    }
    storage_module = ModuleType("application.chat.history.session_store")
    storage_module.load_template_session = lambda _path: dict(stored)
    storage_module.save_template_session = lambda _path, data: stored.update(data)
    storage_module.load_template_setup_draft = lambda _path: None
    storage_module.save_template_setup_draft = lambda _path, _data: None
    monkeypatch.setitem(sys.modules, "application.chat.history.session_store", storage_module)
    state = SimpleNamespace(
        config_manager=SimpleNamespace(
            config=SimpleNamespace(characters=[character]),
            get_character_by_name=lambda name: character if str(name).lower() == "b" else None,
        ),
        template_dir_path="unused",
    )

    restored = _load_template_session_payload(state)

    assert stored["selected_characters"] == ["B"]
    assert stored["character_prompt_mode"] == ""
    assert stored["primary_characters"] == []
    assert restored is not None
    assert restored["selectedCharacters"] == ["B"]
    assert "characterPromptMode" not in restored
    assert "primaryCharacters" not in restored


def test_loading_template_session_canonicalizes_primary_character_names(monkeypatch):
    characters = {
        "alice": SimpleNamespace(name="Alice", sprites=[]),
        "b": SimpleNamespace(name="B", sprites=[]),
    }
    stored = {
        "selected_characters": ["alice", "B"],
        "character_prompt_mode": "compact",
        "primary_characters": [" ALICE "],
        "init_sprite_path": "",
        "scenario_text": "scene",
    }
    storage_module = ModuleType("application.chat.history.session_store")
    storage_module.load_template_session = lambda _path: dict(stored)
    storage_module.save_template_session = lambda _path, data: stored.update(data)
    storage_module.load_template_setup_draft = lambda _path: None
    storage_module.save_template_setup_draft = lambda _path, _data: None
    monkeypatch.setitem(sys.modules, "application.chat.history.session_store", storage_module)
    state = SimpleNamespace(
        config_manager=SimpleNamespace(
            config=SimpleNamespace(characters=list(characters.values())),
            get_character_by_name=lambda name: characters.get(
                str(name).strip().casefold()
            ),
        ),
        template_dir_path="unused",
    )

    restored = _load_template_session_payload(state)

    assert stored["selected_characters"] == ["Alice", "B"]
    assert stored["primary_characters"] == ["Alice"]
    assert stored["character_prompt_mode"] == "compact"
    assert restored is not None
    assert restored["primaryCharacters"] == ["Alice"]


def test_safe_session_int_and_untranslated_key_detection():
    assert _safe_session_int("5") == 5
    assert _safe_session_int("-5") == 0
    assert _safe_session_int("bad", default=9) == 9
    assert _has_untranslated_template_keys("template_gen.foo") is True
    assert _has_untranslated_template_keys("normal", None) is False


def test_runtime_catalog_projects_types_and_does_not_modify_authored_template(monkeypatch):
    from application.chat.build_effect_context import SelectedEffectContext
    from core.media.effect_image import ImageEffectAsset

    monkeypatch.setattr("application.chat.templates.json_format_reminder", lambda: "REMINDER")
    monkeypatch.setattr("application.chat.templates.translate_template", lambda key: key)
    selected = SelectedEffectContext(
        selected_names=("Items",), labels=("rain", "letter", "key"),
        keyword_map={"rain": "rain.wav"},
        image_keyword_map={
            "letter": ImageEffectAsset("letter.png"),
            "key": ImageEffectAsset("key.png", "key.wav"),
        },
    )
    authored = 'Rules {literal}\n- camera: plugin contract'
    result = _compose_runtime_template(authored, "SCENARIO", selected)
    assert result == (
        authored + "\n\neffects_header"
        "\n- rain [effect_type_audio; before, after, loop, stop]"
        "\n- letter [effect_type_image; before, after]"
        "\n- key [effect_type_image_audio; before, after]"
        "\nSCENARIO\nREMINDER\n"
    )
    assert _compose_runtime_template(authored, "SCENARIO") == authored + "\nSCENARIO\nREMINDER\n"


def test_user_prompt_presets_normalize_and_round_trip(tmp_path):
    template_dir = tmp_path / "data" / "character_templates"
    template_dir.mkdir(parents=True)
    state = SimpleNamespace(template_dir_path=str(template_dir))

    assert _load_user_prompt_presets(state) == {"groups": [], "presets": []}

    saved = _save_user_prompt_presets(
        state,
        {
            "groups": ["  Style ", "Style", ""],
            "presets": [
                {
                    "id": "p1",
                    "name": "  Light Novel  ",
                    "group": "Style",
                    "color": "#5b8def",
                    "content": "Line 1\r\nLine 2",
                },
                {
                    "id": "p2",
                    "name": "No Autoplay",
                    "group": "Rules",
                    "content": "Never speak for player.",
                },
                {"id": "p1", "name": "Duplicate", "group": "", "content": "ignored"},
                {"id": "", "name": "Invalid", "group": "", "content": "ignored"},
            ],
        },
    )

    assert saved == {
        "groups": ["Style", "Rules"],
        "presets": [
            {
                "id": "p1",
                "name": "Light Novel",
                "group": "Style",
                "color": "#5b8def",
                "content": "Line 1\nLine 2",
            },
            {
                "id": "p2",
                "name": "No Autoplay",
                "group": "Rules",
                "content": "Never speak for player.",
            },
        ],
    }
    assert _load_user_prompt_presets(state) == saved


def test_template_summary_and_session_round_trip_user_prompt_presets(tmp_path, monkeypatch):
    template_dir = tmp_path / "data" / "character_templates"
    template_dir.mkdir(parents=True)
    state = SimpleNamespace(
        config_manager=SimpleNamespace(config=SimpleNamespace(characters=[]), get_character_by_name=lambda _n: None),
        template_dir_path=str(template_dir),
    )

    saved = _save_template_summary(
        state,
        {
            "name": "WithPresets",
            "baseScenario": "Base scene",
            "scenario": "Base scene\n\nExtra rule",
            "system": "System rules",
            "selectedPresetIds": ["p1"],
            "appliedPresets": [{"id": "p1", "name": "Tone", "group": "Style", "content": "Extra rule"}],
        },
    )
    assert saved["baseScenario"] == "Base scene"
    assert saved["selectedPresetIds"] == ["p1"]
    assert saved["appliedPresets"] == [{"id": "p1", "name": "Tone", "group": "Style", "content": "Extra rule"}]
    assert _list_templates(state)[0]["selectedPresetIds"] == ["p1"]

    stored = {}
    storage_module = ModuleType("application.chat.history.session_store")
    storage_module.load_template_session = lambda _path: dict(stored)
    storage_module.save_template_session = lambda _path, data, as_setup_draft=False: stored.update(data)
    storage_module.load_template_setup_draft = lambda _path: None
    storage_module.save_template_setup_draft = lambda _path, _data: None
    monkeypatch.setitem(sys.modules, "application.chat.history.session_store", storage_module)

    restored_session = _save_template_session_payload(
        state,
        {
            "baseScenario": "Base scene",
            "scenario": "Base scene\n\nExtra rule",
            "selectedPresetIds": ["p1"],
            "appliedPresets": [{"id": "p1", "name": "Tone", "content": "Extra rule"}],
            "selectedCharacters": [],
            "system": "Manual system",
            "systemManuallyEdited": True,
        },
    )
    assert restored_session["baseScenario"] == "Base scene"
    assert restored_session["selectedPresetIds"] == ["p1"]
    assert restored_session["appliedPresets"] == [{"id": "p1", "name": "Tone", "content": "Extra rule"}]
    assert restored_session["systemManuallyEdited"] is True


def test_user_prompt_presets_use_app_stores_document_store_and_in_memory_port(tmp_path):
    from application.runtime.stores import build_app_stores
    from config.models import UserPromptPresetLibrary
    from core.storage import InMemoryDocumentStore
    from sdk.adapters.storage import DocumentStore

    stores = build_app_stores(tmp_path, bind_globals=False)
    try:
        assert isinstance(stores.prompt_presets, DocumentStore)
        assert stores.hub.get_backend("settings.prompt_presets") is stores.prompt_presets
        initial_status = stores.prompt_presets.status()
        assert initial_status.healthy is True
        assert initial_status.kind == "json"
        assert initial_status.detail == "default"
        initial_rev = stores.prompt_presets.revision

        template_dir = tmp_path / "data" / "character_templates"
        state = SimpleNamespace(template_dir_path=str(template_dir), stores=stores)

        saved = _save_user_prompt_presets(
            state,
            {
                "library": {
                    "groups": ["Style"],
                    "presets": [
                        {
                            "id": "p1",
                            "name": "Cinematic",
                            "group": "Style",
                            "color": "#5b8def",
                            "content": "Line 1\r\nLine 2",
                        }
                    ],
                }
            },
        )
        preset_file = tmp_path / "data" / "config" / "user_prompt_presets.json"
        assert preset_file.is_file()
        assert stores.prompt_presets.revision != initial_rev
        assert stores.prompt_presets.status().detail == "exists"
        assert _load_user_prompt_presets(state) == saved
        assert saved == {
            "groups": ["Style"],
            "presets": [
                {
                    "id": "p1",
                    "name": "Cinematic",
                    "group": "Style",
                    "color": "#5b8def",
                    "content": "Line 1\nLine 2",
                }
            ],
        }

        preset_file.write_text("{bad json", encoding="utf-8")
        assert _load_user_prompt_presets(state) == {"groups": [], "presets": []}
        assert stores.prompt_presets.status().healthy is False
    finally:
        stores.close()

    mem_store = InMemoryDocumentStore("settings.prompt_presets", UserPromptPresetLibrary)
    mem_state = SimpleNamespace(
        template_dir_path="unused",
        stores=SimpleNamespace(prompt_presets=mem_store),
    )
    assert _load_user_prompt_presets(mem_state) == {"groups": [], "presets": []}
    mem_saved = _save_user_prompt_presets(
        mem_state,
        {
            "groups": ["Tone"],
            "presets": [{"id": "p2", "name": "Warm", "group": "Tone", "content": "Be kind"}],
        },
    )
    assert _load_user_prompt_presets(mem_state) == mem_saved
    with pytest.raises(ValueError, match="preset library payload must be an object"):
        _save_user_prompt_presets(mem_state, {"library": "bad"})


def test_empty_scenario_split_meta_resumes_in_updated_ui_language(tmp_path):
    import json
    from application.chat.host.launch_preparation import ChatLaunchPreparation
    from application.chat.templates import TEMP_SPLIT_META, _resume_template_parts
    from config.models import SystemConfig

    project_root = tmp_path / "project"
    template_dir = project_root / "data" / "character_templates"
    history_dir = project_root / "data" / "chat_history"
    main_py = project_root / "main.py"
    template_dir.mkdir(parents=True)
    history_dir.mkdir(parents=True)
    main_py.write_text("# stub\n", encoding="utf-8")

    sys_config = SystemConfig(ui_language="zh_CN")
    config_manager = SimpleNamespace(
        config=SimpleNamespace(
            system_config=sys_config,
            api_config=SimpleNamespace(tts_provider="gpt-sovits"),
        ),
        get_character_by_name=lambda _name: None,
        save_system_config=lambda: None,
    )
    state = SimpleNamespace(
        config_manager=config_manager,
        template_dir_path=str(template_dir),
        history_dir=str(history_dir),
        chat_session={},
    )
    prep = ChatLaunchPreparation(
        project_root=lambda: project_root,
        app_root=lambda _s: project_root,
        exe_candidates=lambda _s: [],
        main_py=lambda: main_py,
    )

    prep.prepare(
        state,
        history_file=str(history_dir / "h1.json"),
        init_sprite_path="",
        room_id="",
        selected_bg="",
        system_template="",
        use_cg=False,
        user_scenario="",
    )
    assert "你扮演一个RPG系统。" in (template_dir / "_temp.txt").read_text(encoding="utf-8")
    split_meta = json.loads((template_dir / TEMP_SPLIT_META).read_text(encoding="utf-8"))
    assert split_meta == {"scenario": "", "system": ""}

    resumed = _resume_template_parts(state)
    assert resumed == ("", "", "_temp.txt")

    config_manager.config.system_config.ui_language = "en"
    prep.prepare(
        state,
        history_file=str(history_dir / "h1.json"),
        init_sprite_path="",
        room_id="",
        selected_bg="",
        system_template=resumed[1],
        use_cg=False,
        user_scenario=resumed[0],
    )
    resumed_en = (template_dir / "_temp.txt").read_text(encoding="utf-8")
    assert "You act as an RPG system." in resumed_en
    assert "你扮演一个RPG系统。" not in resumed_en

    config_manager.config.system_config.ui_language = "ja"
    resumed_again = _resume_template_parts(state)
    assert resumed_again == ("", "", "_temp.txt")
    prep.prepare(
        state,
        history_file=str(history_dir / "h1.json"),
        init_sprite_path="",
        room_id="",
        selected_bg="",
        system_template=resumed_again[1],
        use_cg=False,
        user_scenario=resumed_again[0],
    )
    resumed_ja = (template_dir / "_temp.txt").read_text(encoding="utf-8")
    assert "あなたはRPGシステムとして振る舞います。" in resumed_ja
    assert "你扮演一个RPG系统。" not in resumed_ja

