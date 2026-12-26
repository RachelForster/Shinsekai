"""Regression tests for PR #600 review fixes: S2/S3 admission, OCR scope, cadence, clock, and polling capture."""

from __future__ import annotations

from types import SimpleNamespace
import time

from application.chat.stage_events.dispatch import fold_event_into_snapshot
from application.chat.stage_events.snapshot import make_empty_chat_snapshot
from application.perception.coordinator import PerceptionCoordinator
from application.perception.strategy_wiring import (
    effective_vlm_interval_sec,
    resolve_coordinator_bundle,
    resolve_effective_vlm_plan,
)
from core.perception.models import PerceptionConfig, PerceptionDigestResult


def test_effective_vlm_interval_enforces_strategy_floor_across_all_scenes() -> None:
    coord = PerceptionCoordinator(
        get_api_config=lambda: SimpleNamespace(
            perception_enabled=True,
            perception_interval_sec=0.4,
            perception_reflex_enabled=True,
        ),
        resolve_character=lambda: None,
        is_chat_busy=lambda: False,
        apply_reflex=lambda *_args: None,
        enqueue_proactive_turn=lambda _prompt: False,
    )
    cfg = PerceptionConfig(interval_sec=0.4)

    expected_floors = {
        "casual_media": 2.0,
        "story_media": 2.0,
        "gaming": 1.2,
        "camera_call": 1.5,
        "knowledge_video": 6.0,
        "reading_work": 6.0,
    }
    for scene_id, floor in expected_floors.items():
        coord.set_pinned_scene(scene_id)
        _res, bundle = resolve_coordinator_bundle(coord)
        assert effective_vlm_interval_sec(bundle, cfg, is_user_query=False) == floor
        assert effective_vlm_interval_sec(bundle, cfg, is_user_query=True) == 0.0


def test_s2_planned_ocr_scope_reaches_read_screen_text() -> None:
    observed_scopes: list[str] = []

    class _OcrClient:
        def read_screen_text(self, frame, _cfg) -> str:
            observed_scopes.append(frame.ocr_scope.mode if frame.ocr_scope else "none")
            return "欧拉-拉格朗日方程"

        def decide(self, _snapshot, _cfg, **_kwargs):
            return PerceptionDigestResult(digest="课件页", visual_change="cut", salience=0.2)

    coord = PerceptionCoordinator(
        get_api_config=lambda: SimpleNamespace(
            perception_enabled=True,
            perception_interval_sec=0.4,
            perception_ocr_enabled=True,
            perception_ocr_interval_sec=0.05,
        ),
        resolve_character=lambda: None,
        is_chat_busy=lambda: False,
        apply_reflex=lambda *_args: None,
        enqueue_proactive_turn=lambda _prompt: False,
        decision_client=_OcrClient(),  # type: ignore[arg-type]
    )
    coord.set_pinned_scene("knowledge_video")
    coord.start()
    try:
        # Slide transition (frameDiff=0.35 >= 0.22) upgrades default "bottom" payload scope to "full"
        coord.ingest(
            {
                "source": "screen_share",
                "screenShareActive": True,
                "imageBase64": "SLIDE1",
                "frameDiff": 0.35,
                "ocrScope": {"mode": "bottom"},
            }
        )
        deadline = time.time() + 2.0
        while not observed_scopes and time.time() < deadline:
            time.sleep(0.02)
        assert observed_scopes[0] == "full"

        # Reading work without large slide change selects "cursor" when user scope is "bottom"
        coord.set_pinned_scene("reading_work")
        coord.ingest(
            {
                "source": "screen_share",
                "screenShareActive": True,
                "imageBase64": "READ1",
                "frameDiff": 0.05,
                "ocrScope": {"mode": "bottom"},
            }
        )
        deadline = time.time() + 2.0
        while len(observed_scopes) < 2 and time.time() < deadline:
            time.sleep(0.02)
        assert observed_scopes[-1] == "cursor"

        # Explicit user region scope is never overwritten by strategy defaults
        coord.ingest(
            {
                "source": "screen_share",
                "screenShareActive": True,
                "imageBase64": "REG1",
                "frameDiff": 0.5,
                "ocrScope": {"mode": "region", "region": {"x": 0.1, "y": 0.6, "width": 0.8, "height": 0.2}},
            }
        )
        deadline = time.time() + 2.0
        while len(observed_scopes) < 3 and time.time() < deadline:
            time.sleep(0.02)
        assert observed_scopes[-1] == "region"
    finally:
        coord.stop(timeout=2.0)


