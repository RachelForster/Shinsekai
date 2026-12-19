from __future__ import annotations

import io
import base64
from dataclasses import replace
import json
from pathlib import Path
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from PIL import Image
from tools.perception_subtitles import select_cursor_text, select_subtitles

from ai.perception.decision_client import PerceptionDecisionClient, PerceptionInferenceError
from ai.perception.prompts import (
    build_perception_messages,
    parse_perception_decision_json,
    try_extract_early_reflex,
)
from application.chat.history.state import (
    pop_last_assistant_turn_payload,
    revert_chat_history,
)
from application.chat.host.history import _serialize_history_entries_from_messages
from application.perception.coordinator import PerceptionCoordinator
from application.perception.cursor_reader import CursorPatch, CursorSample
from test.unit.application.perception.privacy_fakes import FakeDesktop, share
from application.perception.expressions import expression_sprite_candidates
from application.perception.hooks import PerceptionAutoHooks
from application.perception.server_launcher import (
    PerceptionLocalServerManager,
    parse_local_server_endpoint,
)
from application.runtime.event_sink import (
    fold_event_into_snapshot,
    make_empty_chat_snapshot,
)
from core.perception.gatekeeper import PerceptionGatekeeper
from core.perception.models import (
    PerceptionConfig,
    PerceptionDigestResult,
    PerceptionFrame,
    RawPerceptionSnapshot,
    ReflexDecision,
    ScreenOcrScope,
)
from core.perception.raw_buffer import PerceptionRawBuffer
from core.chat_history.identity import CHAT_TURN_ID
from core.perception.cache import (
    PERCEPTION_CONTEXT_MARKER,
    PROACTIVE_TURN_INSTRUCTION,
    PerceptionMemoryPolicy,
    RPInputCache,
)
from plugin_system.host.service import bind_perception_runtime
from sdk.register import PluginCapabilityRegistry


class TestPerceptionRawBuffer(unittest.TestCase):
    def test_recursive_state_merge_and_drain(self) -> None:
        buf = PerceptionRawBuffer(max_events=8)
        self.assertFalse(buf.has_dirty())

        buf.ingest_state(
            {"player": {"hp": 100, "mp": 50, "debuff": "poison"}, "scene": "forest"},
            source="mod",
            game="elden_demo",
        )
        buf.ingest_state(
            {"player": {"hp": 32, "debuff": None}},
            source="mod",
            game="elden_demo",
        )

        for idx in range(10):
            buf.ingest_event(f"evt_{idx}", {"idx": idx}, source="mod", game="elden_demo")

        buf.ingest_frame(
            PerceptionFrame(
                image_base64="ZmFrZQ==",
                width=512,
                height=288,
                game="elden_demo",
            )
        )
        self.assertTrue(buf.has_dirty())

        snap = buf.drain_snapshot()
        self.assertFalse(snap.is_empty)
        self.assertEqual(snap.primary_game, "elden_demo")
        merged_state = snap.states["mod:elden_demo"]
        self.assertEqual(merged_state["player"], {"hp": 32, "mp": 50, "debuff": None})
        self.assertEqual(merged_state["scene"], "forest")
        self.assertEqual(len(snap.events), 8)
        self.assertEqual([e.event_type for e in snap.events[-3:]], ["evt_7", "evt_8", "evt_9"])
        self.assertIsNotNone(snap.frame)

        # Drain resets dirty/events/frame while keeping merged state baseline.
        self.assertFalse(buf.has_dirty())
        self.assertTrue(buf.drain_snapshot().is_empty)


class TestRPInputCacheAndGatekeeper(unittest.TestCase):
    def test_turn_context_labels_and_deduplicates_visual_and_ocr_content(self) -> None:
        cache = RPInputCache()
        cache.record_decision(PerceptionDigestResult(
            digest="镜头扫过破败的警局，下方有字幕‘就足以让我热泪盈眶’。", salience=0.85,
        ))
        cache.record_decision(PerceptionDigestResult(
            digest="右侧画面中，红色的球向右漂到了岸边，远处有灯塔。", salience=0.8,
        ))
        cache.record_decision(PerceptionDigestResult(digest="就足以让我热泪盈眶", salience=0.91))
        cache.record_screen_text(
            "就足以让我热泪盈眶！\n最不可替代的一部作品\n球向右漂到了岸边", captured_at=time.time(),
        )
        cache.record_screen_text("最不可替代的一部作品。", captured_at=time.time())
        context = cache.take_turn_context()
        self.assertIn("[画面] 镜头扫过破败的警局", context)
        self.assertIn("[字幕] 就足以让我热泪盈眶！", context)
        self.assertEqual(context.count("就足以让我热泪盈眶"), 1)
        self.assertEqual(context.count("最不可替代的一部作品"), 1)
        self.assertIn("[画面] 远处有灯塔。", context)
        self.assertEqual(context.count("球向右漂到了岸边"), 1)

    def test_expired_and_consumed_events_do_not_trigger_again(self) -> None:
        cache = RPInputCache()
        config = PerceptionConfig(enabled=True)
        gatekeeper = PerceptionGatekeeper()
        cache.record_decision(PerceptionDigestResult(digest="过期场景", salience=0.95, created_at=time.time() - 60))
        self.assertFalse(gatekeeper.evaluate(cache, config).allow)
        self.assertEqual(cache.format_for_rp_context(max_age_sec=45, include_recent_events=True), "")
        cache.record_decision(PerceptionDigestResult(digest="新场景", salience=0.85))
        self.assertTrue(gatekeeper.evaluate(cache, config).allow)
        cache.mark_consumed()
        cache.record_decision(PerceptionDigestResult(digest="新场景", salience=0.85))
        self.assertFalse(gatekeeper.evaluate(cache, config).allow)
        self.assertIn("新场景", cache.format_for_rp_context(max_age_sec=45, include_recent_events=True))

    def test_rp_input_cache_digest_and_watermark(self) -> None:
        cache = RPInputCache(max_recent_digests=3, max_notable_events=5)
        cache.record_decision(
            PerceptionDigestResult(
                digest="玩家进入迷雾森林，血量健康。",
                salience=0.42,
                player_busy=False,
                game="elden_demo",
            )
        )
        cache.record_decision(
            PerceptionDigestResult(
                reflex=ReflexDecision(act=True, sprite=1, bark="小心树精！"),
                digest="玩家遭遇树精Boss，血量骤降至20%。",
                salience=0.86,
                player_busy=False,
                game="elden_demo",
            )
        )

        self.assertTrue(cache.has_unconsumed_notable())
        ctx = cache.format_for_rp_context(consume=False)
        self.assertIn("elden_demo", ctx)
        self.assertIn("玩家遭遇树精Boss", ctx)
        self.assertNotIn("小心树精！", ctx)
        self.assertNotIn("脱口", ctx)
        self.assertNotIn("当前氛围", ctx)

        trigger_prompt = cache.format_proactive_trigger_prompt(consume=True)
        self.assertIn("玩家遭遇树精Boss", trigger_prompt)
        self.assertFalse(cache.has_unconsumed_notable())
        self.assertEqual(cache.unconsumed_peak_salience, 0.0)

    def test_gatekeeper_player_busy_and_critical_override(self) -> None:
        fake_now = [100.0]
        gk = PerceptionGatekeeper(monotonic_fn=lambda: fake_now[0])
        cache = RPInputCache()
        cfg = PerceptionConfig(
            enabled=True,
            proactive_enabled=True,
            salience_threshold=0.78,
            proactive_cooldown_sec=25.0,
        )

        # Busy player suppresses normal high-salience event (0.85 < 0.95).
        cache.record_decision(
            PerceptionDigestResult(
                digest="Boss二阶段激战中",
                salience=0.85,
                player_busy=True,
                game="elden_demo",
            )
        )
        verdict_busy = gk.evaluate(cache, cfg, chat_busy=False)
        self.assertFalse(verdict_busy.allow)
        self.assertEqual(verdict_busy.reason, "player_busy")

        # Critical climax event (>= 0.95) overrides player_busy.
        fake_now[0] = 101.0
        cache.record_decision(
            PerceptionDigestResult(
                digest="玩家丝血反杀Boss！",
                salience=0.96,
                player_busy=True,
                game="elden_demo",
            )
        )
        verdict_climax = gk.evaluate(cache, cfg, chat_busy=False)
        self.assertTrue(verdict_climax.allow)
        gk.notify_proactive_fired()

        # Cooldown blocks immediate re-trigger until cooldown elapses.
        fake_now[0] = 110.0
        self.assertEqual(gk.evaluate(cache, cfg, chat_busy=False).reason, "proactive_cooldown")
        fake_now[0] = 130.0
        self.assertTrue(gk.evaluate(cache, cfg, chat_busy=False).allow)

    def test_normal_quiet_screen_replies_have_a_longer_interval(self) -> None:
        clock = [100.0]
        gatekeeper = PerceptionGatekeeper(monotonic_fn=lambda: clock[0])
        cache = RPInputCache(policy=PerceptionMemoryPolicy(quiet_screen_min_reply_interval_sec=150.0))
        cache.record_decision(PerceptionDigestResult(digest="讲者解释了光的散射", salience=0.85))
        config = PerceptionConfig(enabled=True, proactive_cooldown_sec=60.0)

        self.assertEqual(gatekeeper.evaluate(cache, config, screen_audio="quiet").reason, "quiet_screen")
        gatekeeper.notify_proactive_fired()
        clock[0] += 60.0
        self.assertEqual(gatekeeper.evaluate(cache, config, screen_audio="quiet").reason, "proactive_cooldown")
        self.assertEqual(gatekeeper.evaluate(cache, config, screen_audio="stopped").reason, "playback_stopped")
        self.assertTrue(gatekeeper.evaluate(cache, config).allow)
        clock[0] += 60.0
        self.assertFalse(gatekeeper.evaluate(cache, config, screen_audio="quiet").allow)
        clock[0] += 30.0
        self.assertTrue(gatekeeper.evaluate(cache, config, screen_audio="quiet").allow)

        gatekeeper.notify_proactive_fired()
        cache.record_decision(PerceptionDigestResult(digest="行人即将被倒下的树砸到", salience=0.98))
        clock[0] += 59.0
        self.assertEqual(gatekeeper.evaluate(cache, config, screen_audio="playing").reason, "proactive_cooldown")
        clock[0] += 1.0
        self.assertEqual(gatekeeper.evaluate(cache, config, screen_audio="playing").reason, "urgent_screen")


class TestPerceptionStreamingParser(unittest.TestCase):
    def test_reads_scene_fields_nested_in_reflex(self) -> None:
        parsed = parse_perception_decision_json(
            '{"reflex":{"act":false,"sprite":0,"bark":"","salience":0.0,'
            '"player_busy":false,"digest":"全黑画面，无内容"}}\n\n解析：画面为全黑。'
        )
        self.assertFalse(parsed.reflex.act)
        self.assertEqual(parsed.salience, 0)
        self.assertEqual(parsed.digest, "全黑画面，无内容")

    def test_explicit_no_reaction_without_digest_is_valid(self) -> None:
        parsed = parse_perception_decision_json(
            '{"reflex":{"act":false,"sprite":0,"bark":""},"salience":0.1,"player_busy":false,"digest":""}'
        )
        self.assertFalse(parsed.reflex.act)
        self.assertEqual(parsed.salience, 0)
        self.assertEqual(parsed.digest, "")

    def test_single_request_reflex_fields_are_independent(self) -> None:
        fields = '{"digest":"画面","salience":0.4,"player_busy":false,"reflex":%s}'
        for raw, sprite_id, bark in (
            ('{"sprite_id":null,"bark":null}', None, ""),
            ('{"sprite_id":7,"bark":null}', 7, ""),
            ('{"sprite_id":null,"bark":"好险。"}', None, "好险。"),
            ('{"sprite_id":true,"bark":null}', None, ""),
        ):
            with self.subTest(raw=raw):
                parsed = parse_perception_decision_json(fields % raw)
                self.assertEqual(parsed.reflex.sprite_id, sprite_id)
                self.assertEqual(parsed.reflex.bark, bark)
                self.assertEqual(parsed.reflex.act, bool(sprite_id or bark))
        empty = parse_perception_decision_json(
            '{"digest":"","salience":0.0,"player_busy":false,"reflex":{"sprite_id":null,"bark":null}}'
        )
        self.assertFalse(empty.reflex.act)
        null_reflex = parse_perception_decision_json(
            '{"digest":"","salience":0.0,"player_busy":false,"reflex":null}'
        )
        self.assertFalse(null_reflex.reflex.act)

    def test_screen_share_uses_viewing_context_without_game_state(self) -> None:
        snapshot = RawPerceptionSnapshot(
            states={},
            events=(),
            frame=PerceptionFrame(image_base64="ZmFrZQ=="),
            revision=1,
        )
        system, user = build_perception_messages(snapshot, previous_digest="", sprite_choices={2: "微笑", 7: "吃惊"})
        self.assertIn("和用户一起看共享屏幕", system["content"])
        self.assertIn("player_busy设为false", system["content"])
        self.assertIn("先判断当前画面与字幕的整体气氛mood", system["content"])
        self.assertIn("气氛沉重或悲伤（mood为sad或serious）时，严禁兴奋感叹", system["content"])
        self.assertIn("可以带语气词或停顿", system["content"])
        self.assertIn("结合当前画面和可读的字幕", user["content"][1]["text"])
        self.assertIn("2 微笑", system["content"])
        self.assertIn("7 吃惊", system["content"])
        self.assertIn("选择sprite_id时，bark也要填", system["content"])
        self.assertIn('"reflex":{"sprite_id":null,"bark":null}', system["content"])
        self.assertNotIn('"act":true', system["content"])

    def test_zero_frame_diff_threshold_is_preserved(self) -> None:
        config = PerceptionConfig.from_api_config(SimpleNamespace(perception_diff_threshold=0))
        self.assertEqual(config.diff_threshold, 0)

    def test_shared_screen_uses_voice_style_without_sending_character_lore(self) -> None:
        snapshot = RawPerceptionSnapshot({}, (), PerceptionFrame("ZmFrZQ=="), 1)
        system, user = build_perception_messages(
            snapshot,
            previous_digest="",
            character_name="拉法尔",
            character_brief="凭借合理判断处事，后来为地动说所吸引，追寻真理。",
            voice_style="理性干脆、自信敏锐",
            recent_barks=["刚才那句很有意思。"],
        )
        self.assertIn("理性干脆、自信敏锐", system["content"])
        self.assertNotIn("拉法尔", system["content"])
        self.assertNotIn("地动说", system["content"])
        self.assertIn("刚才那句很有意思。", user["content"][1]["text"])

    def test_visual_model_can_return_a_numeric_sprite_id_as_a_string(self) -> None:
        result = parse_perception_decision_json(
            '{"digest":"看见海面","reflex":{"sprite_id":"12","bark":null}}'
        )
        self.assertTrue(result.reflex.act)
        self.assertEqual(result.reflex.sprite_id, 12)

    def test_early_reflex_extraction_before_full_json(self) -> None:
        partial_1 = '{"reflex":{"act":true,"sprite":2,'
        self.assertIsNone(try_extract_early_reflex(partial_1))

        partial_2 = '{"reflex":{"act":true,"sprite":2,"bark":"小心背后！"},"salience":0.84,"digest":"玩家正在'
        reflex = try_extract_early_reflex(partial_2)
        self.assertIsNotNone(reflex)
        assert reflex is not None
        self.assertTrue(reflex.act)
        self.assertEqual(reflex.sprite, 2)
        self.assertEqual(reflex.bark, "小心背后！")

        full_raw = (
            "```json\n"
            '{"reflex":{"act":true,"sprite":2,"bark":"小心背后！"},'
            '"salience":0.84,"player_busy":false,"digest":"玩家被偷袭"}\n'
            "```"
        )
        parsed = parse_perception_decision_json(full_raw, game="demo")
        self.assertTrue(parsed.reflex.act)
        self.assertEqual(parsed.reflex.sprite, 2)
        self.assertEqual(parsed.reflex.bark, "小心背后！")
        self.assertEqual(parsed.digest, "玩家被偷袭")
        self.assertAlmostEqual(parsed.salience, 0.84)
        self.assertEqual(parsed.game, "demo")


