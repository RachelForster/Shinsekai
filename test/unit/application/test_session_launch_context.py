"""Unit tests for SessionLaunchContext resolution and ChatLaunchPreparation wiring."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

from application.chat.host.launch_preparation import ChatLaunchPreparation
from application.chat.runtime.launch_args import CHAT_LAUNCH_CONFIG_ENV, build_chat_arg_parser
from application.session_behavior.launch_context import build_session_launch_context
from application.session_behavior.plugin_attachment import try_attach_plugin_behavior
from application.session_behavior.capability import SessionBehaviorCapability
from core.chat_history.behavior_state_store import BehaviorStateStore
from core.chat_history.sqlite_session_store import SqliteSessionStore
from sdk.register import PluginCapabilityRegistry
from sdk.session_behavior import (
    BaseSessionBehavior,
    SessionBehaviorContribution,
    SessionBehaviorInitContext,
)


def test_build_session_launch_context_reads_split_meta_and_fallback_messages(tmp_path: Path) -> None:
    meta_file = tmp_path / "_temp_split.json"
    meta_file.write_text(
        json.dumps(
            {
                "templateId": "tpl-ww",
                "templateName": "Werewolf Trial",
                "system": "System instructions",
                "baseScenario": "Six students enter the courtroom.",
                "scenario": "Six students enter the courtroom.\n\n[Preset]",
                "selectedPresetIds": ["preset-rules"],
            }
        ),
        encoding="utf-8",
    )
    args = SimpleNamespace(
        behavior_launch_context=json.dumps(
            {
                "metaPath": str(meta_file),
                "useCg": True,
                "voiceLanguage": "en",
            }
        ),
        characters='["Kirigiri","Naegi"]',
        primary_characters='["Kirigiri"]',
        player_character="Naegi",
        bg="Trial Hall",
        output_format="xml_v1",
        media_selection_mode="semantic",
        t2i="",
    )
    startup = SimpleNamespace(character_names=("Kirigiri", "Naegi"), messages=[])
    cfg = SimpleNamespace(config=SimpleNamespace(system_config=SimpleNamespace(voice_language="ja")))

    ctx = build_session_launch_context(args=args, config=cfg, startup=startup)
    assert ctx.template_id == "tpl-ww"
    assert ctx.template_name == "Werewolf Trial"
    assert ctx.system_prompt == "System instructions"
    assert ctx.base_scenario == "Six students enter the courtroom."
    assert ctx.user_scenario == "Six students enter the courtroom.\n\n[Preset]"
    assert ctx.selected_preset_ids == ("preset-rules",)
    assert ctx.character_names == ("Kirigiri", "Naegi")
    assert ctx.primary_character_names == ("Kirigiri",)
    assert ctx.player_character == "Naegi"
    assert ctx.background == "Trial Hall"
    assert ctx.output_format == "xml_v1"
    assert ctx.media_selection_mode == "semantic"
    assert ctx.use_cg is True
    assert ctx.voice_language == "en"

    fallback_args = SimpleNamespace(
        behavior_launch_context="",
        characters="Alice,Bob",
        primary_characters="",
        player_character="",
        bg="",
        output_format="json_v1",
        media_selection_mode="indexed",
        t2i="",
    )
    fallback_startup = SimpleNamespace(
        character_names=(),
        messages=[
            {"role": "system", "content": "Msg system"},
            {"role": "user", "content": "Msg user"},
        ],
    )
    fallback = build_session_launch_context(args=fallback_args, config=cfg, startup=fallback_startup)
    assert fallback.system_prompt == "Msg system"
    assert fallback.user_scenario == "Msg user"
    assert fallback.base_scenario == "Msg user"
    assert fallback.character_names == ("Alice", "Bob")
    assert fallback.voice_language == "ja"


def test_try_attach_plugin_behavior_forwards_launch_context(tmp_path: Path) -> None:
    captured: list[SessionBehaviorInitContext] = []

    class _CapturingBehavior(BaseSessionBehavior):
        behavior_id = "werewolf"

        def __init__(self, ctx: SessionBehaviorInitContext) -> None:
            captured.append(ctx)

        def build_initial_state(self, context: SessionBehaviorInitContext):
            return {"baseScenario": context.launch.base_scenario}

    reg = PluginCapabilityRegistry()
    reg.register_session_behavior(
        SessionBehaviorContribution(
            behavior_id="werewolf",
            plugin_id="demo.werewolf",
            factory=lambda ctx: _CapturingBehavior(ctx),
        )
    )
    fake_manager = SimpleNamespace(
        find_session_behavior=lambda bid: reg.session_behaviors[0] if bid == "werewolf" else None
    )
    meta_file = tmp_path / "_temp_split.json"
    meta_file.write_text(
        json.dumps(
            {
                "templateId": "tpl-1",
                "templateName": "Game Setup",
                "baseScenario": "Custom scenario text",
                "scenario": "Custom scenario text\n\nExtra preset",
                "system": "Sys prompt",
                "selectedPresetIds": ["p1"],
            }
        ),
        encoding="utf-8",
    )
    args = SimpleNamespace(
        behavior_id="werewolf",
        behavior_config='{"preset":"6p"}',
        behavior_launch_context=json.dumps({"metaPath": str(meta_file), "useCg": False}),
        history=str(tmp_path / "hist.json"),
        characters='["Kirigiri","Naegi"]',
        primary_characters='["Kirigiri"]',
        player_character="Naegi",
        bg="Courtroom",
        output_format="xml_v1",
        media_selection_mode="indexed",
        t2i="",
    )
    startup = SimpleNamespace(
        plugin_manager=fake_manager,
        character_names=("Kirigiri", "Naegi"),
        messages=[],
    )
    cfg = SimpleNamespace(config=SimpleNamespace(system_config=SimpleNamespace(voice_language="zh_CN")))
    capability = SessionBehaviorCapability()

    attached = try_attach_plugin_behavior(
        capability,
        args=args,
        config=cfg,
        startup=startup,
        runtime_components=SimpleNamespace(),
        app_runtime=None,
    )
    assert attached is True
    assert len(captured) == 1
    assert captured[0].launch.template_id == "tpl-1"
    assert captured[0].launch.template_name == "Game Setup"
    assert captured[0].launch.base_scenario == "Custom scenario text"
    assert captured[0].launch.selected_preset_ids == ("p1",)
    assert captured[0].launch.player_character == "Naegi"
    assert captured[0].launch.output_format == "xml_v1"


def test_launch_preparation_writes_behavior_launch_context_only_when_behavior_active(
    tmp_path: Path,
    monkeypatch,
) -> None:
    tpl_dir = tmp_path / "templates"
    tpl_dir.mkdir(parents=True)
    main_py = tmp_path / "main.py"
    main_py.write_text("# main", encoding="utf-8")

    monkeypatch.setattr("application.chat.host.launch_preparation._template_dir", lambda _s: tpl_dir)
    monkeypatch.setattr("application.chat.host.launch_preparation._compose_runtime_template", lambda s, u, *_a, **_kw: f"{u}\n{s}")
    monkeypatch.setattr("application.chat.host.launch_preparation._history_id_from_scenario", lambda *_a: "hist-1")

    prep = ChatLaunchPreparation(
        project_root=lambda: tmp_path,
        app_root=lambda _s: tmp_path,
        exe_candidates=lambda _s: [],
        main_py=lambda: main_py,
    )
    sc = SimpleNamespace(live_room_id="", voice_language="ja")
    sc.model_copy = lambda deep=False: sc
    state = SimpleNamespace(
        history_dir=str(tmp_path / "history"),
        config_manager=SimpleNamespace(
            config=SimpleNamespace(
                system_config=sc,
                api_config=SimpleNamespace(tts_provider="gpt-sovits"),
                characters=[],
            ),
            save_system_config=lambda: None,
            get_self_persona=lambda: None,
        ),
        chat_session={
            "behaviorId": "werewolf",
            "behaviorConfig": {"preset": "6p"},
            "templateId": "tpl-ww",
            "templateName": "Werewolf Board",
            "baseScenario": "Handwritten scenario",
            "selectedPresetIds": ["p-a"],
            "voiceLanguage": "en",
        },
    )
    plan = prep.prepare(
        state,
        character_names=["Kirigiri"],
        history_file=str(tmp_path / "hist.json"),
        init_sprite_path="",
        room_id="",
        selected_bg="透明场景",
        system_template="Sys body",
        use_cg=False,
        user_scenario="Handwritten scenario\n\nPreset",
        output_format="xml_v1",
    )
    assert hasattr(plan, "environment")
    launch_cfg = json.loads(plan.environment[CHAT_LAUNCH_CONFIG_ENV])
    parsed_ctx = json.loads(launch_cfg["behavior_launch_context"])
    assert parsed_ctx["templateId"] == "tpl-ww"
    assert parsed_ctx["templateName"] == "Werewolf Board"
    assert parsed_ctx["selectedPresetIds"] == ["p-a"]
    meta_on_disk = json.loads(Path(parsed_ctx["metaPath"]).read_text(encoding="utf-8"))
    assert meta_on_disk["baseScenario"] == "Handwritten scenario"
    assert meta_on_disk["system"] == "Sys body"

    parser = build_chat_arg_parser(lambda k: k)
    assert parser.parse_args([]).behavior_launch_context == ""
