"""End-to-end runtime wiring tests for S1–S7 Perception strategies and YAML scene registry."""

from __future__ import annotations

import base64
import json
from pathlib import Path
import shutil
import struct
import threading
import time
from types import SimpleNamespace
from unittest.mock import patch
import zlib

import pytest

from ai.llm.template.perception import build_perception_translator
from ai.memory.rule_recall_planner import _extract_perception_clauses
from ai.perception.cloud_summary import summarize_vision_window
from ai.perception.decision_client import PerceptionDecisionClient
from application.perception.coordinator import PerceptionCoordinator
from application.perception.hooks import PerceptionAutoHooks
from config.providers.perception import GGUF_MODEL_ID
from core.perception.gatekeeper import PerceptionGatekeeper
from core.perception.models import (
    PerceptionConfig,
    PerceptionDigestResult,
    PerceptionFrame,
    RawPerceptionSnapshot,
)
from core.perception.strategies import (
    DEFAULT_SCENES_DIR,
    ProactiveCandidate,
    ProactiveContext,
    ProactiveDecision,
    SceneProfileRegistry,
    create_default_strategy_registry,
)
from frontend_bridge_core.routes.perception_routes import (
    _perception_set_scene,
    _perception_status,
)


def _make_valid_png_b64() -> str:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", 2, 2, 8, 2, 0, 0, 0)
    raw = b"".join([b"\x00" + b"\xff\x00\x00\x00\xff\x00" for _ in range(2)])
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")
    return base64.b64encode(png).decode("ascii")


_VALID_PNG_B64 = _make_valid_png_b64()