class TestSubtitleSelection(unittest.TestCase):
    def test_keeps_lower_center_lines_and_excludes_interface_text(self) -> None:
        def row(left, top, right, bottom, text):
            return ([(left, top), (right, top), (right, bottom), (left, bottom)], text, 0.99)

        overlays = [
            row(345, 72, 935, 127, "热门科普标题"),
            row(1030, 545, 1210, 584, "频道水印"),
            row(37, 644, 127, 672, "03:48"),
            row(535, 659, 745, 680, "倍速"),
        ]
        captions = [
            row(360, 553, 920, 583, "海水升温后蒸发更快"),
            row(410, 592, 870, 624, "水汽遇冷凝结成水滴"),
        ]
        self.assertEqual(
            select_subtitles([*overlays, *reversed(captions)], width=1280, height=720),
            "海水升温后蒸发更快\n水汽遇冷凝结成水滴",
        )
        self.assertEqual(select_subtitles(overlays, width=1280, height=720), "")


class TestPerceptionDecisionClient(unittest.TestCase):
    def test_ocr_request_passes_the_selected_region(self) -> None:
        selection = {"mode": "region", "region": {"x": 0.1, "y": 0.7, "width": 0.8, "height": 0.2}}
        frame = PerceptionFrame("YQ==", ocr_scope=ScreenOcrScope.from_payload(selection))
        response = io.BytesIO(json.dumps({"shinsekai_perception": {"ocrText": "范围内"}}).encode())
        client = PerceptionDecisionClient()
        with patch.object(client, "_open", return_value=response) as open_request:
            self.assertEqual(client.read_screen_text(frame, PerceptionConfig(ocr_enabled=True)), "范围内")
        self.assertEqual(json.loads(open_request.call_args.args[0].data)["ocrScope"], selection)
        with self.assertRaises(ValueError):
            ScreenOcrScope.from_payload({"mode": "region", "region": {**selection["region"], "width": 2}})

    def test_repeated_screen_frame_does_not_repeat_the_previous_collage_description(self) -> None:
        client = PerceptionDecisionClient()
        image = io.BytesIO()
        Image.new("RGB", (512, 288), "white").save(image, format="PNG")
        frame = PerceptionFrame(
            base64.b64encode(image.getvalue()).decode(), mime_type="image/png", width=512, height=288,
        )
        content = json.dumps({"digest": "雪山。", "reflex": {"sprite_id": 2, "bark": "雪山！"}})
        for changed in (False, True):
            with self.subTest(changed=changed):
                response = io.BytesIO(json.dumps({"choices": [{"message": {"content": content}}]}).encode())
                response.headers = {"Content-Type": "application/json"}
                with patch.object(client, "_open", return_value=response) as open_request:
                    result = client.decide(
                        RawPerceptionSnapshot({}, (), frame, 2), PerceptionConfig(),
                        previous_frame=frame, previous_digest="左侧是海滩，右侧是雪山。",
                        screen_text="积雪反射更多阳光" if changed else "", screen_text_changed=changed,
                    )
                text = json.loads(open_request.call_args.args[0].data)["messages"][-1]["content"][-1]["text"]
                if changed:
                    self.assertIn("积雪反射更多阳光", text)
                else:
                    self.assertNotIn("海滩", text)
                self.assertEqual(result.digest, "雪山。")
                self.assertEqual(result.reflex.act, changed)

    def test_combines_earlier_and_current_frames_in_one_request(self) -> None:
        def make_frame(color: str) -> PerceptionFrame:
            image = io.BytesIO()
            Image.new("RGB", (900, 500), color).save(image, format="PNG")
            return PerceptionFrame(base64.b64encode(image.getvalue()).decode(), mime_type="image/png")

        client = PerceptionDecisionClient()
        content = json.dumps({"digest": "画面变蓝。", "salience": 0.4, "reflex": None})
        response = io.BytesIO(json.dumps({"choices": [{"message": {"content": content}}]}).encode())
        response.headers = {"Content-Type": "application/json"}
        snapshot = RawPerceptionSnapshot({}, (), make_frame("blue"), 2)
        with patch.object(client, "_open", return_value=response) as open_request:
            client.decide(
                snapshot, PerceptionConfig(ocr_enabled=True), previous_frame=make_frame("red"),
                screen_text="太阳通过辐射给地球传热", previous_screen_text="太空几乎是真空",
                screen_text_changed=True, retry_unreadable=False,
            )
        open_request.assert_called_once()
        request = open_request.call_args.args[0]
        self.assertIsNone(request.get_header("X-shinsekai-ocr-frame-max-side"))
        image_item, text_item = json.loads(request.data)["messages"][-1]["content"]
        self.assertIn("右侧为当前画面", text_item["text"])
        self.assertIn("当前字幕或屏幕文字", text_item["text"])
        self.assertLess(text_item["text"].index("太空几乎是真空"), text_item["text"].index("太阳通过辐射给地球传热"))
        image_bytes = base64.b64decode(image_item["image_url"]["url"].split(",", 1)[1])
        with Image.open(io.BytesIO(image_bytes)) as collage:
            self.assertGreater(collage.width, 512)
            self.assertGreater(collage.getpixel((100, 100))[0], 200)
            self.assertGreater(collage.getpixel((collage.width - 100, 100))[2], 200)

    def test_retains_ocr_when_live_model_produces_no_digest(self) -> None:
        client = PerceptionDecisionClient()
        metadata = {"shinsekai_perception": {"ocrText": "去城门看看"}}
        stream = io.BytesIO(f"data: {json.dumps(metadata)}\n\ndata: [DONE]\n\n".encode())
        stream.headers = {"Content-Type": "text/event-stream"}
        snapshot = RawPerceptionSnapshot({}, (), PerceptionFrame("ZmFrZQ=="), 1)

        with patch.object(client, "_open", return_value=stream) as open_request:
            result = client.decide(snapshot, PerceptionConfig(ocr_enabled=True), retry_unreadable=False)

        self.assertEqual(result.ocr_text, "去城门看看")
        self.assertEqual(open_request.call_args.args[0].get_header("X-shinsekai-ocr-frame-max-side"), "1280")
        cache = RPInputCache()
        cache.record_decision(result)
        cache.record_decision(result)
        context = cache.format_for_rp_context(include_recent_events=True)
        self.assertEqual(context.count("去城门看看"), 1)
        self.assertEqual(cache.format_for_rp_context(include_recent_events=False), "")

    def test_retries_unreadable_stream_once_as_json(self) -> None:
        client = PerceptionDecisionClient()
        stream = io.BytesIO(b"data: [DONE]\n\n")
        stream.headers = {"Content-Type": "text/event-stream"}
        content = json.dumps({"reflex": {"act": False}, "digest": "A yellow umbrella."})
        completed = io.BytesIO(json.dumps({"choices": [{"message": {"content": content}}]}).encode())
        completed.headers = {"Content-Type": "application/json"}
        snapshot = RawPerceptionSnapshot({}, (), PerceptionFrame("ZmFrZQ=="), 1)

        with patch.object(client, "_open", side_effect=[stream, completed]) as open_request:
            result = client.decide(snapshot, PerceptionConfig())

        self.assertEqual(result.digest, "A yellow umbrella.")
        self.assertEqual(
            [json.loads(call.args[0].data)["stream"] for call in open_request.call_args_list],
            [True, False],
        )

    def test_reports_model_error_event_without_retrying(self) -> None:
        client = PerceptionDecisionClient()
        stream = io.BytesIO(b'data: {"error":{"message":"CUDA out of memory"}}\n\n')
        stream.headers = {"Content-Type": "text/event-stream"}
        snapshot = RawPerceptionSnapshot({}, (), PerceptionFrame("ZmFrZQ=="), 1)

        with patch.object(client, "_open", return_value=stream) as open_request:
            with self.assertRaisesRegex(PerceptionInferenceError, "CUDA out of memory"):
                client.decide(snapshot, PerceptionConfig())
            open_request.assert_called_once()


