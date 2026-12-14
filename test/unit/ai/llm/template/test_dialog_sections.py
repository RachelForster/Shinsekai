from dataclasses import replace
from types import SimpleNamespace

import pytest

from ai.llm.template import Section
from ai.llm.template.dialog import (
    BackgroundSection,
    CharacterSection,
    RelationSection,
    DialogTemplateContext,
    DialogTemplateSection,
    JsonSchemaSection,
    PlayerSection,
    RequirementsSection,
    build_dialog_section,
)


@pytest.fixture
def context():
    return DialogTemplateContext(
        characters=(
            (
                "Alice",
                SimpleNamespace(
                    sprites=[object()],
                    emotion_tags="happy: 01",
                    character_setting="Alice profile",
                    relation_graph={
                        "nodes": [{"key": "Alice"}, {"key": "Bob"}],
                        "edges": [{"source": "Alice", "target": "Bob", "content": "friend"}],
                    },
                ),
            ),
        ),
        translate=lambda key, **_kwargs: f"<{key}>",
        target_voice_name="Japanese",
        json_reminder="JSON_REMINDER",
        tools_block="TOOLS",
        has_real_background=True,
        background=SimpleNamespace(
            sprites=[object()],
            bg_tags="room: 01",
            bgm_list=[object()],
            bgm_tags="song: 01",
        ),
    )


def test_dialog_root_exposes_the_six_major_section_types(context):
    root = DialogTemplateSection()

    assert [type(child) for child in root.children] == [
        JsonSchemaSection,
        CharacterSection,
        PlayerSection,
        RelationSection,
        BackgroundSection,
        RequirementsSection,
    ]
    assert isinstance(build_dialog_section(), DialogTemplateSection)
    text = root.render(context)
    boundaries = [
        "<preamble>",
        "<json_head_top>",
        "<sprites_header>",
        "<relations_header>",
        "<scene_block_header>",
        "TOOLS",
        "<requirements_header>",
        "<closing>",
        "JSON_REMINDER",
    ]
    assert [text.index(boundary) for boundary in boundaries] == sorted(
        text.index(boundary) for boundary in boundaries
    )


@pytest.mark.parametrize(
    "section_type,markers",
    [
        (JsonSchemaSection, ("<json_head_top>", "<json_foot>")),
        (CharacterSection, ("<sprites_header>", "<profile_header>", "Alice profile")),
        (RelationSection, ("<relations_header>", "<relations_owner>")),
        (BackgroundSection, ("<scene_block_header>", "room: 01", "song: 01")),
        (
            RequirementsSection,
            ("TOOLS", "<requirements_header>", "<closing>", "JSON_REMINDER"),
        ),
    ],
)
def test_major_sections_can_be_disabled_independently(context, section_type, markers):
    root = DialogTemplateSection()
    configured = replace(
        root,
        children=tuple(
            replace(child, enabled=False) if isinstance(child, section_type) else child
            for child in root.children
        ),
    )

    assert all(marker in root.render(context) for marker in markers)
    assert all(marker not in configured.render(context) for marker in markers)
    assert configured.render(context).startswith("<preamble>")
    assert all(child.enabled for child in root.children)


def test_root_can_be_reused_with_new_context_and_disabled_as_a_whole(context):
    root = DialogTemplateSection()
    original = root.render(context)
    without_background = root.render(replace(context, has_real_background=False))

    assert "<scene_block_header>" in original
    assert "<scene_block_header>" not in without_background
    assert root.render(context) == original

    def unreachable(*_args, **_kwargs):
        pytest.fail("disabled root must not render any section")

    assert (
        replace(root, enabled=False).render(replace(context, translate=unreachable))
        == ""
    )


def test_major_sections_expose_their_runtime_composite_children(context):
    json_children = JsonSchemaSection()._resolve_children(context)
    character_children = CharacterSection()._resolve_children(context)
    background_children = BackgroundSection()._resolve_children(context)
    requirement_children = RequirementsSection()._resolve_children(context)

    assert [child.id for child in json_children] == ["head"]
    assert "<json_head_top>" in json_children[0].text
    assert "<json_foot>" in json_children[0].text
    assert [child.id for child in character_children] == [
        "sprites",
        "profiles",
        "briefs",
    ]
    assert character_children[-1].enabled is False
    assert [child.id for child in background_children] == ["scenes", "music"]
    assert [child.id for child in requirement_children] == [
        "tools",
        "rules",
        "closing",
        "json_reminder",
    ]
    rules = next(child for child in requirement_children if child.id == "rules")
    assert rules.children
    assert all(isinstance(child, Section) for child in rules.children)
    assert any(not child.enabled for child in rules.children)


def test_character_section_uses_briefs_only_for_supporting_characters(context):
    alice = context.characters[0]
    mika = (
        "Mika",
        SimpleNamespace(
            sprites=[],
            emotion_tags="",
            character_brief="Mika brief",
            character_setting="Mika full profile",
        ),
    )
    compact = replace(
        context,
        characters=(alice, mika),
        primary_character_names=frozenset({"Alice"}),
    )

    children = CharacterSection()._resolve_children(compact)
    rendered = CharacterSection().render(compact)

    assert [child.id for child in children] == ["sprites", "profiles", "briefs"]
    assert "Alice profile" in rendered
    assert "Mika brief" in rendered
    assert "Mika full profile" not in rendered


