"""Unit tests covering all 7 Perception Strategy Protocols and 27 concrete implementations."""

from __future__ import annotations

import pytest

from core.perception.models import VisionEpisode
from core.perception.pacing import SceneActivitySignals
from core.perception.strategies import (
    ActionWindowMemoryStrategy,
    AutoSignalHeuristicStrategy,
    BalancedMediaIngestionStrategy,
    BufferWaitOnlyStrategy,
    CameraCallIngestionStrategy,
    CameraLiveRenderStrategy,
    CameraPresenceCheckinStrategy,
    CombatBreatherStrategy,
    CompositeProactiveStrategy,
    ContextRenderInput,
    ContextRenderStrategy,
    DirectCacheSnapshotStrategy,
    EpisodicStoryMemoryStrategy,
    FreshnessContext,
    FreshnessStrategy,
    FullVlmStrategy,
    HighlightImmediateStrategy,
    HybridCloudGuidedStrategy,
    IngestionContext,
    IngestionStrategy,
    KnowledgeNotesRenderStrategy,
    KnowledgeOutlineMemoryStrategy,
    KnowledgePointPauseStrategy,
    LiveBubblePauseSpeakStrategy,
    ManualPinnedModeStrategy,
    MemoryCompactionInput,
    MemoryStrategy,
    ModeResolutionContext,
    ModeResolutionStrategy,
    NowFirstInvertedPyramidRenderStrategy,
    OnDemandSnapshotVlmStrategy,
    OnDemandSyncCaptureStrategy,
    ProactiveCandidate,
    ProactiveContext,
    ProactiveStrategy,
    ReadingFocusMemoryStrategy,
    SceneMatchRules,
    SceneProfileSpec,
    Slim2bGgufVlmStrategy,
    StoryCompanionRenderStrategy,
    STRATEGY_KINDS,
    StrictFreshnessDropStrategy,
    TextDominantIngestionStrategy,
    VisualActionIngestionStrategy,
    VlmDecisionContext,
    VlmPerceptionStrategy,
    create_default_strategy_registry,
)


def test_default_strategy_registry_registers_all_27_builtin_strategies() -> None:
    registry = create_default_strategy_registry()
    catalog = registry.list_all()
    assert set(catalog.keys()) == set(STRATEGY_KINDS)
    assert len(catalog["mode_resolution"]) == 3
    assert len(catalog["ingestion"]) == 4
    assert len(catalog["vlm_perception"]) == 3
    assert len(catalog["memory"]) == 4
    assert len(catalog["freshness"]) == 3
    assert len(catalog["proactive"]) == 6
    assert len(catalog["context_render"]) == 4
    assert sum(len(ids) for ids in catalog.values()) == 27


def test_s1_mode_resolution_strategies_protocol_and_behavior() -> None:
    profiles = (
        SceneProfileSpec(
            scene_id="knowledge_video",
            title_key="t1",
            priority=80,
            aliases=("knowledge",),
            match_rules=SceneMatchRules(min_subtitle_count_30s=5, has_active_game=False),
        ),
        SceneProfileSpec(
            scene_id="story_media",
            title_key="t2",
            priority=60,
            match_rules=SceneMatchRules(explicit_scenes=("story_media",)),
        ),
        SceneProfileSpec(
            scene_id="casual_media",
            title_key="t3",
            priority=40,
            match_rules=SceneMatchRules(default_fallback=True),
        ),
    )

    manual = ManualPinnedModeStrategy()
    assert isinstance(manual, ModeResolutionStrategy)
    pinned_res = manual.resolve(
        ModeResolutionContext(signals=SceneActivitySignals(), pinned_scene="knowledge"),
        profiles,
    )
    assert pinned_res.scene_id == "knowledge_video"
    assert pinned_res.source == "manual"

    heuristic = AutoSignalHeuristicStrategy(hysteresis_sec=10.0)
    assert isinstance(heuristic, ModeResolutionStrategy)
    matched = heuristic.resolve(
        ModeResolutionContext(
            signals=SceneActivitySignals(subtitle_count_30s=6, active_game=""),
            now=100.0,
        ),
        profiles,
    )
    assert matched.scene_id == "knowledge_video"
    # Hysteresis keeps current scene within hysteresis_sec window.
    held = heuristic.resolve(
        ModeResolutionContext(
            signals=SceneActivitySignals(explicit_scene="story_media"),
            current_scene="knowledge_video",
            current_scene_since=95.0,
            now=100.0,
        ),
        profiles,
    )
    assert held.scene_id == "knowledge_video"
    assert held.reason == "hysteresis_hold"

    hybrid = HybridCloudGuidedStrategy(hysteresis_sec=8.0, high_priority_cutoff=70)
    assert isinstance(hybrid, ModeResolutionStrategy)
    cloud_res = hybrid.resolve(
        ModeResolutionContext(
            signals=SceneActivitySignals(cloud_scene="story_media"),
            now=100.0,
        ),
        profiles,
    )
    assert cloud_res.scene_id == "story_media"
    assert cloud_res.source == "cloud_guidance"