def test_telemetry_respects_s2_s3_admission_and_camera_isolation() -> None:
    coord = PerceptionCoordinator(
        get_api_config=lambda: SimpleNamespace(perception_enabled=True, perception_interval_sec=0.4),
        resolve_character=lambda: None,
        is_chat_busy=lambda: False,
        apply_reflex=lambda *_args: None,
        enqueue_proactive_turn=lambda _prompt: False,
    )
    cfg = PerceptionConfig(interval_sec=0.4)

    # Knowledge video rejects structured game telemetry at both ingestion and S3 fallback.
    coord.set_pinned_scene("knowledge_video")
    coord.ingest({"source": "plugin:rpg", "game": "demo_rpg", "event": "level_up"})
    assert coord.raw_buffer.has_dirty() is False
    _res, kv_bundle = resolve_coordinator_bundle(coord)
    _, kv_plan = resolve_effective_vlm_plan(
        kv_bundle,
        cfg,
        has_frame=False,
        has_telemetry=True,
        frame_source="plugin:rpg",
        page_changed=False,
        is_user_query=False,
    )
    assert kv_plan.should_invoke is False

    # Video call isolates camera from frame-less telemetry too.
    coord.set_pinned_scene(None)
    coord.set_video_call_active(True)
    coord.ingest({"source": "plugin:rpg", "game": "demo_rpg", "state": {"hp": 100}})
    assert coord.raw_buffer.has_dirty() is False

    # Standalone game telemetry (without video call / screen share) routes to gaming and is admitted.
    coord.set_video_call_active(False)
    coord.ingest({"source": "plugin:rpg", "game": "demo_rpg", "event": "boss_defeated"})
    assert coord.raw_buffer.has_dirty() is True


def test_skipped_ambient_s3_frame_does_not_advance_inference_clock() -> None:
    vlm_calls: list[str] = []

    class _OnDemandClient:
        def decide(self, snapshot, _cfg, **_kwargs):
            vlm_calls.append(snapshot.frame.image_base64)
            return PerceptionDigestResult(digest="板书更新", visual_change="cut", salience=0.2)

    coord = PerceptionCoordinator(
        get_api_config=lambda: SimpleNamespace(
            perception_enabled=True,
            perception_interval_sec=0.4,
            perception_ocr_enabled=False,
        ),
        resolve_character=lambda: None,
        is_chat_busy=lambda: False,
        apply_reflex=lambda *_args: None,
        enqueue_proactive_turn=lambda _prompt: False,
        decision_client=_OnDemandClient(),  # type: ignore[arg-type]
    )
    coord.set_pinned_scene("reading_work")  # reading_work uses `on_demand_snapshot` (S3)
    coord.start()
    try:
        base_ts = time.time()
        # 1) First frame invokes on_demand_snapshot (previous_frame is None), then rewind clock for test speed.
        coord.ingest(
            {
                "source": "screen_share",
                "screenShareActive": True,
                "imageBase64": "P1",
                "frameDiff": 0.30,
                "capturedAtMs": (base_ts - 2.0) * 1000,
            }
        )
        coord.wait_for_buffered_context()
        assert vlm_calls == ["P1"]
        coord._last_infer_monotonic -= 10.0

        # 2) Ambient micro-change directly ingested to raw_buffer should be skipped by S3 without consuming clock.
        clock_before = coord._last_infer_monotonic
        from core.perception.models import PerceptionFrame

        with coord._lock:
            coord._latest_frame_diff = 0.05
        coord.raw_buffer.ingest_frame(
            PerceptionFrame(
                image_base64="P2_AMBIENT",
                source="screen_share",
                captured_at=base_ts - 1.0,
            )
        )
        coord.wait_for_buffered_context()
        assert vlm_calls == ["P1"]
        assert coord._last_infer_monotonic == clock_before

        # 3) Real page change arriving right after the skipped frame must invoke immediately without throttling.
        coord.ingest(
            {
                "source": "screen_share",
                "screenShareActive": True,
                "imageBase64": "P3_SLIDE",
                "frameDiff": 0.40,
                "capturedAtMs": base_ts * 1000,
            }
        )
        coord.wait_for_buffered_context()
        assert vlm_calls == ["P1", "P3_SLIDE"]
    finally:
        coord.stop(timeout=2.0)


