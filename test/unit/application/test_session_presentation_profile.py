"""Unit tests for SessionPresentationProfile switches and read-only media catalog views."""

from __future__ import annotations

from dataclasses import asdict
from types import SimpleNamespace

import pytest

import sdk
from application.session_behavior import HostSessionRuntimePort
import sdk.session_behavior as sdk_behavior
import sdk.session_presentation as sdk_pres
from sdk.session_presentation import (
    BackgroundMediaView,
    EffectGroupView,
    EffectItemView,
    SessionPresentationProfile,
)


def _sample_config(*, ui_lang: str = "zh_CN", voice_lang: str = "en"):
    courtroom = SimpleNamespace(
        name="Courtroom",
        sprites=[
            {"path": "C:/secret/bg/court_day.png"},
            {"path": "C:/secret/bg/court_night.png"},
        ],
        bg_tags="场景 1：白天法庭\n场景 2：夜审法庭\n",
        bgm_list=["C:/secret/bgm/trial.mp3", "C:/secret/bgm/pursuit.mp3"],
        bgm_tags="音乐 1：开庭紧张\n音乐 2：追问高潮\n",
    )
    transparent = SimpleNamespace(
        name="透明场景",
        sprites=[],
        bg_tags="",
        bgm_list=[],
        bgm_tags="",
    )
    gavel = SimpleNamespace(
        name="Judge",
        prompt_text="Courtroom impact cues",
        audio_tags="音效 1：Gavel strike\n",
        audio_list=["C:/secret/fx/gavel.wav"],
        image_tags="图片 1：Flash overlay\n",
        image_list=["C:/secret/fx/flash.png"],
        image_audio_list=["C:/secret/fx/flash.wav"],
        ambient_tags="环境 1：Floating dust\n",
        ambient_list=["C:/secret/fx/dust.webm"],
        ambient_audio_list=[""],
        ambient_layers=["front"],
    )
    weather = SimpleNamespace(
        name="Weather",
        prompt_text="Weather ambience",
        audio_tags="音效 1：Thunderbolt\n",
        audio_list=["C:/secret/fx/thunder.wav"],
        image_tags="",
        image_list=[],
        image_audio_list=[],
        ambient_tags="",
        ambient_list=[],
        ambient_audio_list=[],
        ambient_layers=[],
    )
    cfg_root = SimpleNamespace(
        api_config=SimpleNamespace(tts_provider="gpt-sovits"),
        system_config=SimpleNamespace(ui_language=ui_lang, voice_language=voice_lang),
        characters=[
            SimpleNamespace(
                name="Alice",
                display_name="Alice",
                emotion_tags="立绘 1：平静\n",
                sprites=[{"path": "a1.png"}],
                sprite_groups=[],
                refer_audio_path="ref.wav",
            )
        ],
        background_list=[transparent, courtroom],
        effect_list=[gavel, weather],
    )
    return SimpleNamespace(
        config=cfg_root,
        get_background_by_name=lambda n: next(
            (b for b in cfg_root.background_list if b.name.casefold() == n.strip().casefold()),
            None,
        ),
        list_effects=lambda: cfg_root.effect_list,
    )


def test_default_presentation_profile_remains_minimal_with_base_requirements() -> None:
    cfg = _sample_config()
    port = HostSessionRuntimePort(
        plugin_id="com.example.werewolf",
        config=cfg,
        app_runtime=SimpleNamespace(
            llm_manager=SimpleNamespace(output_format="xml_v1", media_selection_mode="indexed"),
            tts_manager=object(),
        ),
    )

    profile = port.get_presentation_profile(speaker_names=("Alice",), locale="zh_CN")
    assert isinstance(profile, SessionPresentationProfile)
    assert profile.enabled_features == ()
    assert profile.requirements
    assert "<scene" not in profile.schema_hint
    assert "<choice" not in profile.schema_hint
    assert 'effect="' not in profile.schema_hint

    empty_speakers = port.get_presentation_profile(locale="zh_CN")
    assert empty_speakers.enabled_features == ()
    assert empty_speakers.requirements