def test_s2_ingestion_strategies() -> None:
    text_dom = TextDominantIngestionStrategy()
    assert isinstance(text_dom, IngestionStrategy)
    quiet_talk = text_dom.plan_ingestion(
        IngestionContext(frame_diff=0.09, seconds_since_last_vlm=8.0, ocr_enabled=True)
    )
    assert quiet_talk.run_ocr is True
    assert quiet_talk.run_vlm is False
    assert quiet_talk.ocr_scope_mode == "bottom"

    slide_flip = text_dom.plan_ingestion(
        IngestionContext(frame_diff=0.30, seconds_since_last_vlm=8.0, ocr_enabled=True)
    )
    assert slide_flip.run_vlm is True
    assert slide_flip.ocr_scope_mode == "full"

    media = BalancedMediaIngestionStrategy()
    assert isinstance(media, IngestionStrategy)
    assert media.plan_ingestion(
        IngestionContext(frame_diff=0.07, seconds_since_last_vlm=2.5)
    ).run_vlm is True

    action = VisualActionIngestionStrategy()
    assert isinstance(action, IngestionStrategy)
    action_plan = action.plan_ingestion(
        IngestionContext(frame_diff=0.05, seconds_since_last_vlm=1.5)
    )
    assert action_plan.run_vlm is True
    assert action_plan.accept_game_events is True

    cam = CameraCallIngestionStrategy()
    assert isinstance(cam, IngestionStrategy)
    cam_plan = cam.plan_ingestion(
        IngestionContext(frame_diff=0.05, seconds_since_last_vlm=2.0, ocr_enabled=True)
    )
    assert cam_plan.run_ocr is False
    assert cam_plan.accept_game_events is False
    cam_idle = cam.plan_ingestion(
        IngestionContext(frame_diff=0.0, seconds_since_last_vlm=12.0, ocr_enabled=True)
    )
    assert cam_idle.run_vlm is True
    assert cam_idle.reason == "camera_idle_refresh"