def test_polling_snapshot_folds_perception_capture_request_seq() -> None:
    snap = make_empty_chat_snapshot()
    assert snap["perceptionCaptureRequestSeq"] is None

    snap = fold_event_into_snapshot(snap, {"type": "perception.capture_request", "seq": 11, "reason": "user_query"})
    assert snap["perceptionCaptureRequestSeq"] == 11

    # Subsequent unrelated events or lower seq must not erase or regress the pending capture seq.
    snap = fold_event_into_snapshot(snap, {"type": "status.change", "seq": 12, "status": "idle"})
    snap = fold_event_into_snapshot(snap, {"type": "perception.capture_request", "seq": 9, "reason": "stale"})
    assert snap["perceptionCaptureRequestSeq"] == 11


def test_gguf_slim_prompt_matches_5_field_schema_without_reflex_instructions() -> None:
    import json
    from ai.perception.decision_client import _TEST_IMAGE_BASE64, PerceptionDecisionClient
    from ai.perception.prompts import build_perception_messages
    from config.providers.perception import GGUF_MODEL_ID
    from core.perception.models import PerceptionFrame, RawPerceptionSnapshot
    from core.perception.strategies.vlm_perception import Slim2bGgufVlmStrategy

    vc_msgs = build_perception_messages(
        RawPerceptionSnapshot(
            states={},
            events=(),
            frame=PerceptionFrame(image_base64="CAM1", source="video_call"),
            revision=1,
        ),
        previous_digest="",
        reflex_enabled=False,
        slim_schema=True,
    )
    sys_vc = vc_msgs[0]["content"]
    assert "importance" in sys_vc
    assert '"digest":"","change"' in sys_vc
    assert '"reflex"' not in sys_vc
    assert "camera_call" in sys_vc

    captured: list[dict[str, object]] = []

    class _SlimResp:
        headers = {"Content-Type": "text/event-stream"}

        def __enter__(self) -> "_SlimResp":
            return self

        def __exit__(self, *_args: object) -> None:
            return None

        def __iter__(self):
            payload = {
                "choices": [
                    {
                        "delta": {
                            "content": json.dumps(
                                {
                                    "digest": "对方对着镜头笑着挥手打招呼",
                                    "change": "detail",
                                    "scene": "camera_call",
                                    "mood": "joyful",
                                    "importance": "notable",
                                },
                                ensure_ascii=False,
                            )
                        }
                    }
                ]
            }
            yield f"data: {json.dumps(payload, ensure_ascii=False)}\n\n".encode("utf-8")
            yield b"data: [DONE]\n\n"

    def fake_open(req, timeout=10.0):
        captured.append(json.loads(req.data.decode("utf-8")))
        return _SlimResp()

    coord_tmp = PerceptionCoordinator(
        get_api_config=lambda: SimpleNamespace(perception_enabled=True, perception_use_gguf=True),
        resolve_character=lambda: None,
        is_chat_busy=lambda: False,
        apply_reflex=lambda *_args: None,
        enqueue_proactive_turn=lambda _p: False,
    )
    coord_tmp.set_video_call_active(True)
    _res, vc_bundle = resolve_coordinator_bundle(coord_tmp)
    cfg = PerceptionConfig(model=GGUF_MODEL_ID, ocr_enabled=False, reflex_enabled=False)
    vlm_strat, vlm_plan = resolve_effective_vlm_plan(
        vc_bundle,
        cfg,
        has_frame=True,
        has_telemetry=False,
        frame_source="video_call",
        page_changed=False,
        is_user_query=False,
    )
    client = PerceptionDecisionClient()
    client._open = fake_open  # type: ignore[method-assign]
    result = client.decide(
        RawPerceptionSnapshot(
            states={},
            events=(),
            frame=PerceptionFrame(image_base64=_TEST_IMAGE_BASE64, source="video_call"),
            revision=2,
        ),
        cfg,
        previous_digest="",
        vlm_strategy=vlm_strat,
        vlm_plan=vlm_plan,
    )
    assert result.salience == 0.78
    assert result.importance == "notable"
    assert result.digest == "对方对着镜头笑着挥手打招呼"
    sent_sys = captured[0]["messages"][0]["content"]  # type: ignore[index]
    assert '"reflex"' not in sent_sys
    assert '"digest":"","change"' in sent_sys
    assert captured[0]["response_format"]["json_schema"]["name"] == "perception_decision_slim"  # type: ignore[index]