class TestPerceptionHooksAndCoordinator(unittest.TestCase):
    def test_screen_audio_defers_normal_replies_but_allows_a_pause_or_urgent_scene(self) -> None:
        clock = [100.0]
        queued = []
        coordinator = PerceptionCoordinator(
            get_api_config=lambda: SimpleNamespace(perception_proactive_cooldown_sec=3.0),
            resolve_character=lambda: None,
            is_chat_busy=lambda: False,
            apply_reflex=lambda *_args: None,
            enqueue_proactive_turn=lambda prompt: queued.append(prompt) or True,
            rp_input_cache=RPInputCache(policy=PerceptionMemoryPolicy(screen_audio_quiet_window_ms=1800)),
            gatekeeper=PerceptionGatekeeper(monotonic_fn=lambda: clock[0]),
        )
        self.assertEqual(coordinator.status_snapshot()["screenPlaybackAudioSettings"]["quietWindowMs"], 1800)
        cache = coordinator.rp_input_cache
        hooks = PerceptionAutoHooks(
            rp_input_cache=cache,
            gatekeeper=coordinator.gatekeeper,
            proactive_threshold=coordinator.proactive_turn_threshold,
        )

        def report(audio):
            coordinator.ingest({"screenShareActive": True, "source": "screen_share", "screenPlaybackAudio": audio})

        def scene(digest, salience):
            cache.record_decision(PerceptionDigestResult(digest=digest, salience=salience))
            coordinator._maybe_trigger_proactive(coordinator.current_config())

        report("playing")
        scene("镜头转向窗外", 0.85)
        self.assertEqual(queued, [])
        report("quiet")
        self.assertEqual(len(queued), 1)
        report("playing")
        self.assertFalse(hooks.prepare_turn("audio-resumed", "perception"))

        scene("路人即将被倒下的树砸中", 0.98)
        self.assertEqual(len(queued), 2)
        self.assertTrue(hooks.prepare_turn("urgent", "perception"))
        coordinator.mark_proactive_turn_admitted()

        clock[0] += 4.0
        cache.record_screen_text("今晚的节目到这里", captured_at=time.time())
        report("quiet")
        self.assertEqual(len(queued), 2)
        report("stopped")
        self.assertEqual(len(queued), 3)
        self.assertTrue(hooks.prepare_turn("paused", "perception"))
        coordinator.mark_proactive_turn_admitted()

        clock[0] += 4.0
        cache.record_screen_text("片尾字幕", captured_at=time.time())
        report("stopped")
        self.assertEqual(len(queued), 3)

    def test_changing_ocr_scope_discards_pending_results_and_buffered_subtitles(self) -> None:
        old_ocr_started = threading.Event()
        release_old_ocr = threading.Event()
        new_text_buffered = threading.Event()

        class RecordingCache(RPInputCache):
            def record_screen_text(self, text, *, captured_at):
                super().record_screen_text(text, captured_at=captured_at)
                if text == "新范围内的字幕":
                    new_text_buffered.set()

        def read_screen_text(frame, _config):
            if frame.ocr_scope.mode == "full":
                old_ocr_started.set()
                release_old_ocr.wait(timeout=3.0)
                return "旧范围内的新字幕"
            return "新范围内的字幕"

        cache = RecordingCache()
        coordinator = PerceptionCoordinator(
            get_api_config=lambda: SimpleNamespace(perception_ocr_enabled=True),
            resolve_character=lambda: None,
            is_chat_busy=lambda: False,
            apply_reflex=lambda *_args: None,
            enqueue_proactive_turn=lambda _prompt: False,
            rp_input_cache=cache,
            decision_client=SimpleNamespace(
                read_screen_text=read_screen_text,
                decide=lambda *_args, **_kwargs: PerceptionDigestResult(),
            ),
        )
        frame = {"source": "screen_share", "imageBase64": "YQ==", "ocrOnly": True}
        coordinator.start()
        try:
            coordinator.ingest({**frame, "ocrScope": {"mode": "full"}})
            self.assertTrue(old_ocr_started.wait(timeout=1.5))
            cache.record_screen_text("旧范围内已缓存的字幕", captured_at=time.time())
            coordinator.ingest({**frame, "ocrScope": {"mode": "bottom"}})
            self.assertEqual(cache.recent_subtitles(), [])
            release_old_ocr.set()
            self.assertTrue(new_text_buffered.wait(timeout=1.5))
            self.assertEqual(cache.recent_subtitles(), ["新范围内的字幕"])
        finally:
            release_old_ocr.set()
            coordinator.stop()

    def test_ocr_only_frames_reach_chat_and_new_subtitles_wake_vision(self) -> None:
        vision_started = threading.Event()
        release_vision = threading.Event()
        initial_ocr_started = threading.Event()
        text_buffered = threading.Event()
        read_images = []
        analyzed = []

        class RecordingCache(RPInputCache):
            def record_screen_text(self, text, *, captured_at):
                super().record_screen_text(text, captured_at=captured_at)
                if text:
                    text_buffered.set()

        class FakeDecisionClient:
            def decide(self, snapshot, _config, **kwargs):
                analyzed.append((
                    snapshot.frame.image_base64, kwargs["previous_screen_text"],
                    kwargs["screen_text"], kwargs["screen_text_changed"],
                ))
                vision_started.set()
                release_vision.wait(timeout=3.0)
                return PerceptionDigestResult(digest="门前站着一个人。")

            def read_screen_text(self, frame, _config):
                read_images.append(frame.image_base64)
                initial_ocr_started.set()
                return {
                    "Yw==": "太空几乎是真空。",
                    "ZA==": "太空几乎是真空！",
                    "ZQ==": "辐射仍然能传播热量。",
                }.get(frame.image_base64, "")

        coordinator = PerceptionCoordinator(
            get_api_config=lambda: SimpleNamespace(
                perception_ocr_enabled=True, perception_ocr_interval_sec=0.5, perception_interval_sec=0.5,
            ),
            resolve_character=lambda: None,
            is_chat_busy=lambda: False,
            apply_reflex=lambda *_args: None,
            enqueue_proactive_turn=lambda _prompt: False,
            rp_input_cache=RecordingCache(),
            decision_client=FakeDecisionClient(),
        )
        coordinator.start()
        try:
            coordinator.ingest({"source": "screen_share", "imageBase64": "YQ=="})
            self.assertTrue(vision_started.wait(timeout=1.5))
            self.assertTrue(initial_ocr_started.wait(timeout=1.5))
            coordinator.ingest({"source": "screen_share", "imageBase64": "Yg==", "ocrOnly": True})
            coordinator.ingest({"source": "screen_share", "imageBase64": "Yw==", "ocrOnly": True})
            self.assertTrue(text_buffered.wait(timeout=1.5))
            self.assertEqual(read_images, ["YQ==", "Yw=="])
            self.assertTrue(coordinator.raw_buffer.has_dirty())
            self.assertIn("太空几乎是真空", coordinator.rp_input_cache.take_turn_context())
            self.assertEqual(coordinator.rp_input_cache.take_turn_context(), "")
            release_vision.set()
            coordinator.wait_for_buffered_context()
            self.assertEqual(analyzed, [
                ("YQ==", "", "", False),
                ("Yw==", "", "太空几乎是真空。", True),
            ])
            self.assertIn("门前站着一个人", coordinator.rp_input_cache.take_turn_context())

            text_buffered.clear()
            coordinator.ingest({"source": "screen_share", "imageBase64": "ZA==", "ocrOnly": True})
            self.assertTrue(text_buffered.wait(timeout=1.5))
            self.assertFalse(coordinator.raw_buffer.has_dirty())

            text_buffered.clear()
            coordinator.ingest({"source": "screen_share", "imageBase64": "ZQ==", "ocrOnly": True})
            self.assertTrue(text_buffered.wait(timeout=1.5))
            coordinator.wait_for_buffered_context()
            self.assertEqual(analyzed[-1], ("ZQ==", "太空几乎是真空！", "辐射仍然能传播热量。", True))
        finally:
            release_vision.set()
            coordinator.stop()

    def test_turn_handoff_reuses_its_snapshot_and_leaves_later_observations_pending(self) -> None:
        cache = RPInputCache()
        hooks = PerceptionAutoHooks(rp_input_cache=cache, gatekeeper=PerceptionGatekeeper())
        cache.record_decision(PerceptionDigestResult(digest="角色打开了门。", salience=0.92))
        cache.record_screen_text("进入走廊", captured_at=time.time())
        self.assertTrue(hooks.prepare_turn("manual", "user"))

        def make_user(turn_id, source, content):
            user = {"role": "user", CHAT_TURN_ID: turn_id, "source": source, "content": content}
            hooks.before_chat(SimpleNamespace(messages=[user]))
            return user["content"]

        with self.assertLogs("application.perception.hooks", level="INFO") as captured:
            first = make_user("manual", "user", "门开了吗？")
        self.assertIn("角色打开了门", first)
        self.assertIn("进入走廊", first)
        self.assertTrue(first.endswith("\n\n请根据你看到的内容回复。"))
        record, = captured.records
        self.assertEqual(record.event, "perception.context.submitted")
        self.assertEqual(record.source, "user")
        self.assertEqual(record.history_turn_id, "manual")
        self.assertNotIn("角色打开了门", record.getMessage())  # logs carry a length and tag, never the text
        self.assertFalse(hooks.prepare_turn("stale", "perception"))

        cache.record_decision(PerceptionDigestResult(digest="远处亮起火光。", salience=0.95))
        cache.record_screen_text("着火了", captured_at=time.time())
        self.assertTrue(hooks.prepare_turn("auto", "perception"))
        with self.assertLogs("application.perception.hooks", level="INFO") as captured:
            proactive = make_user("auto", "perception", PROACTIVE_TURN_INSTRUCTION)
        self.assertTrue(proactive.endswith("\n\n请根据你看到的内容回复。"))
        record, = captured.records
        self.assertEqual(record.source, "perception")
        self.assertEqual(record.history_turn_id, "auto")
        self.assertNotIn("远处亮起火光", record.getMessage())
        self.assertIn("远处亮起火光", proactive)
        self.assertIn("着火了", proactive)
        self.assertNotIn("进入走廊", proactive)
        cache.record_screen_text("警告", captured_at=time.time())
        self.assertEqual(make_user("auto", "perception", PROACTIVE_TURN_INSTRUCTION), proactive)
        self.assertIn("警告", cache.take_turn_context())

    def test_rotates_matching_sprites_and_tracks_recent_spoken_barks(self) -> None:
        choices = expression_sprite_candidates(
            [{"path": "idle.png"}, {"path": "gasp.png"}, {"path": "surprise.png"}, {"path": "gasp.png"}],
            "立绘 1：平静\n立绘 2：惊讶\n立绘 3：吃惊\n立绘 4：惊喜",
        )
        self.assertEqual(choices["平静"], (0,))
        self.assertEqual(choices["惊讶"], (1, 2))
        shown: list[tuple[int | None, str]] = []
        coordinator = PerceptionCoordinator(
            get_api_config=lambda: SimpleNamespace(perception_reflex_enabled=True),
            resolve_character=lambda: None,
            is_chat_busy=lambda: False,
            apply_reflex=lambda _name, sprite, bark: shown.append((sprite, bark)),
            enqueue_proactive_turn=lambda _prompt: False,
        )
        with patch("application.perception.coordinator.time.monotonic", side_effect=[100, 102, 106]):
            for bark in ("这也太夸张了吧！", "那个人是谁？", "等等，门后好像有人。"):
                coordinator._maybe_fire_reflex(
                    ReflexDecision(act=True, expression="惊喜", bark=bark),
                    character_name="Nanami",
                    expressions=choices,
                    sprite_count=4,
                    config=PerceptionConfig(reflex_enabled=True, reflex_cooldown_sec=3.5),
                )
        self.assertEqual(shown, [(1, "这也太夸张了吧！"), (2, "等等，门后好像有人。")])
        self.assertEqual(
            coordinator._reflex_policy.recent_spoken_barks("Nanami", now=110.0),
            ["这也太夸张了吧！", "等等，门后好像有人。"],
        )

    def test_filters_recent_bubbles_after_a_different_reaction(self) -> None:
        shown: list[str] = []
        coordinator = PerceptionCoordinator(
            get_api_config=lambda: SimpleNamespace(perception_reflex_enabled=True),
            resolve_character=lambda: None,
            is_chat_busy=lambda: False,
            apply_reflex=lambda _name, _sprite, bark: shown.append(bark),
            enqueue_proactive_turn=lambda _prompt: False,
        )
        with patch("application.perception.coordinator.time.monotonic", side_effect=[100, 104, 108, 112, 150]):
            for bark in ("这也太厉害了吧！", "等等，他要去哪？", "哇，这也太厉害了！", "这也太厉害了吧。", "这也太厉害了吧！"):
                coordinator._maybe_fire_reflex(
                    ReflexDecision(act=True, bark=bark),
                    character_name="Nanami",
                    expressions={},
                    sprite_count=0,
                    config=PerceptionConfig(reflex_enabled=True, reflex_cooldown_sec=3.5),
                )
        self.assertEqual(shown, ["这也太厉害了吧！", "等等，他要去哪？", "这也太厉害了吧！"])

    def test_default_bubble_cooldown_keeps_sprite_switches_with_their_bubbles(self) -> None:
        from config.models import ApiConfig

        config = PerceptionConfig(reflex_enabled=True)
        self.assertEqual(config.reflex_cooldown_sec, 15.0)
        self.assertEqual(PerceptionConfig.from_api_config(ApiConfig()).reflex_cooldown_sec, 15.0)
        self.assertEqual(
            PerceptionConfig.from_api_config(SimpleNamespace(perception_reflex_cooldown_sec=7)).reflex_cooldown_sec,
            7.0,
        )
        shown = []
        coordinator = PerceptionCoordinator(
            get_api_config=lambda: SimpleNamespace(perception_reflex_enabled=True),
            resolve_character=lambda: None,
            is_chat_busy=lambda: False,
            apply_reflex=lambda _name, sprite, bark: shown.append((sprite, bark)),
            enqueue_proactive_turn=lambda _prompt: False,
        )
        decisions = (
            ReflexDecision(act=True, bark="它怎么浮起来了？"),
            ReflexDecision(act=True, sprite_id=1, bark="气球飘远了。"),
            ReflexDecision(act=True, bark="看起来很轻。"),
            ReflexDecision(act=True, bark="这片海真美。"),
        )
        with patch("application.perception.coordinator.time.monotonic", side_effect=[100, 105, 114.99, 115]):
            for decision in decisions:
                coordinator._maybe_fire_reflex(
                    decision, character_name="拉法尔", config=config, sprite_count=3,
                    expressions={"平静": (0,), "好奇": (1,), "开心": (2,)},
                    sprite_choices={1: "平静", 2: "沉思", 3: "微笑"},
                )
        self.assertEqual(shown, [(None, "它怎么浮起来了？"), (None, "这片海真美。")])

    def test_duplicate_bark_uses_current_observation_or_skips_the_sprite(self) -> None:
        shown = []
        coordinator = PerceptionCoordinator(
            get_api_config=lambda: SimpleNamespace(perception_reflex_enabled=True),
            resolve_character=lambda: None,
            is_chat_busy=lambda: False,
            apply_reflex=lambda _name, sprite, bark: shown.append((sprite, bark)),
            enqueue_proactive_turn=lambda _prompt: False,
        )
        decision = ReflexDecision(act=True, sprite_id=1, bark="它往那边跑了！")
        with patch("application.perception.coordinator.time.monotonic", side_effect=[100, 116, 132]):
            for fallback in ("", "（看着小猫跳上窗台……）", "（看着小猫跳上窗台……）"):
                coordinator._maybe_fire_reflex(
                    decision, character_name="拉法尔", config=PerceptionConfig(reflex_enabled=True), sprite_count=1,
                    expressions={}, sprite_choices={1: "好奇"}, fallback_bark=fallback,
                )
        self.assertEqual(shown, [(0, "它往那边跑了！"), (0, "（看着小猫跳上窗台……）")])

    def test_auto_hooks_injects_context_and_marks_consumed(self) -> None:
        cache = RPInputCache()
        gk = PerceptionGatekeeper()
        cache.record_decision(
            PerceptionDigestResult(
                digest="玩家刚打开背包查看药水。",
                salience=0.65,
                game="rpg",
            )
        )
        hooks = PerceptionAutoHooks(
            rp_input_cache=cache,
            gatekeeper=gk,
            is_enabled=lambda: True,
        )
        old_turn = {"role": "user", "source": "perception", "content": PERCEPTION_CONTEXT_MARKER + "旧画面"}
        user = {"role": "user", "content": [{"type": "text", "text": "你看我包里有什么"}]}
        ctx = SimpleNamespace(messages=[old_turn, {"role": "assistant", "content": "看到了。"}, user])
        hooks.before_chat(ctx)  # type: ignore[arg-type]
        hooks.before_chat(ctx)  # type: ignore[arg-type]

        self.assertEqual(len(ctx.messages), 3)
        self.assertNotIn("旧画面", old_turn["content"])
        self.assertEqual(len(user["content"]), 2)
        self.assertEqual(user["content"][0]["text"], "你看我包里有什么")
        self.assertIn("玩家刚打开背包查看药水", user["content"][1]["text"])
        self.assertFalse(cache.has_unconsumed_notable())

    def test_live_frames_replace_old_scenes_and_select_tagged_sprites(self) -> None:
        analyzed: list[tuple[str, str]] = []
        reactions: list[tuple[str, int | None, str]] = []

        class FakeDecisionClient:
            def decide(self, snapshot, config, **kwargs):
                image = snapshot.frame.image_base64
                analyzed.append((image, kwargs["previous_digest"]))
                digest, sprite_id, bark = {
                    "YQ==": ("蓝色的大海和沙滩，岸边有棕榈树。", 2, "蓝色的大海……"),
                    "Yg==": ("门打开", 3, "咦，门怎么开了？"),
                    "Yw==": ("门打开", 3, "咦，门怎么开了？"),
                    "ZA==": ("门打开", 3, ""),
                    "ZQ==": ("", 2, ""),
                }[image]
                reflex = ReflexDecision(act=True, sprite_id=sprite_id, bark=bark)
                return PerceptionDigestResult(reflex=reflex, digest=digest)

        coordinator = PerceptionCoordinator(
            get_api_config=lambda: SimpleNamespace(
                perception_interval_sec=0.5, perception_reflex_cooldown_sec=3.5, perception_reflex_enabled=True,
            ),
            resolve_character=lambda: SimpleNamespace(
                name="Nanami",
                sprites=[{"path": "idle.png"}, {"path": "a.png"}, {"path": "b.png"}],
                emotion_tags="立绘 1：平静\n立绘 2：微笑\n立绘 3：惊讶",
            ),
            is_chat_busy=lambda: False,
            apply_reflex=lambda name, sprite, bark: reactions.append((name, sprite, bark)),
            enqueue_proactive_turn=lambda _prompt: False,
            decision_client=FakeDecisionClient(),  # type: ignore[arg-type]
        )
        coordinator.start()
        try:
            coordinator.ingest({
                "source": "screen_share", "screenShareActive": True,
                "imageBase64": "b2xk", "capturedAtMs": (time.time() - 30) * 1000,
            })
            coordinator.wait_for_buffered_context()
            self.assertEqual(analyzed, [])
            coordinator.ingest({"source": "screen_share", "imageBase64": "YQ=="})
            coordinator.wait_for_buffered_context()
            coordinator._last_infer_monotonic -= 2.5
            coordinator.ingest({"source": "screen_share", "imageBase64": "Yg=="})
            coordinator.wait_for_buffered_context()
            self.assertEqual(analyzed, [("YQ==", ""), ("Yg==", "蓝色的大海和沙滩，岸边有棕榈树。")])
            self.assertEqual(reactions, [("Nanami", 1, "蓝色的大海……")])
            coordinator._last_infer_monotonic -= 2.5
            coordinator.ingest({"source": "screen_share", "imageBase64": "Yw=="})
            coordinator.wait_for_buffered_context()
            self.assertEqual(len(reactions), 1)

            coordinator._reflex_policy.last_bark_monotonic -= 3.5
            coordinator._last_infer_monotonic -= 2.5
            coordinator.ingest({"source": "screen_share", "imageBase64": "ZA=="})
            coordinator.wait_for_buffered_context()
            self.assertEqual(reactions[-1], ("Nanami", 2, "（看着门打开……）"))
            coordinator._reflex_policy.last_bark_monotonic -= 3.5
            coordinator._last_infer_monotonic -= 2.5
            coordinator.ingest({"source": "screen_share", "imageBase64": "ZQ=="})
            coordinator.wait_for_buffered_context()
            self.assertEqual(len(reactions), 2)
            self.assertEqual(coordinator.rp_input_cache.current_digest, "门打开")
        finally:
            coordinator.stop()

    def test_unlisted_sprite_id_does_not_block_valid_bark(self) -> None:
        shown = []
        coordinator = PerceptionCoordinator(
            get_api_config=lambda: SimpleNamespace(perception_reflex_enabled=True),
            resolve_character=lambda: None,
            is_chat_busy=lambda: False,
            apply_reflex=lambda _name, sprite, bark: shown.append((sprite, bark)),
            enqueue_proactive_turn=lambda _prompt: False,
        )
        coordinator._maybe_fire_reflex(
            ReflexDecision(act=True, sprite_id=2, bark="留神门口。"),
            character_name="Nanami",
            expressions={},
            sprite_count=3,
            sprite_choices={1: "平静", 3: "严肃"},
            config=PerceptionConfig(reflex_enabled=True),
        )
        self.assertEqual(shown, [(None, "留神门口。")])

    def test_coordinator_end_to_end_fast_reflex_and_proactive_gate(self) -> None:
        reflex_events: list[tuple[str, int | None, str]] = []
        proactive_prompts: list[str] = []
        done_event = threading.Event()

        class FakeDecisionClient:
            def decide(self, snapshot, config, **kwargs):
                on_early = kwargs.get("on_early_reflex")
                reflex = ReflexDecision(act=True, sprite=1)
                if on_early:
                    on_early(reflex)
                    if reflex_events:
                        raise AssertionError("Sprite switched before its fallback bubble was available")
                return PerceptionDigestResult(
                    reflex=reflex,
                    digest="玩家成功击败强敌精英怪。",
                    salience=0.91,
                    player_busy=False,
                    game=snapshot.primary_game,
                )

        api_cfg = SimpleNamespace(
            perception_enabled=True,
            perception_base_url="http://127.0.0.1:8091/v1",
            perception_api_key="EMPTY",
            perception_model="Qwen/Qwen3-VL-2B-Instruct",
            perception_interval_sec=0.5,
            perception_frame_max_side=512,
            perception_diff_threshold=0.03,
            perception_reflex_enabled=True,
            perception_reflex_cooldown_sec=1.0,
            perception_proactive_enabled=True,
            perception_salience_threshold=0.78,
            perception_proactive_cooldown_sec=10.0,
        )
        character = SimpleNamespace(
            name="Nanami",
            character_brief="活泼可靠的同伴",
            sprites=[SimpleNamespace(path="a.png"), SimpleNamespace(path="b.png")],
            emotion_tags="立绘 0：微笑\n立绘 1：惊喜\n",
        )

        def on_proactive(prompt: str) -> bool:
            proactive_prompts.append(prompt)
            done_event.set()
            return True

        coordinator = PerceptionCoordinator(
            get_api_config=lambda: api_cfg,
            resolve_character=lambda: character,
            is_chat_busy=lambda: False,
            apply_reflex=lambda name, sprite, bark: reflex_events.append((name, sprite, bark)),
            enqueue_proactive_turn=on_proactive,
            decision_client=FakeDecisionClient(),  # type: ignore[arg-type]
        )
        coordinator.start()
        try:
            coordinator.ingest({"source": "plugin:demo", "game": "demo", "event": "boss_defeated"})
            self.assertTrue(done_event.wait(timeout=3.0))
            self.assertEqual(reflex_events, [("Nanami", 1, "（看着玩家成功击败强敌精英怪……）")])
            self.assertEqual(len(proactive_prompts), 1)
            self.assertEqual(proactive_prompts, [PROACTIVE_TURN_INSTRUCTION])
            self.assertTrue(coordinator.rp_input_cache.has_unconsumed_notable())
            hooks = PerceptionAutoHooks(
                rp_input_cache=coordinator.rp_input_cache,
                gatekeeper=coordinator.gatekeeper,
                proactive_threshold=coordinator.proactive_turn_threshold,
            )
            self.assertTrue(hooks.prepare_turn("auto", "perception"))
            user = {"role": "user", "source": "perception", CHAT_TURN_ID: "auto", "content": proactive_prompts[0]}
            hooks.before_chat(SimpleNamespace(messages=[user]))
            self.assertIn("玩家成功击败强敌精英怪", user["content"])
            self.assertFalse(coordinator.rp_input_cache.has_unconsumed_notable())
        finally:
            coordinator.stop(timeout=2.0)

    def test_plugin_sdk_perception_binding(self) -> None:
        captured: list[dict] = []
        bind_perception_runtime(lambda payload: captured.append(dict(payload)) or True)
        try:
            registry = PluginCapabilityRegistry()
            ctrl = registry.perception("game_bridge")
            self.assertTrue(ctrl.push_state({"hp": 88}, game="hollow"))
            self.assertTrue(ctrl.push_event("heal", {"amount": 20}, game="hollow"))
            self.assertEqual(len(captured), 2)
            self.assertEqual(captured[0]["source"], "plugin:game_bridge")
            self.assertEqual(captured[0]["state"], {"hp": 88})
            self.assertEqual(captured[1]["events"][0]["type"], "heal")
        finally:
            bind_perception_runtime(None)