@pytest.mark.parametrize(
    ("fmt_id", "expected_rf", "expected_schema_tokens"),
    [
        ("json_v1", "json_object", ('"effect"', '"translate"')),
        ("xml_v1", "text", ("<scene", "<bgm", "<narr", "<choice", "<stat", "<cg", "<cot", "effect=")),
        ("renpy_v1", "text", ("scene ", "play music", "narr ", "menu:", "cg ", "cot:")),
    ],
)
def test_presentation_profile_feature_switches_across_formats(
    fmt_id: str,
    expected_rf: str,
    expected_schema_tokens: tuple[str, ...],
) -> None:
    cfg = _sample_config()
    port = HostSessionRuntimePort(
        plugin_id="com.example.werewolf",
        config=cfg,
        app_runtime=SimpleNamespace(
            llm_manager=SimpleNamespace(output_format=fmt_id, media_selection_mode="indexed"),
            tts_manager=object(),
        ),
    )

    profile = port.get_presentation_profile(
        speaker_names=("Alice", "Bob"),
        locale="zh_CN",
        use_background=True,
        use_narration=True,
        use_choice=True,
        use_stat=True,
        use_cg=True,
        use_effect=True,
        use_cot=True,
    )
    assert profile.output_format == fmt_id
    assert profile.response_format_type == expected_rf
    assert profile.enabled_features == (
        "background",
        "narration",
        "choice",
        "stat",
        "cg",
        "effect",
        "cot",
    )
    assert profile.requirements
    joined_req = "\n".join(profile.requirements)
    for token in expected_schema_tokens:
        assert token in profile.schema_hint
    assert "SCENE" in joined_req or "scene" in joined_req
    assert "CHOICE" in joined_req or "menu:" in joined_req or "choice" in joined_req


def test_presentation_profile_auto_detects_runtime_features() -> None:
    cfg = _sample_config()

    cap_off = SimpleNamespace(_args=SimpleNamespace(bg="透明场景", t2i="", effect_names=""))
    port_off = HostSessionRuntimePort(
        plugin_id="com.example.werewolf",
        config=cfg,
        app_runtime=SimpleNamespace(
            llm_manager=SimpleNamespace(output_format="json_v1", media_selection_mode="semantic"),
            background=SimpleNamespace(name="透明场景", sprites=[], bg_tags="", bgm_list=[], bgm_tags=""),
            t2i_manager=None,
            effect_keyword_map={},
            effect_image_keyword_map={},
            ambient_effect_keyword_map={},
        ),
        capability=cap_off,
    )
    off_profile = port_off.get_presentation_profile(
        speaker_names=("Alice",),
        use_background=None,
        use_cg=None,
        use_effect=None,
    )
    assert off_profile.enabled_features == ()
    assert off_profile.media_selection_mode == "semantic"

    cap_on = SimpleNamespace(_args=SimpleNamespace(bg="Courtroom", t2i="ComfyUI", effect_names="Judge"))
    port_on = HostSessionRuntimePort(
        plugin_id="com.example.werewolf",
        config=cfg,
        app_runtime=SimpleNamespace(
            llm_manager=SimpleNamespace(output_format="json_v1", media_selection_mode="indexed"),
            t2i_manager=object(),
        ),
        capability=cap_on,
    )
    on_profile = port_on.get_presentation_profile(
        speaker_names=("Alice",),
        use_background=None,
        use_cg=None,
        use_effect=None,
    )
    assert on_profile.enabled_features == ("background", "cg", "effect")