def test_knowledge_video_end_to_end_pipeline_s1_s2_s3_s4_s7() -> None:
    """Verify knowledge_video suppresses talking-head noise, compacts by chars, and recalls by query."""
    vlm_calls: list[dict[str, object]] = []

    class _KnowledgeStubClient:
        def read_screen_text(self, _frame: PerceptionFrame, _cfg: PerceptionConfig) -> str:
            return "拉格朗日量定义为动能减去势能，即 L = T - V。"

        def decide(self, snapshot: RawPerceptionSnapshot, _cfg: PerceptionConfig, **kwargs: object) -> PerceptionDigestResult:
            vlm_calls.append({"snapshot": snapshot, "kwargs": kwargs})
            return PerceptionDigestResult(
                digest="讲师坐在桌前比划手势讲解PPT",
                scene="knowledge_video",
                mood="calm",
                visual_change="detail",
                salience=0.45,
            )

    coordinator = PerceptionCoordinator(
        get_api_config=lambda: SimpleNamespace(
            perception_enabled=True,
            perception_interval_sec=0.4,
            perception_ocr_enabled=True,
            perception_ocr_interval_sec=0.2,
            perception_salience_threshold=0.85,
        ),
        resolve_character=lambda: None,
        is_chat_busy=lambda: False,
        apply_reflex=lambda *_args: None,
        enqueue_proactive_turn=lambda _prompt: False,
        decision_client=_KnowledgeStubClient(),  # type: ignore[arg-type]
    )
    coordinator.set_pinned_scene("knowledge_video")
    assert coordinator.strategy_runtime.active_scene_id == "knowledge_video"
    assert coordinator.rp_input_cache.effective_live_window_sec() == 240.0
    assert coordinator.rp_input_cache._subtitles.max_items == 160
    assert coordinator.rp_input_cache._subtitles.max_chars == 2200

    coordinator.start()
    try:
        # 1) Initial frame runs; subsequent low-diff talking-head frame is gated out by S2 `text_dominant`.
        coordinator.ingest({"source": "screen_share", "screenShareActive": True, "imageBase64": "AAAA", "frameDiff": 0.40})
        coordinator.wait_for_buffered_context(timeout=2.0)
        assert len(vlm_calls) == 1

        coordinator.ingest({"source": "screen_share", "imageBase64": "BBBB", "frameDiff": 0.05})
        assert coordinator.raw_buffer.stats()["hasPendingFrame"] is False
        assert len(vlm_calls) == 1

        # 2) S4 char-based compaction + visual-slot omission in knowledge summaries.
        now = time.time()
        cache = coordinator.rp_input_cache
        for idx in range(18):
            cache.record_screen_text(
                f"第{idx}段推导：最小作用量原理要求泛函变分δS=0，从而导出欧拉拉格朗日方程与守恒律" + "细节说明" * 10,
                captured_at=now - 500.0 + idx,
            )
        cache.record_decision(
            PerceptionDigestResult(digest="讲师低头看讲稿并端起水杯", visual_change="detail", salience=0.2, created_at=now - 490.0)
        )
        job = cache.prepare_summary_job(now=now)
        assert job is not None
        assert job["keep_visual_slot_in_summary"] is False
        assert job["minute_max_chars"] == 400
        assert job["overall_max_chars"] == 800
        summary = summarize_vision_window(job, cloud_complete=None)
        assert "字幕：" in summary.minute_summary
        assert "画面：" not in summary.minute_summary
        assert "端起水杯" not in summary.minute_summary

        # 3) S4 keyword-based episode recall + S7 KnowledgeNotesRenderStrategy strips talking-head noise.
        cache.append_episode("前半段讲解了热力学第二定律与熵增原理", start_ts=now - 900.0, end_ts=now - 700.0)
        cache.append_episode("中段详细推导了拉格朗日量与最小作用量原理", start_ts=now - 690.0, end_ts=now - 500.0)
        for idx in range(6):
            cache.append_episode(f"后续杂项章节 #{idx} 讨论习题解答", start_ts=now - 450.0 + idx * 10, end_ts=now - 440.0 + idx * 10)
        cache.record_decision(
            PerceptionDigestResult(digest="讲师对着镜头微笑点头", visual_change="detail", salience=0.3, created_at=now - 2.0)
        )
        cache.record_screen_text("我们来看哈密顿正则方程的形式。", captured_at=now - 1.0)

        rendered = cache.take_turn_context(
            turn_id="q-lagrange",
            allow_consumed_context=True,
            user_query="前面讲的拉格朗日量和最小作用量原理能再解释一下吗？",
        )
        assert "【此刻】" in rendered
        assert "哈密顿正则方程" in rendered
        assert "【知识要点回顾】" in rendered
        assert "最小作用量原理" in rendered
        assert "微笑点头" not in rendered

        rendered_en = cache.take_turn_context(
            turn_id="q-lagrange-en",
            allow_consumed_context=True,
            translate=build_perception_translator("en"),
            user_query="前面讲的拉格朗日量和最小作用量原理能再解释一下吗？",
        )
        assert "[NOW]" in rendered_en
        assert "[KNOWLEDGE NOTES]" in rendered_en
        assert "微笑点头" not in rendered_en

        rendered_ja = cache.take_turn_context(
            turn_id="q-lagrange-ja",
            allow_consumed_context=True,
            translate=build_perception_translator("ja"),
            user_query="前面讲的拉格朗日量和最小作用量原理能再解释一下吗？",
        )
        assert "【現在】" in rendered_ja
        assert "【知識ノート】" in rendered_ja
        assert "微笑点头" not in rendered_ja

        for text in (rendered, rendered_en, rendered_ja):
            clauses = _extract_perception_clauses(text, max_clauses=30)
            assert any("哈密顿正则方程" in c for c in clauses)
            assert all(
                c not in {"【此刻】", "[NOW]", "【現在】", "【知识要点回顾】", "[KNOWLEDGE NOTES]", "【知識ノート】"}
                for c in clauses
            )
    finally:
        coordinator.stop(timeout=2.0)