def test_character_section_falls_back_to_setting_when_a_brief_is_missing(context):
    mika = (
        "Mika",
        SimpleNamespace(
            sprites=[],
            emotion_tags="",
            character_setting="Mika fallback profile",
        ),
    )
    compact = replace(
        context,
        characters=(context.characters[0], mika),
        primary_character_names=frozenset({"Alice"}),
    )

    assert "Mika fallback profile" in CharacterSection().render(compact)


def test_compact_brief_keeps_supporting_character_wardrobe_notes(context):
    mika = (
        "Mika",
        SimpleNamespace(
            sprites=[{"group": "School"}, {"group": "Pajamas"}],
            emotion_tags="",
            character_brief="Mika brief",
            character_setting=(
                "Mika full profile\n"
                "Wears School on weekdays.\n"
                "Switches to pajamas only at night."
            ),
        ),
    )
    compact = replace(
        context,
        characters=(context.characters[0], mika),
        primary_character_names=frozenset({"Alice"}),
    )

    rendered = CharacterSection().render(compact)

    assert "Mika brief" in rendered
    assert "<brief_wardrobe_notes>" in rendered
    assert "Wears School on weekdays." in rendered
    assert "Switches to pajamas only at night." in rendered
    assert "Mika full profile" not in rendered


def test_compact_brief_adds_no_wardrobe_notes_for_single_outfit_characters(context):
    mika = (
        "Mika",
        SimpleNamespace(
            sprites=[{"group": "School"}],
            emotion_tags="",
            character_brief="Mika brief",
            character_setting="Wears School on weekdays.",
        ),
    )
    compact = replace(
        context,
        characters=(context.characters[0], mika),
        primary_character_names=frozenset({"Alice"}),
    )

    rendered = CharacterSection().render(compact)

    assert "<brief_wardrobe_notes>" not in rendered
    assert "Wears School on weekdays." not in rendered


def _render_compact_supporting(context, setting):
    xue = (
        "Xue",
        SimpleNamespace(
            sprites=[{"group": "睡衣"}, {"group": "常服"}, {"group": "礼服"}],
            emotion_tags="",
            character_brief="Xue brief",
            character_setting=setting,
        ),
    )
    compact = replace(
        context,
        characters=(context.characters[0], xue),
        primary_character_names=frozenset({"Alice"}),
    )
    return CharacterSection().render(compact)


def test_compact_brief_keeps_wardrobe_keyword_notes_without_group_names(context):
    rendered = _render_compact_supporting(
        context,
        "性格：温柔，有点怕生。\n"
        "喜欢的食物：草莓蛋糕。\n"
        "衣柜约定：睡前必须换成适合休息的服装；外出时穿正式服装。\n"
        "可用分组：睡衣、常服、礼服。",
    )

    assert "<brief_wardrobe_notes>" in rendered
    assert "衣柜约定：睡前必须换成适合休息的服装；外出时穿正式服装。" in rendered
    assert "可用分组：睡衣、常服、礼服。" in rendered
    assert "性格" not in rendered
    assert "喜欢的食物" not in rendered


def test_compact_brief_keeps_a_whole_labelled_wardrobe_paragraph(context):
    rendered = _render_compact_supporting(
        context,
        "性格：温柔。\n"
        "\n"
        "换装约定：\n"
        "在家休息时穿最舒服的那套，\n"
        "参加晚宴时穿最隆重的那套。\n"
        "\n"
        "喜欢的食物：草莓蛋糕。",
    )

    assert "换装约定：\n在家休息时穿最舒服的那套，\n参加晚宴时穿最隆重的那套。" in rendered
    assert "性格" not in rendered
    assert "喜欢的食物" not in rendered


def test_compact_brief_adds_no_wardrobe_notes_when_nothing_matches(context):
    rendered = _render_compact_supporting(
        context,
        "性格：温柔。\n喜欢的食物：草莓蛋糕。",
    )

    assert "Xue brief" in rendered
    assert "<brief_wardrobe_notes>" not in rendered
    assert "性格" not in rendered


def test_semantic_media_mode_uses_vibe_and_omits_numbered_asset_catalogs(context):
    semantic = replace(context, media_selection_mode="semantic")

    rendered = DialogTemplateSection().render(semantic)

    assert "<json_vibe_head_top>" in rendered
    assert "Output field contract" not in rendered
    assert "sprite (string, required)" not in rendered
    assert "<r_vibe>" in rendered
    assert "<r_non_vibe>" in rendered
    assert "<r_scene_vibe>" in rendered
    assert "<r_bgm_vibe>" in rendered
    assert "<sprites_header>" not in rendered
    assert "<scene_block_header>" not in rendered
    assert "<bgm_block_header>" not in rendered
    assert "Alice profile" in rendered


def test_relation_section_renders_when_relationships_are_available(context):
    root = DialogTemplateSection()
    rendered = root.render(context)
    assert "<relations_header>" not in root.render(replace(context, primary_character_names=frozenset()))
    assert rendered.count("<relations_header>") == 1
    assert "<relations_owner>" in rendered