def test_s3_vlm_perception_strategies_slim_and_ondemand() -> None:
    slim = Slim2bGgufVlmStrategy()
    assert isinstance(slim, VlmPerceptionStrategy)
    plan = slim.plan_request(VlmDecisionContext(has_frame=True, is_gguf=True))
    assert plan.should_invoke is True
    assert plan.include_sprite_choices is False
    assert plan.include_reflex_instructions is False
    assert plan.response_format is not None
    props = plan.response_format["json_schema"]["schema"]["properties"]
    assert list(props.keys())[0] == "digest"
    assert "knowledge_video" in props["scene"]["enum"]
    assert plan.response_format["json_schema"]["schema"]["required"] == [
        "digest",
        "change",
        "scene",
        "mood",
        "importance",
    ]
    normalized = slim.normalize_result(
        {
            "digest": "PPT 切换为线性代数特征值推导",
            "change": "cut",
            "scene": "reading_work",
            "mood": "calm",
            "importance": "notable",
        },
        latency_ms=420.0,
    )
    assert normalized.salience == pytest.approx(0.78)
    assert normalized.visual_change == "cut"
    assert normalized.reflex.act is False

    k_norm = slim.normalize_result(
        {
            "digest": "板书写出拉格朗日方程",
            "change": "detail",
            "scene": "knowledge_video",
            "mood": "calm",
            "importance": "low",
        }
    )
    assert k_norm.scene == "knowledge_video"

    full = FullVlmStrategy()
    assert isinstance(full, VlmPerceptionStrategy)
    full_plan = full.plan_request(VlmDecisionContext(has_frame=True, is_gguf=False))
    assert full_plan.response_format is not None
    assert "knowledge_video" in full_plan.response_format["json_schema"]["schema"]["properties"]["scene"]["enum"]
    assert full_plan.include_sprite_choices is True
    assert full_plan.include_reflex_instructions is True
    full_norm = full.normalize_result(
        {
            "scene": "combat",
            "mood": "tense",
            "visual_change": "cut",
            "digest": "Boss 蓄力大招",
            "salience": 0.96,
            "player_busy": True,
            "reflex": {"sprite_id": 6, "bark": "小心这一击！"},
        }
    )
    assert full_norm.reflex.act is True
    assert full_norm.reflex.sprite_id == 6
    assert full_norm.player_busy is True

    on_demand = OnDemandSnapshotVlmStrategy()
    assert isinstance(on_demand, VlmPerceptionStrategy)
    assert on_demand.plan_request(VlmDecisionContext(is_user_query=False, page_changed=False)).should_invoke is False
    assert on_demand.plan_request(VlmDecisionContext(is_user_query=True, page_changed=False)).should_invoke is True
    assert on_demand.plan_request(VlmDecisionContext(is_user_query=False, page_changed=True)).should_invoke is True


def test_s4_memory_strategies_compaction_and_recall() -> None:
    knowledge = KnowledgeOutlineMemoryStrategy()
    assert isinstance(knowledge, MemoryStrategy)
    spec = knowledge.policy_spec()
    assert spec.live_window_sec == 240.0
    assert spec.keep_visual_slot_in_summary is False
    assert spec.episode_max_chars == 400

    assert knowledge.should_compact(
        MemoryCompactionInput(staged_item_count=20, staged_char_count=300, seconds_since_last_summary=90.0)
    ).should_compact is False
    assert knowledge.should_compact(
        MemoryCompactionInput(staged_item_count=12, staged_char_count=1500, seconds_since_last_summary=90.0)
    ).should_compact is True
    assert knowledge.should_compact(
        MemoryCompactionInput(
            staged_item_count=5,
            staged_char_count=450,
            seconds_since_last_summary=60.0,
            page_or_topic_changed=True,
        )
    ).should_compact is True

    episodes = [
        VisionEpisode(1, 0.0, 100.0, "第一部分讲解牛顿力学基本定律与惯性参考系"),
        VisionEpisode(2, 100.0, 200.0, "第二部分推导拉格朗日方程与最小作用量原理"),
        VisionEpisode(3, 200.0, 300.0, "第三部分总结量子力学波函数测量公设"),
    ]
    recalled = knowledge.select_episodes_for_recall(episodes, query="拉格朗日方程怎么推导的？")
    assert episodes[1] in recalled
    assert recalled[-1] == episodes[2]

    for cls in (EpisodicStoryMemoryStrategy, ActionWindowMemoryStrategy, ReadingFocusMemoryStrategy):
        assert isinstance(cls(), MemoryStrategy)


def test_s5_freshness_strategies() -> None:
    sync_cap = OnDemandSyncCaptureStrategy(stale_after_sec=1.5, max_wait_sec=1.2)
    assert isinstance(sync_cap, FreshnessStrategy)
    stale_plan = sync_cap.plan_freshness(
        FreshnessContext(
            source="user",
            user_query="现在屏幕这页讲什么？",
            seconds_since_last_frame=2.5,
            screen_share_active=True,
        )
    )
    assert stale_plan.request_fresh_capture is True
    assert stale_plan.wait_for_buffer is True
    assert stale_plan.max_wait_sec == pytest.approx(1.2)
    assert stale_plan.focus_recent_only is True

    wait_only = BufferWaitOnlyStrategy(max_wait_sec=0.9)
    assert isinstance(wait_only, FreshnessStrategy)
    assert wait_only.plan_freshness(FreshnessContext(has_dirty_buffer=True)).request_fresh_capture is False
    assert wait_only.plan_freshness(FreshnessContext(has_dirty_buffer=True)).wait_for_buffer is True

    direct = DirectCacheSnapshotStrategy()
    assert isinstance(direct, FreshnessStrategy)
    direct_plan = direct.plan_freshness(FreshnessContext(has_dirty_buffer=True))
    assert direct_plan.request_fresh_capture is False
    assert direct_plan.wait_for_buffer is False