def test_stopped_audio_pause_in_knowledge_video_passes_proactive_threshold_and_renders() -> None:
    from application.perception.proactive_gate import compute_proactive_turn_threshold

    enqueued: list[str] = []
    coord = PerceptionCoordinator(
        get_api_config=lambda: SimpleNamespace(
            perception_enabled=True,
            perception_proactive_enabled=True,
            perception_salience_threshold=0.85,
            perception_proactive_cooldown_sec=25.0,
        ),
        resolve_character=lambda: None,
        is_chat_busy=lambda: False,
        apply_reflex=lambda *_args: None,
        enqueue_proactive_turn=lambda prompt: (enqueued.append(prompt), True)[1],
    )
    coord.set_pinned_scene("knowledge_video")
    coord.set_screen_share_active(True)
    coord.rp_input_cache.record_screen_text("我们今天来看看费米悖论为什么和大过滤器有关。", captured_at=time.time())
    coord.ingest({"source": "screen_share", "screenShareActive": True, "screenPlaybackAudio": "stopped"})

    assert enqueued
    threshold = compute_proactive_turn_threshold(coord)
    assert threshold == 0.0
    ctx = coord.rp_input_cache.take_turn_context(
        turn_id="pause-1",
        proactive=True,
        salience_threshold=threshold,
    )
    assert "费米悖论" in ctx


def test_knowledge_video_cloud_text_micro_reflex_triggers_on_accumulated_subtitles_and_respects_cooldown() -> None:
    from application.perception.text_reflex_worker import maybe_schedule_text_micro_reflex

    cloud_calls: list[list[dict[str, str]]] = []
    fired_reflexes: list[tuple[str, int | None, str]] = []
    enqueued_turns: list[str] = []

    def fake_cloud(messages: list[dict[str, str]]) -> str:
        cloud_calls.append(messages)
        return '{"sprite_id": 2, "bark": "大过滤器听起来挺让人不安的…"}'

    clock = [1000.0]
    wall = [2000.0]
    coord = PerceptionCoordinator(
        get_api_config=lambda: SimpleNamespace(
            perception_enabled=True,
            perception_reflex_enabled=True,
            perception_reflex_cooldown_sec=15.0,
            perception_proactive_enabled=True,
        ),
        resolve_character=lambda: SimpleNamespace(
            name="狛枝凪斗",
            character_brief="温和却敏锐的超高校级幸运",
            sprites=[{"path": "0.png"}, {"path": "1.png"}],
            emotion_tags="立绘 1：平静\n立绘 2：思考\n",
        ),
        is_chat_busy=lambda: False,
        apply_reflex=lambda name, sprite, bark: fired_reflexes.append((name, sprite, bark)),
        enqueue_proactive_turn=lambda prompt: (enqueued_turns.append(prompt), True)[1],
        cloud_complete=fake_cloud,
    )
    coord.set_pinned_scene("knowledge_video")
    coord.set_screen_share_active(True)
    cfg = coord.current_config()

    # Single channel watermark (< 2 lines) must NOT wake cloud model.
    coord.rp_input_cache.record_screen_text("漫士沉思录", captured_at=wall[0])
    assert maybe_schedule_text_micro_reflex(
        coord, cfg, time_fn=lambda: wall[0], monotonic_fn=lambda: clock[0], run_sync=True
    ) is False
    assert cloud_calls == []

    # Three accumulated OCR subtitle lines should trigger text-only silent reflex + sprite shift.
    coord.rp_input_cache.record_screen_text("人们把射电望远镜对准了同一片天空，", captured_at=wall[0] + 1.0)
    coord.rp_input_cache.record_screen_text("但如果大过滤器的理论是真的，", captured_at=wall[0] + 2.0)
    coord.rp_input_cache.record_screen_text("那宇宙里没有外星人反而更危险。", captured_at=wall[0] + 3.0)
    wall[0] += 3.0
    assert maybe_schedule_text_micro_reflex(
        coord, cfg, time_fn=lambda: wall[0], monotonic_fn=lambda: clock[0], run_sync=True
    ) is True
    assert len(cloud_calls) == 1
    assert all(isinstance(m["content"], str) for m in cloud_calls[0])
    assert fired_reflexes == [("狛枝凪斗", 1, "大过滤器听起来挺让人不安的…")]
    assert enqueued_turns == []

    # Immediate subsequent subtitles within 30s cooldown must be gated.
    clock[0] += 10.0
    wall[0] += 10.0
    coord.rp_input_cache.record_screen_text("这一段接着讨论戴森球和能源消耗，", captured_at=wall[0])
    coord.rp_input_cache.record_screen_text("目前尚未观测到成熟的二级文明。", captured_at=wall[0] + 1.0)
    assert maybe_schedule_text_micro_reflex(
        coord, cfg, time_fn=lambda: wall[0] + 1.0, monotonic_fn=lambda: clock[0], run_sync=True
    ) is False
    assert len(cloud_calls) == 1