def test_gguf_s3_slim_schema_sent_over_http_and_normalized() -> None:
    """Verify GGUF model sends S3 5-field slim json_schema and normalizes discrete importance."""
    captured_bodies: list[dict[str, object]] = []

    class _SlimJsonResponse:
        headers = {"Content-Type": "application/json"}

        def __enter__(self) -> "_SlimJsonResponse":
            return self

        def __exit__(self, *_args: object) -> None:
            return None

        def read(self) -> bytes:
            slim_content = json.dumps(
                {
                    "digest": "角色进入Boss房间，血条出现在屏幕底部",
                    "change": "cut",
                    "scene": "combat",
                    "mood": "tense",
                    "importance": "notable",
                },
                ensure_ascii=False,
            )
            return json.dumps({"choices": [{"message": {"content": slim_content}}]}).encode("utf-8")

    def _fake_open(_self: object, req: object, timeout: float = 0.0) -> _SlimJsonResponse:
        captured_bodies.append(json.loads(req.data.decode("utf-8")))  # type: ignore[attr-defined]
        return _SlimJsonResponse()

    coordinator = PerceptionCoordinator(
        get_api_config=lambda: SimpleNamespace(
            perception_enabled=True,
            perception_use_gguf=True,
            perception_interval_sec=0.4,
            perception_reflex_enabled=True,
            perception_salience_threshold=0.75,
        ),
        resolve_character=lambda: SimpleNamespace(
            name="Alice",
            character_brief="companion",
            sprites=[{"path": "calm.png"}, {"path": "shock.png"}],
            emotion_tags="立绘 1：平静\n立绘 2：惊讶",
        ),
        is_chat_busy=lambda: False,
        apply_reflex=lambda *_args: None,
        enqueue_proactive_turn=lambda _prompt: False,
    )
    assert coordinator.current_config().model == GGUF_MODEL_ID

    with patch.object(PerceptionDecisionClient, "_open", new=_fake_open):
        coordinator.start()
        try:
            coordinator.ingest(
                {
                    "source": "screen_share",
                    "screenShareActive": True,
                    "imageBase64": _VALID_PNG_B64,
                    "mimeType": "image/png",
                    "width": 2,
                    "height": 2,
                    "capturedAtMs": int(time.time() * 1000),
                }
            )
            coordinator.wait_for_buffered_context(timeout=3.0)
        finally:
            coordinator.stop(timeout=2.0)

    decision_bodies = [b for b in captured_bodies if "response_format" in b]
    assert len(decision_bodies) == 1
    rf = decision_bodies[0].get("response_format")
    assert isinstance(rf, dict)
    assert rf["type"] == "json_schema"
    assert rf["json_schema"]["schema"]["required"] == ["digest", "change", "scene", "mood", "importance"]
    assert coordinator.rp_input_cache.current_digest == "角色进入Boss房间，血条出现在屏幕底部"
    assert coordinator.rp_input_cache.latest_salience == pytest.approx(0.78)
    assert coordinator.rp_input_cache.player_busy is True


def test_s5_freshness_triggers_on_demand_capture_and_focus_recent_only() -> None:
    """Verify S5 requests fresh frame on stale user turn, bypasses S2/S3 gate, and strips archive."""
    capture_reasons: list[str] = []
    vlm_frames: list[str] = []
    capture_fired = threading.Event()

    class _FreshnessStubClient:
        def decide(self, snapshot: RawPerceptionSnapshot, _cfg: PerceptionConfig, **_kwargs: object) -> PerceptionDigestResult:
            b64 = snapshot.frame.image_base64 if snapshot.frame else ""
            vlm_frames.append(b64)
            return PerceptionDigestResult(digest=f"实时最新画面:{b64}", visual_change="cut", scene="casual_media", mood="calm", salience=0.6)

    holder: list[PerceptionCoordinator] = []

    def _on_capture_request(reason: str) -> None:
        capture_reasons.append(reason)
        capture_fired.set()
        holder[0].ingest({"source": "screen_share", "imageBase64": "FRESH_FRAME", "frameDiff": 0.02, "capturedAtMs": int(time.time() * 1000)})

    coordinator = PerceptionCoordinator(
        get_api_config=lambda: SimpleNamespace(perception_enabled=True, perception_interval_sec=5.0, perception_ocr_enabled=False),
        resolve_character=lambda: None,
        is_chat_busy=lambda: False,
        apply_reflex=lambda *_args: None,
        enqueue_proactive_turn=lambda _prompt: False,
        decision_client=_FreshnessStubClient(),  # type: ignore[arg-type]
        request_fresh_capture=_on_capture_request,
    )
    holder.append(coordinator)
    coordinator.set_pinned_scene("casual_media")
    hooks = PerceptionAutoHooks(
        rp_input_cache=coordinator.rp_input_cache,
        gatekeeper=coordinator.gatekeeper,
        is_enabled=coordinator.is_effectively_enabled,
        proactive_threshold=coordinator.proactive_turn_threshold,
        ensure_freshness=lambda src, q: coordinator.ensure_turn_freshness(source=src, user_query=q),
    )

    now = time.time()
    coordinator.rp_input_cache.append_episode("十分钟前讲过的旧章节背景内容", start_ts=now - 600.0, end_ts=now - 500.0)
    coordinator.set_screen_share_active(True)
    coordinator.start()
    try:
        assert hooks.prepare_turn("user-now", "user", user_query="现在屏幕上显示的是什么？")
        assert capture_fired.is_set()
        assert capture_reasons == ["sync_stale_capture"]
        assert "FRESH_FRAME" in vlm_frames
        assert "实时最新画面:FRESH_FRAME" in hooks._turn_context
        assert "旧章节背景内容" not in hooks._turn_context
    finally:
        coordinator.stop(timeout=2.0)