class TestPerceptionHistoryAndSnapshotInvariants(unittest.TestCase):
    def test_history_serialization_and_revert_ignore_perception_user_prompts(self) -> None:
        messages = [
            {"role": "system", "content": "system prompt"},
            {"role": "user", "content": "你好"},
            {"role": "assistant", "content": "[Nanami]<1>[你好呀！]"},
            {
                "role": "user",
                "source": "perception",
                "content": "[系统感知触发：玩家击败Boss]",
            },
            {"role": "assistant", "content": "[Nanami]<2>[太厉害了吧！]"},
            {"role": "user", "content": "接下来去哪？"},
            {"role": "assistant", "content": "[Nanami]<1>[去北边看看吧。]"},
        ]

        entries = _serialize_history_entries_from_messages(messages, user_display_name="你")
        user_entries = [e for e in entries if e["role"] == "user"]
        self.assertEqual([e["text"] for e in user_entries], ["你: 你好", "你: 接下来去哪？"])
        self.assertEqual([e["revertUserIndex"] for e in user_entries], [0, 1])

        # Popping last assistant turn removes the real user turn ("接下来去哪？") cleanly.
        msg_copy_1 = [dict(m) for m in messages]
        chat_history = [
            "<b>你</b>：你好",
            "<b>Nanami</b>：你好呀！",
            "<b>Nanami</b>：太厉害了吧！",
            "<b>你</b>：接下来去哪？",
            "<b>Nanami</b>：去北边看看吧。",
        ]
        popped = pop_last_assistant_turn_payload(chat_history, msg_copy_1)
        self.assertEqual(popped["text"], "接下来去哪？")
        # Even if another pop happens after a proactive perception turn, it pops back to "你好" cleanly.
        popped_prev = pop_last_assistant_turn_payload(chat_history, msg_copy_1)
        self.assertEqual(popped_prev["text"], "你好")

        # Reverting to user_index=1 on original history targets "接下来去哪？", not perception prompt!
        class _FakeLLM:
            def __init__(self, initial: list[dict]) -> None:
                self.messages = [dict(m) for m in initial]

            def get_messages(self) -> list[dict]:
                return list(self.messages)

            def set_messages(self, updated: list[dict]) -> None:
                self.messages = list(updated)

        replayed: list[str] = []
        fake_window = SimpleNamespace(
            setDisplayWords=lambda text: replayed.append(text),
            setOptions=lambda opts: None,
        )
        llm_manager_2 = _FakeLLM(messages)
        chat_history_2 = [
            "<b>你</b>：你好",
            "<b>Nanami</b>：你好呀！",
            "<b>Nanami</b>：太厉害了吧！",
            "<b>你</b>：接下来去哪？",
            "<b>Nanami</b>：去北边看看吧。",
        ]
        revert_chat_history(1, llm_manager_2, chat_history_2, fake_window)
        # Proactive turn before user_index=1 remains intact and is replayed on stage.
        self.assertEqual(len(llm_manager_2.messages), 5)
        self.assertEqual(
            chat_history_2,
            ["<b>你</b>：你好", "<b>Nanami</b>：你好呀！", "<b>Nanami</b>：太厉害了吧！"],
        )
        self.assertEqual(replayed, ["<b>Nanami</b>：太厉害了吧！"])

    def test_snapshot_folding_for_perception_and_sprite_reaction(self) -> None:
        snap = make_empty_chat_snapshot()
        now_ms = int(time.time() * 1000)
        snap = fold_event_into_snapshot(
            snap,
            {
                "type": "perception.state",
                "seq": 1,
                "ts": now_ms,
                "perception": {"enabled": True, "active": True, "screenShareActive": True},
            },
        )
        self.assertTrue(snap["perception"]["screenShareActive"])

        snap = fold_event_into_snapshot(
            snap,
            {
                "type": "sprite.reaction",
                "seq": 2,
                "ts": now_ms,
                "characterName": "Nanami",
                "text": "唔……好险！",
                "durationMs": 3200,
            },
        )
        self.assertEqual(snap["spriteReaction"]["text"], "唔……好险！")
        self.assertEqual(snap["spriteReaction"]["expiresAt"], now_ms + 3200)

        snap = fold_event_into_snapshot(
            snap,
            {"type": "session.closed", "seq": 3, "ts": now_ms + 100, "reason": "closed"},
        )
        self.assertIsNone(snap["perception"])
        self.assertIsNone(snap["spriteReaction"])


class TestPerceptionLocalServerLauncher(unittest.TestCase):
    def test_endpoint_validation_and_managed_start_stop(self) -> None:
        self.assertEqual(
            parse_local_server_endpoint("http://127.0.0.1:8091/v1"),
            ("127.0.0.1", 8091),
        )
        with self.assertRaises(ValueError):
            parse_local_server_endpoint("https://api.openai.com/v1")

        probe_ok = [False]
        spawned_cmds: list[list[str]] = []
        processes = []

        class _FakeProc:
            pid = 9527
            stdout = iter(["[perception-server] Ready in 2.1s | VRAM: 4135.2 MB\n"])

            def __init__(self) -> None:
                self._rc: int | None = None
                self.stdin = io.BytesIO()

            def poll(self) -> int | None:
                return self._rc

            def terminate(self) -> None:
                self._rc = 0

            def wait(self, timeout: float | None = None) -> int:
                self._rc = 0
                return 0

            def kill(self) -> None:
                self._rc = -9

        def fake_popen(cmd, **kwargs):
            spawned_cmds.append(list(cmd))
            probe_ok[0] = True
            process = _FakeProc()
            processes.append(process)
            return process

        import sys

        mgr = PerceptionLocalServerManager(
            probe_fn=lambda _cfg: {"ok": probe_ok[0], "models": ["Qwen/Qwen3-VL-2B-Instruct"]},
            popen_fn=fake_popen,  # type: ignore[arg-type]
        )
        started = mgr.start(
            base_url="http://127.0.0.1:8091/v1",
            model="Qwen/Qwen3-VL-2B-Instruct",
            python_path=sys.executable,
        )
        self.assertTrue(started["managed"])
        self.assertEqual(started["pid"], 9527)
        self.assertEqual(spawned_cmds[0][0], sys.executable)
        self.assertIn("--stop-on-stdin-eof", spawned_cmds[0])

        # Wait briefly for readiness thread to flip starting -> running
        deadline = time.monotonic() + 2.0
        while time.monotonic() < deadline and mgr.status(explicit_python_path=sys.executable)["state"] == "starting":
            time.sleep(0.05)

        running = mgr.status(explicit_python_path=sys.executable)
        self.assertEqual(running["state"], "running")
        self.assertTrue(running["running"])

        stopped = mgr.stop()
        self.assertEqual(stopped["state"], "stopped")
        self.assertFalse(stopped["running"])
        self.assertTrue(processes[0].stdin.closed)

        # Verify default probe_fn signature integration with PerceptionDecisionClient.probe_health
        default_mgr = PerceptionLocalServerManager()
        default_probe_res = default_mgr._probe_fn(PerceptionConfig(base_url="http://127.0.0.1:1/v1"))
        self.assertFalse(default_probe_res["ok"])

    def test_chat_session_perception_imports_and_hook_registration(self) -> None:
        from application.perception import PerceptionCoordinator, install_perception_hooks
        from plugin_system.host import bind_perception_runtime as host_bind_perception_runtime
        from sdk.hooks import (
            BeforeChatContext,
            MessageAddedContext,
            PluginHookDispatcher,
            PluginHookEvent,
        )

        self.assertIsNotNone(PerceptionCoordinator)
        self.assertTrue(callable(host_bind_perception_runtime))

        fake_now = [50.0]
        cache = RPInputCache()
        gatekeeper = PerceptionGatekeeper(monotonic_fn=lambda: fake_now[0])
        cache.record_decision(
            PerceptionDigestResult(
                digest="玩家进入新地图篝火点。",
                salience=0.72,
                game="dark_demo",
            )
        )

        dispatcher = PluginHookDispatcher()
        hooks = install_perception_hooks(
            dispatcher,
            rp_input_cache=cache,
            gatekeeper=gatekeeper,
            is_enabled=lambda: True,
        )
        self.assertIs(hooks.gatekeeper, gatekeeper)
        self.assertTrue(dispatcher.has_hooks(PluginHookEvent.BEFORE_CHAT))
        self.assertTrue(dispatcher.has_hooks(PluginHookEvent.MESSAGE_ADDED))

        messages: list[dict[str, object]] = [{"role": "user", "content": "这里安全吗？"}]
        dispatcher.dispatch(
            PluginHookEvent.BEFORE_CHAT,
            BeforeChatContext(messages=messages, tools=None, generation_kwargs={}, stream=True),
        )
        self.assertEqual(len(messages), 1)
        self.assertIn("玩家进入新地图篝火点", str(messages[0]["content"]))

        dispatcher.dispatch(
            PluginHookEvent.MESSAGE_ADDED,
            MessageAddedContext(
                role="assistant",
                message={"role": "assistant", "content": "篝火旁暂时很安全。"},
                messages=messages,
            ),
        )
        self.assertEqual(gatekeeper._last_conversation_activity_at, 50.0)