def test_s6_proactive_strategies_and_composite() -> None:
    strict = StrictFreshnessDropStrategy(ttl_sec=7.0, allow_without_audio=True)
    assert isinstance(strict, ProactiveStrategy)
    stale_cand = ProactiveCandidate("e1", "10秒前的旧画面", 0.92, created_at=90.0)
    fresh_cand = ProactiveCandidate("e2", "刚刚发生的新画面", 0.87, created_at=98.5)
    assert strict.is_still_fresh(stale_cand, now=100.0) is False
    assert strict.is_still_fresh(fresh_cand, now=100.0) is True
    verdict = strict.evaluate(
        ProactiveContext(now=100.0, wall_now=1000.0, candidates=(stale_cand, fresh_cand), screen_audio="quiet")
    )
    assert verdict.action == "speak"
    assert verdict.candidate == fresh_cand

    live_bubble = LiveBubblePauseSpeakStrategy(ttl_sec=8.0, bubble_threshold=0.45)
    assert isinstance(live_bubble, ProactiveStrategy)
    assert live_bubble.evaluate(
        ProactiveContext(
            now=100.0,
            wall_now=1000.0,
            candidates=(ProactiveCandidate("e3", "有趣细节", 0.65, created_at=99.0),),
            screen_audio="playing",
        )
    ).action == "bubble_only"

    knowledge_pause = KnowledgePointPauseStrategy(ttl_sec=10.0)
    assert isinstance(knowledge_pause, ProactiveStrategy)
    assert knowledge_pause.evaluate(
        ProactiveContext(
            now=100.0,
            wall_now=1000.0,
            candidates=(ProactiveCandidate("e4", "核心结论", 0.60, created_at=98.0, is_topic_pause=True),),
            screen_audio="stopped",
        )
    ).action == "speak"

    hl_strategy = HighlightImmediateStrategy(ttl_sec=15.0, min_salience=0.60)
    assert isinstance(hl_strategy, ProactiveStrategy)
    combat_strategy = CombatBreatherStrategy()
    assert isinstance(combat_strategy, ProactiveStrategy)
    assert combat_strategy.evaluate(
        ProactiveContext(
            now=100.0,
            wall_now=1000.0,
            candidates=(ProactiveCandidate("e5", "Boss倒地", 0.72, created_at=98.0),),
            post_combat_breather=True,
        )
    ).action == "speak"

    composite = CompositeProactiveStrategy((hl_strategy, live_bubble))
    # Highlight wins immediately even while screen audio is playing.
    hl_cand = ProactiveCandidate("h1", "划选文本", 0.72, created_at=98.0, is_highlight=True)
    comp_verdict = composite.evaluate(
        ProactiveContext(now=100.0, wall_now=1000.0, candidates=(hl_cand,), screen_audio="playing")
    )
    assert comp_verdict.action == "speak"
    assert comp_verdict.reason == "highlight_focus"

    checkin = CameraPresenceCheckinStrategy(ttl_sec=18.0, min_salience=0.35, min_silence_sec=6.0)
    assert isinstance(checkin, ProactiveStrategy)
    low_obs = ProactiveCandidate("c1", "对方坐在桌前低头看屏幕", 0.45, created_at=94.0)
    assert checkin.evaluate(
        ProactiveContext(now=100.0, wall_now=1000.0, candidates=(low_obs,), seconds_since_last_turn=4.0)
    ).reason == "camera_checkin_silence_wait"
    cam_verdict = checkin.evaluate(
        ProactiveContext(now=100.0, wall_now=1000.0, candidates=(low_obs,), seconds_since_last_turn=8.0)
    )
    assert cam_verdict.action == "speak"
    assert cam_verdict.reason == "camera_presence_checkin"