def test_s6_live_bubble_pause_speak_and_strict_ttl_drop() -> None:
    """Verify S6 emits silent bubble while playing, speaks on pause, and drops stale events."""
    clock = [500.0]
    reflex_barks: list[str] = []
    proactive_turns: list[str] = []

    coordinator = PerceptionCoordinator(
        get_api_config=lambda: SimpleNamespace(
            perception_enabled=True,
            perception_reflex_enabled=True,
            perception_reflex_cooldown_sec=1.0,
            perception_proactive_enabled=True,
            perception_proactive_cooldown_sec=5.0,
            perception_salience_threshold=0.85,
        ),
        resolve_character=lambda: SimpleNamespace(name="Nanami", sprites=[], emotion_tags=""),
        is_chat_busy=lambda: False,
        apply_reflex=lambda _name, _sprite, bark: reflex_barks.append(bark),
        enqueue_proactive_turn=lambda prompt: proactive_turns.append(prompt) or True,
        gatekeeper=PerceptionGatekeeper(monotonic_fn=lambda: clock[0]),
    )
    coordinator.set_pinned_scene("story_media")
    coordinator.ingest({"screenShareActive": True, "source": "screen_share", "screenPlaybackAudio": "playing"})

    now = time.time()
    coordinator.rp_input_cache.record_decision(
        PerceptionDigestResult(scene="story_media", visual_change="cut", digest="神秘信封从书中滑落", salience=0.88, created_at=now),
        proactive_threshold=0.85,
    )
    coordinator._maybe_trigger_proactive(coordinator.current_config())
    assert proactive_turns == []
    assert len(reflex_barks) == 1
    assert "神秘信封" in reflex_barks[0]

    coordinator.ingest({"screenShareActive": True, "source": "screen_share", "screenPlaybackAudio": "stopped"})
    assert len(proactive_turns) == 1

    coordinator.rp_input_cache.mark_consumed()
    clock[0] += 30.0
    coordinator.rp_input_cache.record_decision(
        PerceptionDigestResult(scene="story_media", visual_change="cut", digest="二十五秒前的过时剧情画面", salience=0.92, created_at=now - 25.0),
        proactive_threshold=0.85,
    )
    verdict = coordinator.gatekeeper.evaluate(coordinator.rp_input_cache, coordinator.current_config(), screen_audio="stopped")
    assert verdict.allow is False
    assert verdict.reason == "stale_or_empty"