class TestVisionMemoryAndMoodGate(unittest.TestCase):
    def test_chronological_subtitles_typewriter_merge_and_semantic_protection(self) -> None:
        cache = RPInputCache(max_subtitles=12)
        now = time.time()

        # Out-of-order arrival + typewriter expansion + digit/antonym differences
        cache.record_screen_text("第二句台词", captured_at=now - 8.0)
        cache.record_screen_text("第一句台词", captured_at=now - 10.0)
        cache.record_screen_text("他慢慢走近", captured_at=now - 6.0)
        cache.record_screen_text("他慢慢走近了那座墓碑", captured_at=now - 5.2)
        cache.record_screen_text("剩余生命值 90", captured_at=now - 4.0)
        cache.record_screen_text("剩余生命值 10", captured_at=now - 3.0)

        cache.record_decision(
            PerceptionDigestResult(digest="角色站起看向门口", visual_change="detail", created_at=now - 4.0)
        )
        cache.record_decision(
            PerceptionDigestResult(digest="角色坐下看向门口", visual_change="detail", created_at=now - 2.0)
        )

        context = cache.take_turn_context(allow_consumed_context=True)
        self.assertLess(context.index("第一句台词"), context.index("第二句台词"))
        self.assertLess(context.index("第二句台词"), context.index("他慢慢走近了那座墓碑"))
        self.assertNotIn("* [字幕] 他慢慢走近\n", context)
        self.assertIn("剩余生命值 90", context)
        self.assertIn("剩余生命值 10", context)
        self.assertIn("角色站起看向门口", context)
        self.assertIn("角色坐下看向门口", context)

    def test_galgame_left_aligned_dialogue_box_selected_without_ui_noise(self) -> None:
        def row(left, top, right, bottom, text):
            return ([(left, top), (right, top), (right, bottom), (left, bottom)], text, 0.98)

        rows = [
            row(320, 48, 960, 96, "第一章 星空的证明"),
            row(1040, 560, 1220, 595, "直播间水印"),
            row(180, 540, 860, 575, "不管别人怎么嘲笑，地球确实在转动。"),
            row(180, 584, 430, 618, "请把笔记留下来。"),
        ]
        self.assertEqual(
            select_subtitles(rows, width=1280, height=720),
            "不管别人怎么嘲笑，地球确实在转动。\n请把笔记留下来。",
        )

    def test_seq_watermark_keeps_late_async_ocr_and_supports_followup_turns(self) -> None:
        cache = RPInputCache()
        t0 = time.time()
        cache.record_decision(
            PerceptionDigestResult(digest="雨夜街道上停着一辆马车", salience=0.6, visual_change="cut", created_at=t0 - 4.0)
        )
        cache.record_screen_text("今晚就要出发了", captured_at=t0 - 3.0)

        first_turn = cache.take_turn_context(turn_id="t1", allow_consumed_context=True)
        self.assertIn("今晚就要出发了", first_turn)

        # Async OCR captured BEFORE t1 finished (`t0 - 2.0`), arriving AFTER t1 froze its seq watermark
        cache.record_screen_text("千万别让教会发现", captured_at=t0 - 2.0)

        second_turn_pending = cache.take_turn_context(turn_id="t2", allow_consumed_context=False)
        self.assertIn("千万别让教会发现", second_turn_pending)

        # Immediate manual follow-up question within the 1-minute live window retains plain `[字幕]` without `[上文已看]`
        followup_turn = cache.take_turn_context(turn_id="t3", allow_consumed_context=True)
        self.assertIn("雨夜街道上停着一辆马车", followup_turn)
        self.assertNotIn("[上文已看]", followup_turn)
        self.assertIn("* [字幕] 今晚就要出发了", followup_turn)
        self.assertIn("* [字幕] 千万别让教会发现", followup_turn)

    def test_static_interview_high_salience_subtitle_triggers_proactive_and_adaptive_visual_quota(self) -> None:
        cache = RPInputCache()
        gk = PerceptionGatekeeper()
        cfg = PerceptionConfig(enabled=True, proactive_enabled=True)
        self.assertAlmostEqual(cfg.salience_threshold, 0.85)
        now = time.time()

        cache.record_decision(
            PerceptionDigestResult(digest="演播室里嘉宾坐在桌前", salience=0.35, visual_change="cut", created_at=now - 5.0)
        )
        cache.mark_consumed()

        # Static shot (`visual_change="none"`, `digest=""`), pivotal new subtitle with high salience
        cache.record_screen_text("其实那场事故并不是意外。", captured_at=now - 1.0)
        parsed = parse_perception_decision_json(
            '{"mood":"serious","visual_change":"none","digest":"","salience":0.88,'
            '"player_busy":false,"reflex":{"sprite_id":2,"bark":null}}'
        )
        self.assertAlmostEqual(parsed.salience, 0.88)
        cache.record_decision(replace(parsed, created_at=now - 0.5), proactive_threshold=cfg.salience_threshold)

        verdict = gk.evaluate(cache, cfg, chat_busy=False)
        self.assertTrue(verdict.allow)
        proactive_ctx = cache.take_turn_context(proactive=True, salience_threshold=cfg.salience_threshold)
        self.assertIn("演播室里嘉宾坐在桌前", proactive_ctx)
        self.assertIn("其实那场事故并不是意外", proactive_ctx)

        # Verify adaptive visual quota: 6 distinct visual beats with no subtitles -> anchor + 5 beats = all 6 shown;
        # once >= 3 subtitles arrive -> visual beats tighten to recent 2 (`第5` & `第6`) + anchor (`第1`).
        cache_visual = RPInputCache()
        for idx in range(6):
            cache_visual.record_decision(
                PerceptionDigestResult(
                    digest=f"玩家探索第{idx + 1}座遗迹石室",
                    visual_change="detail",
                    created_at=now + idx * 0.1,
                )
            )
        visual_heavy_block = cache_visual.format_for_rp_context(consume=False, include_recent_events=True)
        for idx in range(6):
            self.assertIn(f"第{idx + 1}座遗迹石室", visual_heavy_block)

        for idx in range(4):
            cache_visual.record_screen_text(f"碑文记载了第{idx + 1}段历史", captured_at=now + 1.0 + idx * 0.1)
        dialogue_heavy_block = cache_visual.format_for_rp_context(consume=False, include_recent_events=True)
        self.assertIn("当前场景（约 0 秒前）：玩家探索第1座遗迹石室", dialogue_heavy_block)
        self.assertNotIn("第2座遗迹石室", dialogue_heavy_block)
        self.assertNotIn("第4座遗迹石室", dialogue_heavy_block)
        self.assertIn("第5座遗迹石室", dialogue_heavy_block)
        self.assertIn("第6座遗迹石室", dialogue_heavy_block)

    def test_mood_gate_preserves_short_barks_and_emits_option_b_ambient_bubbles(self) -> None:
        emitted: list[tuple[str, int | None, str]] = []
        responses = iter([
            # 1) Replace an uncertain bark with an observed detail when switching sprites.
            PerceptionDigestResult(
                mood="unclear",
                visual_change="detail",
                digest="模糊的暗影掠过窗户",
                salience=0.35,
                reflex=ReflexDecision(act=True, sprite_id=2, bark="这是什么？"),
            ),
            # 2) A sad reaction with no bark identifies the subtitle that prompted it.
            PerceptionDigestResult(
                mood="sad",
                visual_change="cut",
                digest="雨中少年跪在墓碑前低头哭泣",
                ocr_text="他再也等不到回信了",
                salience=0.82,
                reflex=ReflexDecision(act=True, sprite_id=3, bark=""),
            ),
            # 3) `mood="sad"` with short empathetic bark -> short bark preserved!
            PerceptionDigestResult(
                mood="sad",
                visual_change="detail",
                digest="少年颤抖着捧起信纸",
                salience=0.75,
                reflex=ReflexDecision(act=True, sprite_id=2, bark="哇……怎么会这样……"),
            ),
            # 4) Silent new scene cut (`bark=""`, `visual_change="cut"`) -> Option B `（看着……）`
            PerceptionDigestResult(
                mood="calm",
                visual_change="cut",
                digest="画面切换到清晨的港口停着一艘帆船，海鸥掠过水面",
                salience=0.45,
                reflex=ReflexDecision(act=False, sprite_id=1, bark=""),
            ),
            # 5) Silent frame with fresh OCR text -> Option B `（正在读：xxxx）`
            PerceptionDigestResult(
                mood="calm",
                visual_change="none",
                digest="",
                ocr_text="第一章：行星运动三定律",
                salience=0.4,
                reflex=ReflexDecision(act=False, sprite_id=None, bark=""),
            ),
            # 6) Consecutive distinct reading text is not suppressed as duplicate wrapper
            PerceptionDigestResult(
                mood="calm",
                visual_change="none",
                digest="",
                ocr_text="第二章：观测记录手稿",
                salience=0.4,
                reflex=ReflexDecision(act=False, sprite_id=None, bark=""),
            ),
        ])

        class FakeDecisionClient:
            def decide(self, _snapshot, _config, **_kwargs):
                return next(responses)

        coordinator = PerceptionCoordinator(
            get_api_config=lambda: SimpleNamespace(
                perception_interval_sec=0.4,
                perception_reflex_cooldown_sec=0.5,
                perception_reflex_enabled=True,
            ),
            resolve_character=lambda: SimpleNamespace(
                name="拉法尔",
                character_brief="理性冷静的少年学者",
                sprites=[{"path": "1.png"}, {"path": "2.png"}, {"path": "3.png"}],
                emotion_tags="立绘 1：平静\n立绘 2：担心\n立绘 3：难过",
            ),
            is_chat_busy=lambda: False,
            apply_reflex=lambda name, sprite, bark: emitted.append((name, sprite, bark)),
            enqueue_proactive_turn=lambda _prompt: False,
            decision_client=FakeDecisionClient(),  # type: ignore[arg-type]
        )
        coordinator.start()
        try:
            coordinator.ingest({"source": "screen_share", "screenShareActive": True, "imageBase64": "ZjA="})
            coordinator.wait_for_buffered_context()
            self.assertEqual(emitted[-1], ("拉法尔", 1, "（看着模糊的暗影掠过窗户……）"))

            time.sleep(0.55)
            coordinator.ingest({"source": "screen_share", "imageBase64": "ZjE="})
            coordinator.wait_for_buffered_context()
            self.assertEqual(emitted[-1], ("拉法尔", 2, "（正在读：他再也等不到回信了）"))

            time.sleep(0.55)
            coordinator.ingest({"source": "screen_share", "imageBase64": "ZjI="})
            coordinator.wait_for_buffered_context()
            self.assertEqual(emitted[-1], ("拉法尔", 1, "哇……怎么会这样……"))

            time.sleep(0.55)
            coordinator.ingest({"source": "screen_share", "imageBase64": "ZjM="})
            coordinator.wait_for_buffered_context()
            self.assertEqual(emitted[-1], ("拉法尔", 0, "（看着清晨的港口停着一艘帆船……）"))

            time.sleep(0.55)
            coordinator.ingest({"source": "screen_share", "imageBase64": "ZjQ="})
            coordinator.wait_for_buffered_context()
            self.assertEqual(emitted[-1], ("拉法尔", None, "（正在读：第一章：行星运动三定律）"))

            time.sleep(0.55)
            coordinator.ingest({"source": "screen_share", "imageBase64": "ZjU="})
            coordinator.wait_for_buffered_context()
            self.assertEqual(emitted[-1], ("拉法尔", None, "（正在读：第二章：观测记录手稿）"))

            # Neither spoken barks, ambient bubbles, nor mood labels should be injected into RP LLM context
            rp_ctx = coordinator.rp_input_cache.format_for_rp_context(consume=False, include_recent_events=True)
            self.assertNotIn("哇……怎么会这样……", rp_ctx)
            self.assertNotIn("当前氛围", rp_ctx)
            self.assertNotIn("（看着清晨的港口停着一艘帆船……）", rp_ctx)
            self.assertNotIn("（正在读：", rp_ctx)
            self.assertNotIn("这是什么", rp_ctx)
        finally:
            coordinator.stop()

    def test_episodic_chapters_and_cached_voice_style_extraction(self) -> None:
        import tempfile

        with tempfile.TemporaryDirectory() as tmpdir:
            cache_file = Path(tmpdir) / "voice_styles.json"
            client = PerceptionDecisionClient(voice_style_cache_path=cache_file)
            reply_payload = {
                "choices": [{"message": {"content": "说话风格：拉法尔、理性干脆、自信敏锐、偶带反问"}}]
            }
            resp = io.BytesIO(json.dumps(reply_payload, ensure_ascii=False).encode("utf-8"))
            resp.headers = {"Content-Type": "application/json"}
            with patch.object(client, "_open", return_value=resp) as open_mock:
                style = client.extract_voice_style(
                    "拉法尔",
                    "拉法尔表面圆滑世故，实则痴迷天文学与地动说，说话干脆敏锐。",
                    PerceptionConfig(),
                )
            self.assertEqual(open_mock.call_count, 1)
            self.assertEqual(style, "理性干脆、自信敏锐、偶带反问")
            self.assertNotIn("拉法尔", style)
            self.assertNotIn("地动说", style)

            # Reloading a fresh client reads from disk without hitting the model endpoint
            client2 = PerceptionDecisionClient(voice_style_cache_path=cache_file)
            self.assertEqual(
                client2.get_cached_voice_style(
                    "拉法尔",
                    "拉法尔表面圆滑世故，实则痴迷天文学与地动说，说话干脆敏锐。",
                ),
                "理性干脆、自信敏锐、偶带反问",
            )

        # Episodic chapter compaction when working window overflows
        cache = RPInputCache(max_recent_digests=3, max_subtitles=4, archive_batch_size=4)
        base_ts = time.time() - 180.0
        for idx in range(6):
            cache.record_decision(
                PerceptionDigestResult(
                    digest=f"旅人穿过第{idx + 1}片雪林",
                    visual_change="cut",
                    created_at=base_ts + idx * 5.0,
                )
            )
            cache.record_screen_text(f"风雪越来越大了（第{idx + 1}段）", captured_at=base_ts + idx * 5.0 + 1.0)

        self.assertTrue(cache.needs_episode_compaction())
        batch = cache.pop_archive_batch()
        self.assertGreaterEqual(len(batch), 4)
        cache.append_episode(
            "旅人顶着风雪连续穿过数片雪林，台词提到风雪愈发猛烈。",
            start_ts=batch[0][0],
            end_ts=batch[-1][0],
            mood="tense",
        )
        # Toggling screen share preserves session episodes until explicit clear()
        cache.reset_working_window_preserving_episodes()
        cache.record_decision(
            PerceptionDigestResult(digest="旅人推开木屋大门", visual_change="cut", created_at=time.time())
        )
        rendered = cache.format_for_rp_context(consume=False, include_recent_events=True)
        self.assertIn("- 前情纪要：", rendered)
        self.assertIn("[分段纪要·约", rendered)
        self.assertIn("旅人顶着风雪连续穿过数片雪林", rendered)
        self.assertIn("旅人推开木屋大门", rendered)

    def test_unified_policy_class_cloud_dual_summary_and_ocr_only_subtitles(self) -> None:
        from config.models import ApiConfig

        # 1) Policy defaults & elevated 0.85 salience threshold
        policy = PerceptionMemoryPolicy()
        self.assertEqual(policy.live_window_sec, 60.0)
        self.assertEqual(policy.minute_summary_interval_sec, 120.0)
        self.assertEqual(policy.visual_beats_subtitle_heavy, 2)
        self.assertAlmostEqual(policy.notable_salience_floor, 0.85)
        self.assertAlmostEqual(ApiConfig().perception_salience_threshold, 0.85)
        self.assertAlmostEqual(PerceptionConfig().salience_threshold, 0.85)

        # Clamping & adaptive guidance
        applied = policy.apply_cloud_guidance(
            {
                "scene_pace": "dialogue_heavy",
                "visual_beats_subtitle_heavy": 99,
                "notable_salience_floor": 0.2,
                "focus_hint": "  关注法庭证人证词矛盾。 ",
            }
        )
        self.assertEqual(applied["scene_pace"], "dialogue_heavy")
        self.assertEqual(applied["visual_beats_subtitle_heavy"], 4)
        self.assertAlmostEqual(applied["notable_salience_floor"], 0.70)
        self.assertEqual(applied["focus_hint"], "关注法庭证人证词矛盾")
        policy.reset_adaptive()
        self.assertEqual(policy.scene_pace, "auto")
        self.assertEqual(policy.visual_beats_subtitle_heavy, 2)
        self.assertEqual(policy.focus_hint, "")

        # 2) Subtitles come exclusively from OCR; Qwen `screen_text` is ignored; < 0.85 salience is not notable
        cache = RPInputCache()
        now = time.time()
        parsed_qwen = parse_perception_decision_json(
            '{"mood":"calm","visual_change":"cut","digest":"庭审大厅里律师翻开卷宗",'
            '"screen_text":"Qwen误识别的台词","salience":0.80,"player_busy":false,'
            '"reflex":{"sprite_id":null,"bark":null}}'
        )
        self.assertEqual(parsed_qwen.screen_text, "")
        cache.record_decision(
            PerceptionDigestResult(
                digest="庭审大厅里律师翻开卷宗",
                screen_text="Qwen误识别的台词",
                salience=0.80,
                visual_change="cut",
                created_at=now - 200.0,
            )
        )
        self.assertEqual(cache.recent_subtitles(max_age_sec=300.0), [])
        self.assertFalse(cache.has_unconsumed_notable())

        # 3) Dual-stage Cloud LLM summary (overall + 2-min slice) + recent 1-minute live content + active focus_hint
        cache.record_screen_text("证人声称当晚十点在书房见过被告。", captured_at=now - 195.0)
        cache.record_decision(
            PerceptionDigestResult(
                digest="律师举起怀表证物指向钟面裂痕",
                salience=0.88,
                visual_change="detail",
                created_at=now - 90.0,
            )
        )
        cache.record_screen_text("但怀表停在了九点四十五分！", captured_at=now - 85.0)

        # Recent 1-minute live window items (`>= now - 60s`)
        cache.record_decision(
            PerceptionDigestResult(
                digest="审判长敲下法槌要求证人重新解释",
                salience=0.87,
                visual_change="cut",
                created_at=now - 25.0,
            )
        )
        cache.record_screen_text("请你解释这十五分钟的误差。", captured_at=now - 15.0)

        cloud_prompts: list[list[dict[str, str]]] = []
        observed_guidance: list[str] = []

        def fake_cloud_complete(messages: list[dict[str, str]]) -> str:
            cloud_prompts.append(messages)
            return json.dumps(
                {
                    "minute_summary": "律师出示停在九点四十五分的怀表，当庭反驳证人十点目击的证词。",
                    "overall_summary": "围绕书房案展开庭审质证，律师用受损怀表揭穿证人时间线矛盾。",
                    "mood": "tense",
                    "guidance": {
                        "scene_pace": "dialogue_heavy",
                        "visual_beats_subtitle_heavy": 2,
                        "notable_salience_floor": 0.88,
                        "focus_hint": "紧盯证人微表情与新证物",
                    },
                },
                ensure_ascii=False,
            )

        class GuidanceCapturingClient:
            def decide(self, _snapshot, _cfg, **kwargs):
                observed_guidance.append(kwargs.get("reaction_guidance", ""))
                return PerceptionDigestResult(digest="证人额头冒汗后退半步", visual_change="detail")

        coordinator = PerceptionCoordinator(
            get_api_config=lambda: SimpleNamespace(perception_interval_sec=0.4),
            resolve_character=lambda: None,
            is_chat_busy=lambda: False,
            apply_reflex=lambda *_args: None,
            enqueue_proactive_turn=lambda _prompt: False,
            rp_input_cache=cache,
            decision_client=GuidanceCapturingClient(),  # type: ignore[arg-type]
            cloud_complete=fake_cloud_complete,
        )
        self.assertTrue(coordinator.run_due_cloud_summary(now=now))
        self.assertEqual(len(cloud_prompts), 1)
        # Cloud prompt only received aged-out (>60s) items, keeping recent 1-min items in live window
        self.assertIn("怀表停在了九点四十五分", cloud_prompts[0][1]["content"])
        self.assertNotIn("请你解释这十五分钟的误差", cloud_prompts[0][1]["content"])

        self.assertEqual(cache.policy.focus_hint, "紧盯证人微表情与新证物")
        self.assertAlmostEqual(cache.policy.notable_salience_floor, 0.88)

        user_turn_ctx = cache.take_turn_context(turn_id="user-ask", allow_consumed_context=True)
        self.assertIn("- 前情纪要：", user_turn_ctx)
        self.assertIn("[总体纪要] 围绕书房案展开庭审质证", user_turn_ctx)
        self.assertIn("[分段纪要·约 1 分钟前] 律师出示停在九点四十五分的怀表", user_turn_ctx)
        self.assertIn("审判长敲下法槌要求证人重新解释", user_turn_ctx)
        self.assertIn("* [字幕] 请你解释这十五分钟的误差。", user_turn_ctx)
        self.assertNotIn("怀表停在了九点四十五分！\n", user_turn_ctx)
        self.assertNotIn("[上文已看]", user_turn_ctx)
        self.assertNotIn("- 近期关键事件：", user_turn_ctx)

        # Verify Cloud LLM `focus_hint` actively steers local Qwen on the next frame
        coordinator.start()
        try:
            coordinator.ingest({"source": "screen_share", "screenShareActive": True, "imageBase64": "YQ=="})
            coordinator.wait_for_buffered_context()
            self.assertEqual(observed_guidance, ["当前观察侧重：紧盯证人微表情与新证物。"])
        finally:
            coordinator.stop()

    def test_select_cursor_text_picks_center_lines_and_ignores_margins_and_chrome(self) -> None:
        self.assertEqual(ScreenOcrScope.from_payload({"mode": "cursor"}).to_payload(), {"mode": "cursor"})

        def row(left, top, right, bottom, text, conf=0.96):
            return ([(left, top), (right, top), (right, bottom), (left, bottom)], text, conf)

        # Patch 520x160 centered at cursor (260, 80)
        rows = [
            row(16, 6, 90, 26, "点赞"),
            row(440, 8, 505, 26, "分享"),
            row(24, 62, 488, 84, "前情纪要采用总体加两分钟分段结构，"),
            row(24, 88, 360, 110, "字幕仅由本地OCR提供。"),
            row(30, 138, 220, 156, "底部很远的无关评论"),
        ]
        self.assertEqual(
            select_cursor_text(rows, width=520, height=160),
            "前情纪要采用总体加两分钟分段结构，字幕仅由本地OCR提供。",
        )

        # When cursor sits in empty whitespace and nearest text is at extreme top/bottom edge (`dy > 0.36`)
        distant_only = [row(20, 4, 260, 16, "边缘遥远标题")]
        self.assertEqual(select_cursor_text(distant_only, width=520, height=160), "")

    def test_text_priority_highlight_over_subtitle_over_cursor_end_to_end(self) -> None:
        # 1) Track-level priority upgrade & non-downgrade (`highlight > subtitle > cursor`)
        cache = RPInputCache()
        t0 = time.time()
        self.assertTrue(cache.record_cursor_text("地动说的核心观测记录", captured_at=t0 - 10.0))
        ctx_initial = cache.take_turn_context(turn_id="c1", allow_consumed_context=True)
        self.assertIn("* [手边文字] 地动说的核心观测记录", ctx_initial)

        # Highlighting the same sentence upgrades `[手边文字]` -> `[高亮]` and advances `seq` watermark!
        self.assertTrue(cache.record_highlighted_text("地动说的核心观测记录", captured_at=t0 - 8.0))
        # Subsequent passive cursor hover on the same text must NOT downgrade `[高亮]`
        self.assertFalse(cache.record_cursor_text("地动说的核心观测记录", captured_at=t0 - 6.0))
        cache.record_screen_text("今晚观测火星逆行轨迹。", captured_at=t0 - 4.0)

        ctx_upgraded = cache.take_turn_context(turn_id="c2", allow_consumed_context=False)
        self.assertIn("* [高亮] 地动说的核心观测记录", ctx_upgraded)
        self.assertNotIn("[手边文字]", ctx_upgraded)
        self.assertIn("* [字幕] 今晚观测火星逆行轨迹。", ctx_upgraded)

        # Switching OCR scope clears stale subtitles while preserving user highlights
        cache.clear_screen_text(preserve_highlights=True)
        self.assertEqual(cache.recent_subtitles(), ["地动说的核心观测记录"])

        # 2) Coordinator runtime priority: `高亮 > 识别字幕 > 识别手边文字`
        emitted_barks: list[str] = []
        cursor_ocr_calls: list[str] = []

        class FakeProbe:
            def __init__(self) -> None:
                self.current_sample = CursorSample(x=400, y=300, left_down=False, over_self_window=False)
                self.selection_text = ""
                self.thumb_byte = 40
                self.patch_text = "手边段落第一句内容"

            def prepare_thread(self) -> None:
                pass

            def sample(self) -> CursorSample | None:
                return self.current_sample

            def read_selected_text(self, _x: int, _y: int) -> str:
                return self.selection_text

            def capture_patch(self, _bbox, *, mode="cursor", captured_at=None) -> CursorPatch | None:
                frame = PerceptionFrame(
                    image_base64=base64.b64encode(self.patch_text.encode("utf-8")).decode("ascii"),
                    source="cursor_ocr",
                    captured_at=captured_at or time.time(),
                    ocr_scope=ScreenOcrScope(mode=mode),
                )
                return CursorPatch(frame=frame, luma_thumb=bytes([self.thumb_byte]) * 128)

            def close(self) -> None:
                pass

        probe = FakeProbe()

        class FakeClient:
            def read_screen_text(self, frame: PerceptionFrame, _cfg: PerceptionConfig) -> str:
                text = base64.b64decode(frame.image_base64).decode("utf-8")
                cursor_ocr_calls.append(f"{frame.ocr_scope.mode if frame.ocr_scope else 'none'}:{text}")
                return text

            def decide(self, *_args, **_kwargs) -> PerceptionDigestResult:
                return PerceptionDigestResult()

        coordinator = PerceptionCoordinator(
            get_api_config=lambda: SimpleNamespace(
                perception_ocr_enabled=True, perception_ocr_interval_sec=0.5, perception_reflex_cooldown_sec=5.0,
                perception_reflex_enabled=True, perception_cursor_reading_enabled=True,
            ),
            resolve_character=lambda: SimpleNamespace(name="拉法尔", sprites=[], emotion_tags=""),
            is_chat_busy=lambda: False,
            apply_reflex=lambda _name, _sprite, bark: emitted_barks.append(bark),
            enqueue_proactive_turn=lambda _prompt: False,
            decision_client=FakeClient(),  # type: ignore[arg-type]
            cursor_probe=probe, window_inventory=FakeDesktop(),  # the focus is in the shared window
        )
        share(coordinator)
        now_wall = time.time()

        # Simulate active subtitle at mono=100.0 -> `识别手边文字` MUST be suppressed (`0` cursor OCR calls)
        coordinator._latest_ocr = (now_wall, "视频底部正在播放的字幕")
        coordinator._last_subtitle_monotonic = 100.0
        self.assertIsNone(coordinator.step_cursor_once(now_mono=100.0, now_wall=now_wall))
        self.assertIsNone(coordinator.step_cursor_once(now_mono=101.0, now_wall=now_wall + 1.0))
        self.assertEqual(cursor_ocr_calls, [])

        # Even while subtitles ARE active, user drag-highlight (`高亮`) wins immediately via UIA!
        probe.selection_text = "引力透镜弯曲星光的推导公式"
        probe.current_sample = CursorSample(x=300, y=260, left_down=True)
        self.assertIsNone(coordinator.step_cursor_once(now_mono=101.2, now_wall=now_wall + 1.2))
        probe.current_sample = CursorSample(x=460, y=262, left_down=False)
        hl_obs = coordinator.step_cursor_once(now_mono=101.5, now_wall=now_wall + 1.5)
        self.assertIsNotNone(hl_obs)
        assert hl_obs is not None
        self.assertEqual(hl_obs.source, "highlight")
        self.assertEqual(hl_obs.text, "引力透镜弯曲星光的推导公式")
        self.assertEqual(cursor_ocr_calls, [])  # UIA read took 0 OCR calls!
        self.assertEqual(emitted_barks[-1], "（正在读：引力透镜弯曲星光的推导公式）")

        # Subtitle disappears at mono=102.0; during 4.5s dialogue gap (e.g. mono=105.8) cursor OCR still waits
        coordinator._latest_ocr = (now_wall + 2.0, "")
        coordinator._last_subtitle_monotonic = 102.0
        self.assertIsNone(coordinator.step_cursor_once(now_mono=105.0, now_wall=now_wall + 5.0))
        self.assertIsNone(coordinator.step_cursor_once(now_mono=105.8, now_wall=now_wall + 5.8))
        self.assertEqual(cursor_ocr_calls, [])

        # Once subtitle quiet window (>= 4.5s after 102.0 -> 106.7) AND highlight suppression clear, dwell reads cursor text!
        probe.current_sample = CursorSample(x=520, y=340, left_down=False)
        self.assertIsNone(coordinator.step_cursor_once(now_mono=106.6, now_wall=now_wall + 6.6))
        cur_obs = coordinator.step_cursor_once(now_mono=107.3, now_wall=now_wall + 7.3)
        self.assertIsNotNone(cur_obs)
        assert cur_obs is not None
        self.assertEqual(cur_obs.source, "cursor")
        self.assertEqual(cur_obs.text, "手边段落第一句内容")
        self.assertEqual(len(cursor_ocr_calls), 1)
        self.assertEqual(emitted_barks[-1], "（正在读：手边段落第一句内容）")

        # Stationary cursor with unchanged pixels makes ZERO redundant OCR calls
        self.assertIsNone(coordinator.step_cursor_once(now_mono=108.2, now_wall=now_wall + 8.2))
        self.assertEqual(len(cursor_ocr_calls), 1)

        # Scrolling new text under stationary cursor (`luma_thumb` changed) reads the new paragraph
        probe.thumb_byte = 180
        probe.patch_text = "滚动后新出现的第二段文字"
        scrolled_obs = coordinator.step_cursor_once(now_mono=109.6, now_wall=now_wall + 9.6)
        self.assertIsNotNone(scrolled_obs)
        assert scrolled_obs is not None
        self.assertEqual(scrolled_obs.text, "滚动后新出现的第二段文字")
        self.assertEqual(len(cursor_ocr_calls), 2)

        # Drag-selection fallback to ROI OCR when UIA returns empty (e.g. game / scanned PDF)
        probe.selection_text = ""
        probe.patch_text = "扫描版古籍里框选的批注"
        probe.current_sample = CursorSample(x=200, y=420, left_down=True)
        self.assertIsNone(coordinator.step_cursor_once(now_mono=111.0, now_wall=now_wall + 11.0))
        probe.current_sample = CursorSample(x=380, y=424, left_down=False)
        ocr_hl_obs = coordinator.step_cursor_once(now_mono=111.4, now_wall=now_wall + 11.4)
        self.assertIsNotNone(ocr_hl_obs)
        assert ocr_hl_obs is not None
        self.assertEqual(ocr_hl_obs.source, "highlight")
        self.assertEqual(ocr_hl_obs.text, "扫描版古籍里框选的批注")

        # Hovering/dragging over Shinsekai's own window is always ignored
        probe.selection_text = "自己的聊天输入框内容"
        probe.current_sample = CursorSample(x=100, y=100, left_down=True, over_self_window=True)
        self.assertIsNone(coordinator.step_cursor_once(now_mono=112.0, now_wall=now_wall + 12.0))
        probe.current_sample = CursorSample(x=260, y=100, left_down=False, over_self_window=True)
        self.assertIsNone(coordinator.step_cursor_once(now_mono=112.3, now_wall=now_wall + 12.3))

        rendered = coordinator.rp_input_cache.format_for_rp_context(consume=False, include_recent_events=True)
        self.assertIn("* [高亮] 引力透镜弯曲星光的推导公式", rendered)
        self.assertIn("* [手边文字] 手边段落第一句内容", rendered)
        self.assertIn("* [手边文字] 滚动后新出现的第二段文字", rendered)
        self.assertIn("* [高亮] 扫描版古籍里框选的批注", rendered)
        self.assertNotIn("自己的聊天输入框内容", rendered)

    def test_structured_episode_summary_enforces_subtitle_visual_and_optional_turning_point(self) -> None:
        from ai.perception.cloud_summary import (
            build_cloud_summary_messages,
            compose_minute_summary,
            parse_cloud_summary_response,
            summarize_vision_window,
        )
        from core.perception.cache.episodes import build_fallback_episode_summary

        batch = [
            (10.0, "画面", "庭审大厅里律师翻开卷宗"),
            (12.0, "字幕", "证人声称当晚十点在书房见过被告"),
            (40.0, "画面", "律师举起受损怀表指向裂痕"),
            (44.0, "字幕", "但怀表停在了九点四十五分"),
        ]

        # 1) Cloud prompt groups subtitle vs visual tracks and forbids chronological running logs
        msgs = build_cloud_summary_messages(batch)
        self.assertIn('"subtitle_summary"', msgs[0]["content"])
        self.assertIn('"visual_summary"', msgs[0]["content"])
        self.assertIn('"turning_point"', msgs[0]["content"])
        self.assertIn("严禁写成“先是", msgs[0]["content"])
        self.assertIn("[本段字幕/文字记录]", msgs[1]["content"])
        self.assertIn("[本段画面记录]", msgs[1]["content"])

        # 2) Full 3-sentence output (with duplicate prefixes stripped) renders in exact order: 字幕 -> 画面 -> 转折
        res_with_turn = parse_cloud_summary_response(
            json.dumps(
                {
                    "subtitle_summary": "字幕：律师指出怀表停在九点四十五分，反驳证人十点目击证词。",
                    "visual_summary": "画面：庭审大厅内律师翻阅卷宗并举起裂痕怀表。",
                    "turning_point": "关键转折：证人的时间线证词被当庭推翻。",
                    "overall_summary": "围绕书房案庭审质证，证人时间线被怀表证物推翻。",
                    "mood": "tense",
                },
                ensure_ascii=False,
            ),
            batch=batch,
        )
        self.assertEqual(
            res_with_turn.minute_summary,
            "字幕：律师指出怀表停在九点四十五分，反驳证人十点目击证词。"
            "画面：庭审大厅内律师翻阅卷宗并举起裂痕怀表。"
            "转折：证人的时间线证词被当庭推翻。",
        )

        # 3) Placeholder / empty turning_point ("", "无明显转折", "本段没有关键转折") omits `转折：` completely
        for empty_turn in ("", "无", "无明显转折", "本段没有关键转折", "none"):
            res_no_turn = parse_cloud_summary_response(
                json.dumps(
                    {
                        "subtitle_summary": "双方核对火星逆行的观测日期与角度数据",
                        "visual_summary": "书房内两人俯身查看星图手稿",
                        "turning_point": empty_turn,
                        "overall_summary": "两人在书房核对火星逆行观测手稿。",
                    },
                    ensure_ascii=False,
                ),
                batch=batch,
            )
            self.assertEqual(
                res_no_turn.minute_summary,
                "字幕：双方核对火星逆行的观测日期与角度数据。画面：书房内两人俯身查看星图手稿。",
            )
            self.assertNotIn("转折：", res_no_turn.minute_summary)

        # 4) Silent gameplay (no subtitle/text items in batch) omits `字幕：` even if model outputs text
        silent_batch = [
            (10.0, "画面", "骑士翻滚躲开巨剑横扫"),
            (28.0, "画面", "骑士抓住硬直反击击败守卫"),
        ]
        res_silent = parse_cloud_summary_response(
            json.dumps(
                {
                    "subtitle_summary": "本段无字幕",
                    "visual_summary": "骑士翻滚避开巨剑攻击并抓住破绽反击守卫",
                    "turning_point": "成功击败守卫通关",
                },
                ensure_ascii=False,
            ),
            batch=silent_batch,
        )
        self.assertEqual(
            res_silent.minute_summary,
            "画面：骑士翻滚避开巨剑攻击并抓住破绽反击守卫。转折：成功击败守卫通关。",
        )

        # 5) Tight budget still preserves clean sentence endings
        tight = compose_minute_summary(
            "律师逐一质询证人昨晚进出书房的准确时间与路线细节",
            "法庭中央律师举起停摆怀表展示给审判长查看",
            "证人被迫承认记错了目击时间",
            max_chars=66,
        )
        self.assertLessEqual(len(tight), 66)
        self.assertTrue(tight.endswith("。"))

        # 6) Offline deterministic fallback (when Cloud LLM is unavailable) follows 字幕 -> 画面 ordering
        fallback = build_fallback_episode_summary(batch)
        self.assertTrue(fallback.startswith("字幕："))
        self.assertLess(fallback.index("字幕："), fallback.index("画面："))
        offline_res = summarize_vision_window({"batch": batch}, cloud_complete=None)
        self.assertEqual(offline_res.minute_summary, fallback)

    def test_discover_shinsekai_python_and_inspect_perception_setup_transitions(self) -> None:
        import os
        import tempfile
        from unittest import mock
        from application.perception import server_launcher
        from core.runtime_env.requirements import RequirementCheck

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            rel_py = Path("runtime/python.exe") if os.name == "nt" else Path("runtime/bin/python3")
            bundled_py = root / rel_py
            bundled_py.parent.mkdir(parents=True, exist_ok=True)
            bundled_py.write_bytes(b"fake-python")

            with mock.patch.dict(os.environ, {"SHINSEKAI_PERCEPTION_PYTHON": ""}, clear=False):
                discovered = server_launcher.discover_perception_python("", app_root=root)
                self.assertEqual(Path(discovered).resolve(), bundled_py.resolve())

            missing_issue = (
                RequirementCheck(
                    requirement="torch>=2.1.0",
                    name="torch",
                    installed_version=None,
                    applies=True,
                    satisfied=False,
                ),
            )
            with (
                mock.patch.object(server_launcher, "perception_dependency_issues", return_value=missing_issue),
                mock.patch.object(
                    server_launcher,
                    "inspect_model_asset",
                    return_value={"cached": False, "downloadable": True},
                ),
                mock.patch.object(server_launcher, "_has_complete_hf_snapshot_in_hub_dir", return_value=False),
            ):
                st_missing = server_launcher.inspect_perception_setup(
                    python_path=str(bundled_py),
                    app_root=root,
                )
                self.assertEqual(st_missing["status"], "missing_dependency")
                self.assertEqual(st_missing["packageName"], "torch")
                self.assertFalse(st_missing["modelCached"])
                self.assertTrue(st_missing["downloadable"])

            with (
                mock.patch.object(server_launcher, "perception_dependency_issues", return_value=()),
                mock.patch.object(
                    server_launcher,
                    "inspect_model_asset",
                    return_value={"cached": False, "downloadable": True},
                ),
                mock.patch.object(server_launcher, "_has_complete_hf_snapshot_in_hub_dir", return_value=False),
            ):
                st_model_missing = server_launcher.inspect_perception_setup(
                    python_path=str(bundled_py),
                    app_root=root,
                )
                self.assertEqual(st_model_missing["status"], "not_started")
                self.assertFalse(st_model_missing["modelCached"])

            with (
                mock.patch.object(server_launcher, "perception_dependency_issues", return_value=()),
                mock.patch.object(
                    server_launcher,
                    "inspect_model_asset",
                    return_value={"cached": True, "downloadable": True},
                ),
            ):
                st_ready = server_launcher.inspect_perception_setup(
                    python_path=str(bundled_py),
                    app_root=root,
                )
                self.assertEqual(st_ready["status"], "ready")
                self.assertTrue(st_ready["modelCached"])