def test_s7_context_render_strategies_ordering_and_noise_suppression() -> None:
    from ai.llm.template.perception import (
        PERCEPTION_CONTEXT_SENTINEL,
        render_structured_rp_perception_context,
    )

    sample_input = ContextRenderInput(
        now=1000.0,
        current_visual="主播坐在桌前比划手势",
        current_text="最小作用量原理意味着 {delta_S} = 0",
        current_text_source="subtitle",
        current_age_sec=1.0,
        recent_visuals=("讲师看向屏幕",),
        recent_texts=(("subtitle", "前面提到拉格朗日量 L = T - V"),),
        episodes=(VisionEpisode(1, 0.0, 200.0, "前面介绍了经典力学背景"),),
        overall_summary="本视频讲解分析力学核心推导",
        active_game="PhysicsCourse",
    )

    pyramid = NowFirstInvertedPyramidRenderStrategy()
    assert isinstance(pyramid, ContextRenderStrategy)
    out = pyramid.render(sample_input)
    assert out.has_content is True
    assert [sec.kind for sec in out.sections] == ["now", "recent", "archive"]
    assert [sec.heading_key for sec in out.sections] == [
        "perception.ctx_section_now",
        "perception.ctx_section_recent",
        "perception.ctx_section_archive",
    ]
    assert [item.kind for item in out.sections[0].items] == ["screen", "text"]

    en_prompt = render_structured_rp_perception_context(out, locale="en")
    assert PERCEPTION_CONTEXT_SENTINEL in en_prompt
    assert "[NOW]" in en_prompt
    assert "[RECENT]" in en_prompt
    assert "[ARCHIVE - Background only]" in en_prompt
    assert "{delta_S} = 0" in en_prompt
    assert en_prompt.index("[NOW]") < en_prompt.index("[RECENT]") < en_prompt.index("[ARCHIVE")

    zh_prompt = render_structured_rp_perception_context(out, locale="zh_CN")
    ja_prompt = render_structured_rp_perception_context(out, locale="ja")
    assert "【此刻】" in zh_prompt and "[画面]" in zh_prompt and "[字幕]" in zh_prompt
    assert "【現在】" in ja_prompt and "[全体要約]" in ja_prompt

    knowledge_render = KnowledgeNotesRenderStrategy(suppress_visual_noise=True)
    assert isinstance(knowledge_render, ContextRenderStrategy)
    k_out = knowledge_render.render(sample_input)
    assert k_out.omitted_visual_noise is True
    assert [sec.kind for sec in k_out.sections] == ["now", "recent_transcript", "knowledge_notes"]
    assert all("比划手势" not in item.text for sec in k_out.sections for item in sec.items)
    k_prompt = render_structured_rp_perception_context(k_out, locale="en")
    assert "比划手势" not in k_prompt
    assert k_prompt.index("[NOW]") < k_prompt.index("[RECENT TRANSCRIPT]") < k_prompt.index("[KNOWLEDGE NOTES]")

    # Immediate user query strips archive section cleanly.
    recent_only_out = knowledge_render.render(
        ContextRenderInput(
            now=1000.0,
            current_text="当前公式 E = mc^2",
            episodes=sample_input.episodes,
            overall_summary=sample_input.overall_summary,
            focus_recent_only=True,
        )
    )
    assert [sec.kind for sec in recent_only_out.sections] == ["now"]

    story = StoryCompanionRenderStrategy()
    assert isinstance(story, ContextRenderStrategy)
    story_out = story.render(sample_input)
    assert [sec.kind for sec in story_out.sections] == ["now", "recent", "story_archive"]
    assert "[STORY ARCHIVE]" in render_structured_rp_perception_context(story_out, locale="en")

    cam = CameraLiveRenderStrategy()
    assert isinstance(cam, ContextRenderStrategy)
    cam_out = cam.render(sample_input)
    assert cam_out.video_call_active is True
    assert [sec.kind for sec in cam_out.sections] == ["now", "recent"]
    cam_prompt = render_structured_rp_perception_context(cam_out, locale="en")
    assert "[NOW]" in cam_prompt
    assert "最小作用量原理" not in cam_prompt
    assert "[ARCHIVE" not in cam_prompt