def test_ocp_drop_in_yaml_scene_and_bridge_scene_pin_route_end_to_end(tmp_path: Path) -> None:
    """Verify dropping a YAML scene works live in PerceptionCoordinator + bridge routes + camera override."""
    scenes_dir = tmp_path / "scenes"
    shutil.copytree(DEFAULT_SCENES_DIR, scenes_dir)

    strategy_reg = create_default_strategy_registry()

    @strategy_reg.decorator("proactive", "plugin_quiz_prompt")
    class _PluginQuizProactive:
        strategy_id = "plugin_quiz_prompt"

        def is_still_fresh(self, candidate: ProactiveCandidate, now: float) -> bool:
            return (now - candidate.created_at) <= 15.0

        def evaluate(self, context: ProactiveContext) -> ProactiveDecision:
            for cand in context.candidates:
                if cand.salience >= 0.50:
                    return ProactiveDecision("speak", "plugin_quiz_detected", candidate=cand, effective_threshold=0.50, ttl_sec=15.0)
            return ProactiveDecision("none", "waiting_quiz")

    (scenes_dir / "quiz_study.yaml").write_text(
        """
scene_id: quiz_study
title_key: perception.scene.quiz_study.title
priority: 90
aliases:
  - exam_prep
match_rules:
  explicit_scenes: ["reading_work"]
  moods: ["serious"]
strategies:
  mode_resolution: hybrid_cloud_guided
  ingestion: text_dominant
  vlm_perception: on_demand_snapshot
  memory: knowledge_outline
  freshness: on_demand_sync_capture
  proactive:
    - id: plugin_quiz_prompt
  context_render: knowledge_notes
""".strip(),
        encoding="utf-8",
    )

    scene_reg = SceneProfileRegistry(strategy_reg)
    scene_reg.load_directory(scenes_dir)

    coordinator = PerceptionCoordinator(
        get_api_config=lambda: SimpleNamespace(perception_enabled=True, perception_proactive_enabled=True, perception_salience_threshold=0.85),
        resolve_character=lambda: None,
        is_chat_busy=lambda: False,
        apply_reflex=lambda *_args: None,
        enqueue_proactive_turn=lambda _prompt: True,
        scene_registry=scene_reg,
    )
    coordinator.rp_input_cache.record_decision(
        PerceptionDigestResult(scene="reading_work", mood="serious", digest="屏幕上出现一道微分方程例题", salience=0.60),
        proactive_threshold=0.50,
    )
    verdict = coordinator.gatekeeper.evaluate(coordinator.rp_input_cache, coordinator.current_config(), screen_audio="unavailable")
    assert verdict.allow is True
    assert verdict.reason == "plugin_quiz_detected"
    assert verdict.strategy_scene == "quiz_study"

    status = coordinator.status_snapshot()
    assert status["strategy"]["activeSceneId"] == "quiz_study"
    assert any(s["sceneId"] == "quiz_study" for s in status["strategy"]["availableScenes"])

    # Camera call overrides screen-share manual pin and restores it immediately on hangup.
    coordinator.set_pinned_scene("exam_prep")
    assert coordinator.strategy_runtime.pinned_scene == "quiz_study"
    coordinator.set_video_call_active(True)
    res_cam, _ = coordinator.resolve_strategy_bundle()
    assert res_cam.scene_id == "camera_call"
    coordinator.set_video_call_active(False)
    res_back, _ = coordinator.resolve_strategy_bundle()
    assert res_back.scene_id == "quiz_study"

    # Bridge routes expose auto-discovered scenes and forward pin/unpin commands.
    sent_commands: list[dict[str, object]] = []

    class _FakeStream:
        http_base = "http://127.0.0.1:8787"

        def send_command(self, _sid: str, cmd: dict[str, object]) -> bool:
            sent_commands.append(cmd)
            return True

        def get_snapshot(self, _sid: str) -> dict[str, object]:
            return {"perception": status}

    fake_state = SimpleNamespace(
        config_manager=SimpleNamespace(config=SimpleNamespace(api_config=SimpleNamespace())),
        chat_session={"sessionId": "sess-1"},
        chat_stream=_FakeStream(),
        auth_token="tok",
    )
    status_resp = _perception_status(SimpleNamespace(state=fake_state, query={}))  # type: ignore[arg-type]
    scene_ids = {item["sceneId"] for item in status_resp.data["availableScenes"]}
    assert {"knowledge_video", "casual_media", "story_media", "gaming", "reading_work"} <= scene_ids

    pin_resp = _perception_set_scene(SimpleNamespace(state=fake_state, body={"sceneId": "lecture"}))  # type: ignore[arg-type]
    assert pin_resp.data["pinnedScene"] == "knowledge_video"
    assert sent_commands[-1]["type"] == "perception-scene"
    assert sent_commands[-1]["payload"] == {"sceneId": "knowledge_video"}

    unpin_resp = _perception_set_scene(SimpleNamespace(state=fake_state, body={"sceneId": "auto"}))  # type: ignore[arg-type]
    assert unpin_resp.data["pinnedScene"] is None
    assert sent_commands[-1]["payload"] == {"sceneId": "auto"}