class TestSceneAdaptivePerceptionPacing(unittest.TestCase):
    def test_parser_and_prompt_support_scene_classification_and_aliases(self) -> None:
        snapshot = RawPerceptionSnapshot(
            states={},
            events=(),
            frame=PerceptionFrame(image_base64="ZmFrZQ=="),
            revision=1,
        )
        system, _user = build_perception_messages(snapshot, previous_digest="")
        self.assertIn("场景类型scene", system["content"])
        self.assertIn("video_call=正在进行的真人视频通话或会议", system["content"])
        self.assertIn("0.68~0.82", system["content"])
        self.assertIn('"scene":"casual_media"', system["content"])

        parsed = parse_perception_decision_json(
            '{"scene":"story_media","mood":"sad","visual_change":"cut",'
            '"digest":"雨夜车站里两人沉默告别","salience":0.89,"player_busy":false,'
            '"reflex":{"sprite_id":2,"bark":"别走……"}}'
        )
        self.assertEqual(parsed.scene, "story_media")
        self.assertEqual(parsed.mood, "sad")

        alias_cases = {
            "番剧": "story_media",
            "直播": "casual_media",
            "视频会议": "video_call",
            "video call": "video_call",
            "boss": "combat",
            "探索": "exploration",
            "代码": "reading_work",
            "挂机": "idle",
        }
        for raw_alias, expected_scene in alias_cases.items():
            res = parse_perception_decision_json(
                json.dumps(
                    {
                        "scene": raw_alias,
                        "digest": "测试画面",
                        "salience": 0.4,
                        "player_busy": False,
                        "reflex": {"sprite_id": None, "bark": None},
                    },
                    ensure_ascii=False,
                )
            )
            self.assertEqual(res.scene, expected_scene)

        truncated = (
            '{"scene":"combat","mood":"tense","visual_change":"detail",'
            '"digest":"骑士举盾格挡巨剑","salience":0.79,"player_busy":true'
        )
        fallback_parsed = parse_perception_decision_json(truncated)
        self.assertEqual(fallback_parsed.scene, "combat")
        self.assertTrue(fallback_parsed.player_busy)

    def test_hybrid_scene_recognition_and_recency_weighted_hysteresis(self) -> None:
        from core.perception.pacing import (
            SceneActivitySignals,
            majority_scene_vote,
            resolve_effective_scene,
        )

        # 2 prior story_media votes (weight 2.0) hold steady against 1 noisy casual_media flicker (weight 1.6)
        votes = [(100.0, "story_media"), (102.0, "story_media"), (104.0, "casual_media")]
        self.assertEqual(majority_scene_vote(votes, now=105.0), "story_media")
        # A second consecutive casual_media vote (weight 1.0 + 1.6 = 2.6 > 2.0) switches cleanly
        votes.append((106.0, "casual_media"))
        self.assertEqual(majority_scene_vote(votes, now=106.5), "casual_media")

        # Serious dense dialogue overrides casual flicker into story_media
        self.assertEqual(
            resolve_effective_scene(
                SceneActivitySignals(
                    explicit_scene="casual_media",
                    mood="sad",
                    subtitle_count_30s=5,
                )
            ),
            "story_media",
        )
        # Game with visual cuts resolves to exploration when not in combat
        self.assertEqual(
            resolve_effective_scene(
                SceneActivitySignals(active_game="elden_ring", visual_cuts_30s=3, mood="calm")
            ),
            "exploration",
        )
        # Prolonged stillness without fresh subtitles or highlights resolves to idle
        self.assertEqual(
            resolve_effective_scene(SceneActivitySignals(static_duration_sec=30.0)),
            "idle",
        )

        # Cloud LLM guidance calibrates scene_type and proactive_salience_threshold
        cache = RPInputCache()
        applied = cache.apply_cloud_guidance(
            {"scene_type": "story_media", "proactive_salience_threshold": 0.89}
        )
        self.assertEqual(applied["cloud_scene"], "story_media")
        self.assertEqual(cache.current_scene, "story_media")
        self.assertGreater(cache.adaptive_pacing(PerceptionConfig()).proactive_salience_threshold, 0.85)

    def test_game_scene_fallback_counts_cuts_but_not_details(self) -> None:
        cache = RPInputCache()
        now = 1000.0
        for offset, digest in enumerate(("骑士举盾", "地图上标出营地", "生命值降到一半")):
            cache.record_decision(PerceptionDigestResult(
                game="action_rpg", mood="tense", visual_change="detail",
                digest=digest, created_at=now - 6.0 + offset,
            ))

        self.assertEqual(cache.activity_signals(now=now).visual_cuts_30s, 0)
        self.assertEqual(cache.adaptive_pacing(now=now).scene, "auto")

        for count, (digest, scene) in enumerate(
            (("进入森林", "auto"), ("切回黑曜石大厅", "exploration"), ("巨龙出现在雪山上", "combat")),
            start=1,
        ):
            cache.record_decision(PerceptionDigestResult(
                game="action_rpg", mood="tense", visual_change="cut",
                digest=digest, created_at=now - 4.0 + count,
            ))
            self.assertEqual(cache.activity_signals(now=now).visual_cuts_30s, count)
            self.assertEqual(cache.adaptive_pacing(now=now).scene, scene)

    def test_status_projects_pacing_from_the_active_configuration(self) -> None:
        api_config = SimpleNamespace(
            perception_salience_threshold=0.73,
            perception_proactive_cooldown_sec=40.0,
            perception_reflex_cooldown_sec=8.0,
        )
        coordinator = PerceptionCoordinator(
            get_api_config=lambda: api_config,
            resolve_character=lambda: None,
            is_chat_busy=lambda: False,
            apply_reflex=lambda *_args: None,
            enqueue_proactive_turn=lambda _prompt: False,
        )
        coordinator.rp_input_cache.record_decision(PerceptionDigestResult(scene="story_media", mood="sad"))

        status = coordinator.status_snapshot()["rpCache"]
        self.assertEqual(status["currentScene"], "story_media")
        self.assertEqual(status["effectiveSalienceThreshold"], 0.76)
        self.assertEqual(status["effectiveProactiveCooldownSec"], 66.0)
        self.assertEqual(status["effectiveReflexCooldownSec"], 10.8)

    def test_repeated_ocr_keeps_media_subtitle_gap_closed_without_marking_a_change(self) -> None:
        for scene, lull in (("story_media", 3.5), ("casual_media", 2.6)):
            with self.subTest(scene=scene):
                cache = RPInputCache()
                gatekeeper = PerceptionGatekeeper()
                config = PerceptionConfig(enabled=True)
                now = 1000.0
                subtitle = "我一直在等你回来。"
                cache.record_decision(PerceptionDigestResult(
                    scene=scene, digest="主角在站台放下行李", visual_change="cut",
                    salience=0.92, ocr_text=subtitle, created_at=now - 5.0,
                ))

                self.assertFalse(cache.record_screen_text(subtitle, captured_at=now - 0.5))
                with patch("core.perception.cache.memory.time.time", return_value=now):
                    verdict = gatekeeper.evaluate(cache, config, screen_audio="unavailable")
                self.assertEqual(verdict.reason, "waiting_for_subtitle_gap")

                cache.record_decision(PerceptionDigestResult(ocr_text=subtitle, created_at=now))
                signals = cache.activity_signals(now=now)
                self.assertEqual(signals.seconds_since_last_subtitle, 0.0)
                self.assertEqual(signals.static_duration_sec, 5.0)
                self.assertEqual(signals.subtitle_count_30s, 1)

                cache.record_screen_text("", captured_at=now + 0.5)
                with patch("core.perception.cache.memory.time.time", return_value=now + lull + 0.1):
                    verdict = gatekeeper.evaluate(cache, config, screen_audio="unavailable")
                self.assertTrue(verdict.allow)

    def test_sprite_ambient_suppression_and_cooldown_use_final_bark(self) -> None:
        from application.perception.reflex_policy import ReflexPolicy

        spoken = "快往侧面翻滚！"
        fallback = "（看着雨夜车站……）"
        ambient = "（正在读：出发前的警告）"
        for bark in ("", "……", spoken, ambient):
            with self.subTest(bark=bark):
                policy = ReflexPolicy()
                options = dict(
                    character_name="Nanami", expressions={}, sprite_count=1, sprite_choices={1: "好奇"},
                    config=PerceptionConfig(), fallback_bark=fallback,
                    reflex_cooldown_sec=10.0, ambient_cooldown_sec=25.0,
                )
                opening = policy.select_emission(
                    ReflexDecision(act=True, bark=spoken), now=100.0, allow_ambient=False, **options,
                )
                self.assertIsNotNone(opening)
                decision = ReflexDecision(act=True, sprite_id=1, bark=bark)
                self.assertIsNone(policy.select_emission(decision, now=115.0, **options))
                self.assertIsNone(policy.select_emission(decision, now=130.0, allow_ambient=False, **options))
                emission = policy.select_emission(decision, now=130.0, **options)
                self.assertIsNotNone(emission)
                self.assertEqual(emission.sprite, 0)
                self.assertEqual(emission.bark, ambient if bark == ambient else fallback)

    def test_story_media_suppresses_mid_dialogue_and_holds_climax_until_audio_gap(self) -> None:
        clock = [200.0]
        now_wall = time.time()
        cache = RPInputCache()
        gk = PerceptionGatekeeper(monotonic_fn=lambda: clock[0])
        cfg = PerceptionConfig(enabled=True, salience_threshold=0.85, proactive_cooldown_sec=25.0)

        # Moderate beat (0.78) in sad story_media stays below elevated story threshold
        cache.record_decision(
            PerceptionDigestResult(
                scene="story_media",
                mood="sad",
                digest="主角低头看着旧怀表",
                salience=0.78,
                created_at=now_wall - 16.0,
            )
        )
        self.assertFalse(gk.evaluate(cache, cfg, screen_audio="quiet").allow)

        # Major dramatic twist (0.90) occurred 14s ago (> legacy 8s cutoff, < story_media 22s window)
        cache.record_decision(
            PerceptionDigestResult(
                scene="story_media",
                mood="sad",
                digest="信封滑落露出多年前的告别信",
                salience=0.90,
                created_at=now_wall - 14.0,
            )
        )
        # Deferred while characters are speaking (`screen_audio="playing"`)
        verdict_playing = gk.evaluate(cache, cfg, screen_audio="playing")
        self.assertFalse(verdict_playing.allow)
        self.assertEqual(verdict_playing.reason, "waiting_for_screen_audio_gap")
        self.assertEqual(verdict_playing.scene, "story_media")

        # Once dialogue hits a quiet lull 14s later, the climax is still held and admitted!
        verdict_quiet = gk.evaluate(cache, cfg, screen_audio="quiet")
        self.assertTrue(verdict_quiet.allow)
        self.assertEqual(verdict_quiet.reason, "quiet_screen")
        turn_ctx = cache.take_turn_context(
            turn_id="story-turn",
            proactive=True,
            salience_threshold=cache.adaptive_pacing(cfg).proactive_salience_threshold,
        )
        self.assertIn("信封滑落露出多年前的告别信", turn_ctx)
        self.assertIn("当前处于剧情沉浸阶段", turn_ctx)

    def test_casual_media_lowers_threshold_and_shortens_quiet_audio_interval(self) -> None:
        clock = [300.0]
        now_wall = time.time()
        cache = RPInputCache()
        gk = PerceptionGatekeeper(monotonic_fn=lambda: clock[0])
        cfg = PerceptionConfig(enabled=True, salience_threshold=0.85, proactive_cooldown_sec=25.0)

        # Fun 0.72 moment (below raw 0.85, above casual_media's ~0.68 threshold) fires in casual_media!
        cache.record_decision(
            PerceptionDigestResult(
                scene="casual_media",
                mood="joyful",
                digest="主播操作失误把箱子推下悬崖",
                salience=0.72,
                created_at=now_wall,
            )
        )
        verdict1 = gk.evaluate(cache, cfg, screen_audio="quiet")
        self.assertTrue(verdict1.allow)
        self.assertEqual(verdict1.scene, "casual_media")
        gk.notify_proactive_fired()

        # Quiet-audio interval is ~45.6s instead of hardcoded 120s!
        cache.record_decision(
            PerceptionDigestResult(
                scene="casual_media",
                mood="joyful",
                digest="猫咪突然跳上键盘按下大招",
                salience=0.74,
                created_at=now_wall + 1.0,
            )
        )
        clock[0] += 30.0
        self.assertEqual(gk.evaluate(cache, cfg, screen_audio="quiet").reason, "proactive_cooldown")
        clock[0] += 20.0  # +50s total (< 120s, > 45.6s)
        self.assertTrue(gk.evaluate(cache, cfg, screen_audio="quiet").allow)

    def test_video_call_raises_the_threshold_even_when_audio_appears_stopped(self) -> None:
        coordinator = PerceptionCoordinator(
            get_api_config=lambda: SimpleNamespace(perception_enabled=True, perception_salience_threshold=0.50),
            resolve_character=lambda: None,
            is_chat_busy=lambda: False,
            apply_reflex=lambda *_args: None,
            enqueue_proactive_turn=lambda _prompt: False,
        )
        coordinator.ingest({"screenShareActive": True, "source": "screen_share", "screenPlaybackAudio": "stopped"})
        cfg = coordinator.current_config()
        gatekeeper = coordinator.gatekeeper
        moderate = PerceptionDigestResult(
            scene="video_call", digest="新参与者打开摄像头", salience=0.60,
        )
        call_cache = coordinator.rp_input_cache
        call_cache.record_decision(moderate, proactive_threshold=cfg.salience_threshold)
        media_cache = RPInputCache()
        media_cache.record_decision(replace(moderate, scene="casual_media"), proactive_threshold=cfg.salience_threshold)

        call = call_cache.adaptive_pacing(cfg)
        media = media_cache.adaptive_pacing(cfg)
        self.assertEqual(call.scene, "video_call")
        self.assertAlmostEqual(call.proactive_salience_threshold, 0.65)
        self.assertAlmostEqual(media.proactive_salience_threshold, 0.35)
        self.assertEqual(call.proactive_cooldown_sec, media.proactive_cooldown_sec)
        self.assertEqual(call.require_subtitle_lull_without_audio_sec, media.require_subtitle_lull_without_audio_sec)

        for audio in ("quiet", "unavailable", "stopped"):
            with self.subTest(audio=audio):
                verdict = gatekeeper.evaluate(call_cache, cfg, screen_audio=audio)
                self.assertEqual(verdict.reason, "below_salience_threshold")
                self.assertTrue(gatekeeper.evaluate(media_cache, cfg, screen_audio=audio).allow)
        self.assertIsNone(coordinator.proactive_turn_threshold())

        call_cache.record_decision(
            replace(moderate, digest="通话中展示了值得提醒的异常画面", salience=0.70),
            proactive_threshold=call.proactive_salience_threshold,
        )
        self.assertEqual(
            gatekeeper.evaluate(call_cache, cfg, screen_audio="playing").reason,
            "waiting_for_screen_audio_gap",
        )
        self.assertTrue(gatekeeper.evaluate(call_cache, cfg, screen_audio="stopped").allow)
        self.assertEqual(coordinator.proactive_turn_threshold(), call.proactive_salience_threshold)

    def test_live_video_call_tag_takes_precedence_over_stillness_and_cursor_text(self) -> None:
        from core.perception.pacing import SceneActivitySignals, resolve_effective_scene

        signals = SceneActivitySignals(
            explicit_scene="video_call", seconds_since_last_cursor=1.0, static_duration_sec=30.0,
        )
        self.assertEqual(resolve_effective_scene(signals), "video_call")
        self.assertEqual(
            resolve_effective_scene(SceneActivitySignals(cloud_scene="video_call")), "auto",
        )

    def test_combat_suppresses_ambient_barks_and_fires_post_combat_breather(self) -> None:
        from application.perception.reflex_policy import ReflexPolicy

        clock = [500.0]
        queued: list[str] = []
        coordinator = PerceptionCoordinator(
            get_api_config=lambda: SimpleNamespace(
                perception_enabled=True,
                perception_salience_threshold=0.85,
                perception_proactive_cooldown_sec=25.0,
                perception_reflex_cooldown_sec=15.0,
                perception_reflex_enabled=True,
            ),
            resolve_character=lambda: SimpleNamespace(name="Nanami", sprites=[], emotion_tags=""),
            is_chat_busy=lambda: False,
            apply_reflex=lambda *_args: None,
            enqueue_proactive_turn=lambda prompt: queued.append(prompt) or True,
            gatekeeper=PerceptionGatekeeper(monotonic_fn=lambda: clock[0]),
        )
        cache = coordinator.rp_input_cache
        hooks = PerceptionAutoHooks(
            rp_input_cache=cache,
            gatekeeper=coordinator.gatekeeper,
            proactive_threshold=coordinator.proactive_turn_threshold,
        )
        now_wall = time.time()

        # 1) Mid-combat (`player_busy=True`, salience=0.76): TTS suppressed, ambient bark blocked, fast combat bark allowed
        combat_res = PerceptionDigestResult(
            scene="combat",
            mood="tense",
            visual_change="cut",
            digest="红龙高高跃起喷出火焰吐息",
            salience=0.76,
            player_busy=True,
            game="action_rpg",
            created_at=now_wall - 4.0,
        )
        cache.record_decision(combat_res, proactive_threshold=0.85)
        self.assertEqual(
            coordinator.gatekeeper.evaluate(cache, coordinator.current_config()).reason,
            "player_busy",
        )

        combat_pacing = cache.adaptive_pacing(coordinator.current_config(), now=now_wall - 4.0)
        self.assertFalse(combat_pacing.allow_ambient_reflex)
        self.assertLess(combat_pacing.reflex_cooldown_sec, 11.0)  # 0.65x of 15s = 9.75s

        policy = ReflexPolicy()
        refined_ambient = policy.refine_for_context(
            combat_res,
            live_screen=True,
            screen_text="小心火焰！",
            screen_text_changed=True,
            config=coordinator.current_config(),
            now=100.0,
            reflex_cooldown_sec=combat_pacing.reflex_cooldown_sec,
            ambient_cooldown_sec=combat_pacing.ambient_reflex_cooldown_sec,
            allow_ambient=combat_pacing.allow_ambient_reflex,
        )
        self.assertEqual(refined_ambient.bark, "")  # No ambient `（正在读：…）` filler during combat!

        # Genuine character bark fires and respects faster 9.75s combat cooldown (fires again at +10.5s < 15s!)
        emitted_1 = policy.select_emission(
            ReflexDecision(act=True, bark="快往侧面翻滚！"),
            character_name="Nanami",
            expressions={},
            sprite_count=0,
            config=coordinator.current_config(),
            now=100.0,
            reflex_cooldown_sec=combat_pacing.reflex_cooldown_sec,
        )
        emitted_2 = policy.select_emission(
            ReflexDecision(act=True, bark="稳住，看准它落地硬直！"),
            character_name="Nanami",
            expressions={},
            sprite_count=0,
            config=coordinator.current_config(),
            now=110.5,
            reflex_cooldown_sec=combat_pacing.reflex_cooldown_sec,
        )
        self.assertIsNotNone(emitted_1)
        self.assertIsNotNone(emitted_2)

        # 2) Combat ends (`player_busy: True -> False`, low 0.45 victory frame) -> post_combat_breather triggers!
        breather_res = PerceptionDigestResult(
            scene="exploration",
            mood="calm",
            visual_change="detail",
            digest="红龙倒地化作灰烬，角色收剑站在空地喘息",
            salience=0.45,
            player_busy=False,
            game="action_rpg",
            created_at=now_wall,
        )
        cache.record_decision(breather_res, proactive_threshold=0.85)
        verdict = coordinator.gatekeeper.evaluate(cache, coordinator.current_config())
        self.assertTrue(verdict.allow)
        self.assertEqual(verdict.reason, "post_combat_breather")
        coordinator._maybe_trigger_proactive(coordinator.current_config())
        self.assertEqual(len(queued), 1)
        self.assertTrue(hooks.prepare_turn("breather-turn", "perception"))
        self.assertIn("激烈操作刚告一段落", hooks._turn_context)

    def test_reading_work_highlight_allows_companionship_without_shared_audio_and_slows_ambient_bubbles(self) -> None:
        from application.perception.reflex_policy import ReflexPolicy

        clock = [700.0]
        queued: list[str] = []
        coordinator = PerceptionCoordinator(
            get_api_config=lambda: SimpleNamespace(
                perception_salience_threshold=0.85,
                perception_proactive_cooldown_sec=25.0,
                perception_reflex_cooldown_sec=10.0,
                perception_reflex_enabled=True,
            ),
            resolve_character=lambda: None,
            is_chat_busy=lambda: False,
            apply_reflex=lambda *_args: None,
            enqueue_proactive_turn=lambda prompt: queued.append(prompt) or True,
            gatekeeper=PerceptionGatekeeper(monotonic_fn=lambda: clock[0]),
        )
        coordinator.ingest(
            {"screenShareActive": True, "source": "screen_share", "screenPlaybackAudio": "unavailable"}
        )
        cache = coordinator.rp_input_cache
        hooks = PerceptionAutoHooks(
            rp_input_cache=cache,
            gatekeeper=coordinator.gatekeeper,
            proactive_threshold=coordinator.proactive_turn_threshold,
        )
        now_wall = time.time()

        # User highlights a key theorem on a silent shared PDF (`screen_audio="unavailable"`)
        cache.record_highlighted_text("拉格朗日中值定理的几何意义推导", captured_at=now_wall)
        self.assertEqual(cache.current_scene, "reading_work")
        verdict = coordinator.gatekeeper.evaluate(
            cache,
            replace(coordinator.current_config(), enabled=True),
            screen_audio="unavailable",
        )
        self.assertTrue(verdict.allow)
        self.assertEqual(verdict.reason, "highlight_focus")
        coordinator._maybe_trigger_proactive(coordinator.current_config())
        self.assertEqual(len(queued), 1)
        self.assertTrue(hooks.prepare_turn("hl-turn", "perception"))
        self.assertIn("拉格朗日中值定理的几何意义推导", hooks._turn_context)
        self.assertIn("用户刚划选了重点内容", hooks._turn_context)

        # Reading_work slows passive Option B ambient bubbles (2.4x = 24s instead of 10s)
        rw_pacing = cache.adaptive_pacing(coordinator.current_config(), now=now_wall)
        self.assertAlmostEqual(rw_pacing.ambient_reflex_cooldown_sec, 24.0, places=1)
        policy = ReflexPolicy()
        policy.last_bark_monotonic = 100.0
        suppressed = policy.refine_for_context(
            PerceptionDigestResult(scene="reading_work", visual_change="cut", digest="翻到下一页公式"),
            live_screen=True,
            screen_text="下一段定理说明",
            screen_text_changed=True,
            config=coordinator.current_config(),
            now=115.0,  # +15s > 10s base cooldown, but < 24s ambient reading_work cooldown!
            reflex_cooldown_sec=rw_pacing.reflex_cooldown_sec,
            ambient_cooldown_sec=rw_pacing.ambient_reflex_cooldown_sec,
            allow_ambient=rw_pacing.allow_ambient_reflex,
        )
        self.assertEqual(suppressed.bark, "")

        # Static idle desktop (>= 25s without changes) disables ambient bubbles & stretches proactive cooldown
        idle_cache = RPInputCache()
        idle_cache.record_decision(
            PerceptionDigestResult(
                scene="idle",
                visual_change="cut",
                digest="静止的桌面壁纸",
                salience=0.1,
                created_at=now_wall - 40.0,
            )
        )
        idle_pacing = idle_cache.adaptive_pacing(PerceptionConfig(proactive_cooldown_sec=25.0), now=now_wall)
        self.assertEqual(idle_pacing.scene, "idle")
        self.assertFalse(idle_pacing.allow_ambient_reflex)
        self.assertGreater(idle_pacing.proactive_cooldown_sec, 60.0)

    def test_unanswered_proactive_backoff_user_reply_reset_and_rapport_boost(self) -> None:
        clock = [900.0]
        cache = RPInputCache()
        gk = PerceptionGatekeeper(monotonic_fn=lambda: clock[0])
        hooks = PerceptionAutoHooks(rp_input_cache=cache, gatekeeper=gk)
        cfg = PerceptionConfig(enabled=True, salience_threshold=0.85, proactive_cooldown_sec=20.0)
        now_wall = time.time()

        cache.record_decision(
            PerceptionDigestResult(
                scene="casual_media",
                mood="joyful",
                digest="搞笑集锦片段",
                salience=0.80,
                created_at=now_wall,
            )
        )
        base_pacing = cache.adaptive_pacing(cfg, now=now_wall)

        # Simulate 3 unanswered proactive turns -> progressive backoff
        gk.notify_proactive_fired()
        gk.notify_proactive_fired()
        gk.notify_proactive_fired()
        # Perception-injected user message MUST NOT reset unanswered count
        hooks.message_added(
            SimpleNamespace(role="user", message={"role": "user", "source": "perception"})  # type: ignore[arg-type]
        )
        unanswered, _ = gk.engagement_state(now=clock[0])
        self.assertEqual(unanswered, 3)

        backed_off = cache.adaptive_pacing(cfg, now=now_wall, unanswered_proactive_count=unanswered)
        self.assertAlmostEqual(backed_off.unanswered_backoff_factor, 2.0)
        self.assertGreater(backed_off.proactive_cooldown_sec, base_pacing.proactive_cooldown_sec * 1.9)
        self.assertGreater(backed_off.proactive_salience_threshold, base_pacing.proactive_salience_threshold + 0.05)

        # Scene switch (`casual_media -> exploration`) decays unanswered count by 1
        gk.evaluate(cache, cfg, screen_audio="quiet")  # observes `casual_media`
        cache.record_decision(
            PerceptionDigestResult(
                scene="exploration",
                mood="calm",
                digest="切换到游戏森林地图跑图",
                salience=0.80,
                game="open_world",
                created_at=now_wall + 1.0,
            )
        )
        cache.record_decision(
            PerceptionDigestResult(
                scene="exploration",
                mood="calm",
                digest="沿着河岸继续前进",
                salience=0.80,
                game="open_world",
                created_at=now_wall + 2.0,
            )
        )
        gk.evaluate(cache, cfg)
        self.assertEqual(gk.engagement_state(now=clock[0])[0], 2)

        # Real user reply resets unanswered count to 0 AND activates warm rapport boost!
        clock[0] += 10.0
        hooks.message_added(
            SimpleNamespace(role="user", message={"role": "user", "content": "哈哈这波太逗了"})  # type: ignore[arg-type]
        )
        clock[0] += 12.0  # 12s after user reply (within 3s..90s warm rapport window)
        unanswered_after, since_user = gk.engagement_state(now=clock[0])
        self.assertEqual(unanswered_after, 0)
        rapport_pacing = cache.adaptive_pacing(
            cfg,
            now=now_wall + 2.0,
            unanswered_proactive_count=unanswered_after,
            seconds_since_user_reply=since_user,
        )
        self.assertTrue(rapport_pacing.rapport_boost_active)
        exp_baseline = cache.adaptive_pacing(cfg, now=now_wall + 2.0)
        self.assertLess(rapport_pacing.proactive_cooldown_sec, exp_baseline.proactive_cooldown_sec)
        self.assertLess(rapport_pacing.proactive_salience_threshold, exp_baseline.proactive_salience_threshold)

    def test_rp_context_deduplicates_repeated_clauses_stale_anchors_and_turn_deltas(self) -> None:
        from ai.memory.rule_recall_planner import _extract_perception_clauses

        now = time.time()
        cache = RPInputCache()

        # 1) Visual clause-level deduplication: Qwen repeating scene prefix across `detail` frames
        cache.record_decision(
            PerceptionDigestResult(
                visual_change="cut",
                digest="白发少女站在花田中央，微风吹动长发",
                salience=0.45,
                created_at=now - 6.0,
            )
        )
        cache.record_decision(
            PerceptionDigestResult(
                visual_change="detail",
                digest="白发少女站在花田中央，转身露出微笑",
                salience=0.55,
                created_at=now - 4.0,
            )
        )
        cache.record_decision(
            PerceptionDigestResult(
                visual_change="detail",
                digest="白发少女站在花田中，抬手遮住阳光",
                salience=0.60,
                created_at=now - 2.0,
            )
        )
        cache.record_decision(
            PerceptionDigestResult(
                visual_change="detail",
                digest="白发少女站在花田中央",
                salience=0.40,
                created_at=now - 1.0,
            )
        )
        rendered = cache.format_for_rp_context(consume=False, include_recent_events=True)
        self.assertEqual(rendered.count("白发少女站在花田"), 1)
        self.assertIn("转身露出微笑", rendered)
        self.assertIn("抬手遮住阳光", rendered)

        # 2) Episode archive deduplication when `overall_summary` already matches `minute_summary`
        ep_cache = RPInputCache()
        ep_cache.commit_summary_job(
            minute_summary="字幕：两人核对星图数据。画面：书房内翻阅手稿。",
            overall_summary="字幕：两人核对星图数据。画面：书房内翻阅手稿。",
            start_ts=now - 180.0,
            end_ts=now - 65.0,
        )
        ep_cache.record_decision(
            PerceptionDigestResult(visual_change="cut", digest="推开天文台大门", created_at=now - 2.0)
        )
        ep_rendered = ep_cache.format_for_rp_context(consume=False, include_recent_events=True)
        self.assertEqual(ep_rendered.count("两人核对星图数据"), 1)
        self.assertIn("[总体纪要]", ep_rendered)
        self.assertNotIn("[分段纪要·", ep_rendered)

        # 3) Consumed `scene_anchor` preserves true origin age & marks static background; omitted on fresh cut
        anchor_cache = RPInputCache()
        anchor_cache.record_decision(
            PerceptionDigestResult(
                visual_change="cut",
                digest="篝火旁坐着背插断剑的骑士",
                salience=0.88,
                created_at=now - 50.0,
            )
        )
        with patch("core.perception.cache.memory.time.time", return_value=now - 49.0):
            first_proactive = anchor_cache.take_turn_context(
                turn_id="p1", proactive=True, salience_threshold=0.85
            )
        self.assertIn("篝火旁坐着背插断剑的骑士", first_proactive)

        # Static frames (`visual_change="none"`) keep refreshing `scene_anchor_at = now`
        anchor_cache.record_decision(
            PerceptionDigestResult(visual_change="none", digest="", salience=0.0, created_at=now - 1.0)
        )
        anchor_cache.record_screen_text("北方的城池已经陷落。", captured_at=now - 0.8)
        anchor_cache.record_decision(
            PerceptionDigestResult(visual_change="none", digest="", salience=0.89, created_at=now - 0.5)
        )
        second_proactive = anchor_cache.take_turn_context(
            turn_id="p2", proactive=True, salience_threshold=0.85
        )
        self.assertIn("[画面背景·沿用前序场景（约 50 秒前），未变化勿重复提]：篝火旁坐着背插断剑的骑士", second_proactive)
        self.assertNotIn("当前场景（约 0 秒前）", second_proactive)

        # Fresh `cut` beat in Turn 3 drops the old consumed campfire anchor completely
        anchor_cache.record_decision(
            PerceptionDigestResult(
                visual_change="cut",
                digest="城门在火光中轰然倒塌",
                salience=0.92,
                created_at=now,
            )
        )
        third_proactive = anchor_cache.take_turn_context(
            turn_id="p3", proactive=True, salience_threshold=0.85
        )
        self.assertIn("城门在火光中轰然倒塌", third_proactive)
        self.assertNotIn("篝火旁坐着背插断剑的骑士", third_proactive)

        # 4) User-turn delta cue (`无新变化` vs `本轮新增动态`)
        user_cache = RPInputCache()
        hooks = PerceptionAutoHooks(rp_input_cache=user_cache, gatekeeper=PerceptionGatekeeper())
        user_cache.record_decision(
            PerceptionDigestResult(visual_change="cut", digest="桌上放着摔裂的旧怀表", salience=0.6, created_at=now - 10.0)
        )
        self.assertTrue(hooks.prepare_turn("u1", "user"))

        # Turn u2 with NO new screen changes marks context as already seen
        self.assertTrue(hooks.prepare_turn("u2", "user"))
        self.assertIn("当前屏幕尚无新变化", hooks._turn_context)

        # Turn u3 after a new screen action highlights ONLY the new item as fresh
        user_cache.record_decision(
            PerceptionDigestResult(visual_change="detail", digest="主角拾起铜钥匙打开暗门", salience=0.7, created_at=now - 1.0)
        )
        self.assertTrue(hooks.prepare_turn("u3", "user"))
        self.assertIn("本轮新增动态：仅「主角拾起铜钥匙打开暗门」为上次发言后的新变化", hooks._turn_context)

        user_msg = {"role": "user", CHAT_TURN_ID: "u3", "content": "里面有什么？"}
        hooks.before_chat(SimpleNamespace(messages=[user_msg]))  # type: ignore[arg-type]
        injected_text = str(user_msg["content"])
        self.assertNotIn("避免重复：你前几轮刚说过", injected_text)
        self.assertTrue(injected_text.endswith("\n\n请根据你看到的内容回复。"))

        # Memory recall planner strips meta-instructions and extracts only real scene observations
        clauses = _extract_perception_clauses(injected_text, max_clauses=3)
        self.assertIn("主角拾起铜钥匙打开暗门", clauses)
        self.assertTrue(all("本轮新增动态" not in c and "请根据你看到" not in c for c in clauses))


if __name__ == "__main__":
    unittest.main()
