"""Unit tests for YAML-driven SceneProfileRegistry and strict Open-Closed extensibility."""

from __future__ import annotations

from pathlib import Path
import shutil

import pytest

from core.perception.pacing import SceneActivitySignals
from core.perception.strategies import (
    DEFAULT_SCENES_DIR,
    DuplicateStrategyError,
    ModeResolutionContext,
    ProactiveContext,
    ProactiveCandidate,
    ProactiveDecision,
    SceneProfileLoadError,
    SceneProfileRegistry,
    StrategyConfigError,
    StrategyNotFoundError,
    create_default_scene_registry,
    create_default_strategy_registry,
)


def test_builtin_scenes_auto_discovered_and_resolved() -> None:
    registry = create_default_scene_registry()
    profiles = registry.list_profiles()
    ids = {p.scene_id for p in profiles}
    assert ids == {
        "camera_call",
        "knowledge_video",
        "gaming",
        "reading_work",
        "story_media",
        "idle",
        "casual_media",
    }

    # Alias lookup and bundle instantiation work out of the box.
    assert registry.normalize_scene_id("lecture") == "knowledge_video"
    bundle = registry.resolve_bundle("knowledge")
    assert bundle.profile.scene_id == "knowledge_video"
    assert bundle.ingestion.strategy_id == "text_dominant"
    assert bundle.vlm_perception.strategy_id == "on_demand_snapshot"
    assert bundle.memory.strategy_id == "knowledge_outline"
    assert bundle.freshness.strategy_id == "on_demand_sync_capture"
    assert bundle.context_render.strategy_id == "knowledge_notes"

    # Selectable list excludes internal non-selectable scenes (camera_call, idle).
    selectable_ids = {p.scene_id for p in registry.list_profiles(selectable_only=True)}
    assert "camera_call" not in selectable_ids
    assert "idle" not in selectable_ids
    assert "knowledge_video" in selectable_ids


def test_ocp_drop_in_yaml_scene_and_custom_plugin_strategy_without_core_edits(
    tmp_path: Path,
) -> None:
    # Clone built-in scenes into an isolated temp directory.
    scenes_dir = tmp_path / "scenes"
    shutil.copytree(DEFAULT_SCENES_DIR, scenes_dir)

    # Register a new plugin proactive strategy without modifying any core module.
    strategy_reg = create_default_strategy_registry()

    @strategy_reg.decorator("proactive", "plugin_chapter_summary_prompt")
    class PluginChapterProactiveStrategy:
        strategy_id = "plugin_chapter_summary_prompt"

        def __init__(self, *, min_salience: float = 0.55) -> None:
            self.min_salience = float(min_salience)

        def is_still_fresh(self, candidate: ProactiveCandidate, now: float) -> bool:
            return (now - candidate.created_at) <= 12.0

        def evaluate(self, context: ProactiveContext) -> ProactiveDecision:
            for cand in context.candidates:
                if cand.salience >= self.min_salience:
                    return ProactiveDecision(
                        "speak",
                        "plugin_chapter_trigger",
                        candidate=cand,
                        effective_threshold=self.min_salience,
                        ttl_sec=12.0,
                    )
            return ProactiveDecision("none", "plugin_waiting")

    # Drop a brand-new YAML scene file with higher priority than knowledge_video.
    (scenes_dir / "podcast_study.yaml").write_text(
        """
scene_id: podcast_study
title_key: perception.scene.podcast_study.title
priority: 85
aliases:
  - podcast_deep
match_rules:
  min_subtitle_count_30s: 8
  moods: ["serious"]
strategies:
  mode_resolution: hybrid_cloud_guided
  ingestion: text_dominant
  vlm_perception: on_demand_snapshot
  memory:
    id: knowledge_outline
    params:
      episode_max_chars: 450
  freshness: on_demand_sync_capture
  proactive:
    - id: plugin_chapter_summary_prompt
      params:
        min_salience: 0.50
  context_render: knowledge_notes
""".strip(),
        encoding="utf-8",
    )

    scene_reg = SceneProfileRegistry(strategy_reg)
    scene_reg.load_directory(scenes_dir)

    assert scene_reg.normalize_scene_id("podcast_deep") == "podcast_study"
    mode_result, bundle = scene_reg.resolve_for_context(
        ModeResolutionContext(
            signals=SceneActivitySignals(subtitle_count_30s=9, mood="serious"),
            now=200.0,
        )
    )
    assert mode_result.scene_id == "podcast_study"
    assert bundle.memory.policy_spec().episode_max_chars == 450
    verdict = bundle.proactive.evaluate(
        ProactiveContext(
            now=100.0,
            wall_now=1000.0,
            candidates=(ProactiveCandidate("c1", "新章节开始", 0.52, created_at=99.0),),
        )
    )
    assert verdict.action == "speak"
    assert verdict.reason == "plugin_chapter_trigger"


def test_registry_rejects_duplicate_strategy_and_invalid_yaml(tmp_path: Path) -> None:
    strategy_reg = create_default_strategy_registry()
    with pytest.raises(DuplicateStrategyError):
        strategy_reg.register("ingestion", "text_dominant", lambda: None)

    with pytest.raises(StrategyNotFoundError):
        strategy_reg.create("ingestion", "nonexistent_strategy")

    with pytest.raises(StrategyConfigError):
        strategy_reg.create("ingestion", "text_dominant", {"unknown_param": 123})

    bad_dir = tmp_path / "bad_scenes"
    bad_dir.mkdir()
    bad_yaml = bad_dir / "broken.yaml"
    bad_yaml.write_text(
        """
scene_id: broken_scene
title_key: broken.title
strategies:
  ingestion: unknown_ingestion_id
  vlm_perception: slim_2b_gguf
  memory: episodic_story
  freshness: direct_cache_snapshot
  proactive: []
  context_render: now_first_inverted_pyramid
""".strip(),
        encoding="utf-8",
    )
    scene_reg = SceneProfileRegistry(strategy_reg)
    with pytest.raises(SceneProfileLoadError, match="Unknown strategy"):
        scene_reg.load_file(bad_yaml)

    # Leading underscore files are intentionally ignored (templates/examples).
    (bad_dir / "_ignored_template.yaml").write_text("not: [valid", encoding="utf-8")
    bad_yaml.unlink()
    assert scene_reg.load_directory(bad_dir) == ()