def test_camera_call_low_importance_observation_triggers_proactive_checkin() -> None:
    from application.perception.proactive_gate import (
        compute_proactive_turn_threshold,
        maybe_trigger_proactive_turn,
    )

    enqueued: list[str] = []
    coord = PerceptionCoordinator(
        get_api_config=lambda: SimpleNamespace(
            perception_enabled=True,
            perception_proactive_enabled=True,
            perception_salience_threshold=0.85,
            perception_proactive_cooldown_sec=25.0,
        ),
        resolve_character=lambda: None,
        is_chat_busy=lambda: False,
        apply_reflex=lambda *_args: None,
        enqueue_proactive_turn=lambda prompt: (enqueued.append(prompt), True)[1],
    )
    coord.set_video_call_active(True)
    cfg = coord.current_config()
    coord.rp_input_cache.record_decision(
        PerceptionDigestResult(
            digest="对方穿着粉色外套，安静地看着屏幕",
            salience=0.45,
            scene="camera_call",
            visual_change="detail",
        ),
        proactive_threshold=0.71,
    )
    maybe_trigger_proactive_turn(coord, cfg)

    assert len(enqueued) == 1
    threshold = compute_proactive_turn_threshold(coord)
    assert threshold == 0.35
    ctx = coord.rp_input_cache.take_turn_context(
        turn_id="cam-checkin-1",
        proactive=True,
        salience_threshold=threshold,
    )
    assert "粉色外套" in ctx


def test_text_micro_reflex_sees_her_last_six_lines_however_old_they_are() -> None:
    from application.perception.text_reflex_worker import maybe_schedule_text_micro_reflex

    prompts: list[str] = []

    def fake_cloud(messages: list[dict[str, str]]) -> str:
        prompts.append("\n".join(message["content"] for message in messages))
        return '{"sprite_id": null, "bark": null}'

    coord = PerceptionCoordinator(
        get_api_config=lambda: SimpleNamespace(perception_enabled=True, perception_reflex_enabled=True),
        resolve_character=lambda: SimpleNamespace(name="狛枝凪斗", character_brief="", sprites=[], emotion_tags=""),
        is_chat_busy=lambda: False,
        apply_reflex=lambda *_args: None,
        enqueue_proactive_turn=lambda _prompt: True,
        cloud_complete=fake_cloud,
    )
    coord.set_pinned_scene("knowledge_video")
    coord.set_screen_share_active(True)
    lines = ["戴森球太费料了", "射电望远镜好忙", "外星人在装睡", "过滤器堵住了", "信号又断掉啦", "星图画歪了吧", "这颗星在逃跑？"]
    coord._reflex_policy.recent_barks.extend((100.0 + i * 30.0, "狛枝凪斗", line) for i, line in enumerate(lines))
    coord._reflex_policy.last_bark_monotonic = 280.0
    for i, text in enumerate(("人们把望远镜对准了天空，", "但如果理论是真的，", "那没有外星人反而更危险。")):
        coord.rp_input_cache.record_screen_text(text, captured_at=2000.0 + i)

    assert maybe_schedule_text_micro_reflex(
        coord, coord.current_config(), time_fn=lambda: 2002.0, monotonic_fn=lambda: 1000.0, run_sync=True
    ) is True

    assert lines[0] not in prompts[0]
    assert all(line in prompts[0] for line in lines[1:])