def test_runtime_port_background_and_effect_catalog_views() -> None:
    cfg = _sample_config()
    cap = SimpleNamespace(_args=SimpleNamespace(bg="Courtroom", effect_names="Judge"))
    stale_runtime_bg = SimpleNamespace(
        name="Courtroom",
        sprites=[{"path": "C:/secret/bg/court_day.png"}],
        bg_tags="",
        bgm_list=[],
        bgm_tags="",
    )
    port = HostSessionRuntimePort(
        plugin_id="com.example.werewolf",
        config=cfg,
        app_runtime=SimpleNamespace(background=stale_runtime_bg),
        capability=cap,
    )

    all_bgs = port.list_backgrounds()
    assert [b.name for b in all_bgs] == ["透明场景", "Courtroom"]
    assert all_bgs[0].is_transparent is True
    assert all_bgs[1].is_transparent is False
    assert all_bgs[1].scene_count == 2
    assert all_bgs[1].scene_tags == ("白天法庭", "夜审法庭")
    assert all_bgs[1].bgm_count == 2
    assert all_bgs[1].bgm_tags == ("开庭紧张", "追问高潮")
    assert "C:/secret" not in repr(asdict(all_bgs[1]))

    active_bg = port.get_background_info()
    assert isinstance(active_bg, BackgroundMediaView)
    assert active_bg == all_bgs[1]

    named_bg = port.get_background_info("courtroom")
    assert named_bg == all_bgs[1]
    assert port.get_background_info("   ") is None
    assert port.get_background_info("nonexistent") is None

    args_only_port = HostSessionRuntimePort(
        plugin_id="com.example.werewolf",
        config=cfg,
        capability=SimpleNamespace(_args=SimpleNamespace(bg="透明场景")),
    )
    args_only_bg = args_only_port.get_background_info()
    assert args_only_bg == BackgroundMediaView(name="透明场景", is_transparent=True)

    all_fx = port.list_effects()
    assert [g.name for g in all_fx] == ["Judge", "Weather"]
    judge = all_fx[0]
    assert isinstance(judge, EffectGroupView)
    assert judge.selected is True
    assert judge.prompt_text == "Courtroom impact cues"
    assert judge.items == (
        EffectItemView(label="Gavel strike", kind="audio", modes=("before", "after", "loop", "stop")),
        EffectItemView(label="Flash overlay", kind="image_audio", modes=("before", "after")),
        EffectItemView(label="Floating dust", kind="ambient", modes=("ambient", "shelter", "expose", "ambient-stop")),
    )
    assert all_fx[1].selected is False
    assert "C:/secret" not in repr(asdict(judge))

    selected_fx = port.list_effects(selected_only=True)
    assert [g.name for g in selected_fx] == ["Judge"]

    fallback_port = HostSessionRuntimePort(
        plugin_id="com.example.werewolf",
        config=cfg,
        app_runtime=SimpleNamespace(effect_keyword_map={"thunderbolt": "C:/secret/fx/thunder.wav"}),
    )
    fallback_selected = fallback_port.list_effects(selected_only=True)
    assert [g.name for g in fallback_selected] == ["Weather"]


def test_sdk_exports_media_views_and_split_command_helpers() -> None:
    assert sdk.BackgroundMediaView is BackgroundMediaView
    assert sdk.EffectItemView is EffectItemView
    assert sdk.EffectGroupView is EffectGroupView
    assert sdk.SessionPresentationProfile is SessionPresentationProfile

    assert sdk_behavior.BackgroundMediaView is sdk_pres.BackgroundMediaView
    assert sdk_behavior.EffectGroupView is sdk_pres.EffectGroupView
    assert sdk_behavior.EffectItemView is sdk_pres.EffectItemView

    cmd = sdk.parse_behavior_command(
        {"commandId": "c1", "action": "vote", "expectedStateVersion": 2, "payload": {"target": "Bob"}}
    )
    assert isinstance(cmd, sdk.BehaviorCommand)
    assert cmd.action == "vote"
    cache = sdk_behavior.CommandIdempotencyCache(max_entries=4)
    assert cache.get("main", "c1") is None
