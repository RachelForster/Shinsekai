"""Unit tests for character video call perception, pacing, prompts, coordinator, and mobile setup."""

from __future__ import annotations

import base64
import builtins
import json
from types import SimpleNamespace
import time
from unittest.mock import patch

import pytest

from ai.llm.template.perception import (
    RP_PERCEPTION_CONTEXT_SPEC,
    RpPerceptionContext,
    render_video_call_proactive_turn_instruction,
)
from ai.perception.decision_client import PerceptionDecisionClient
from ai.perception.frames import prepare_screen_frame
from ai.perception.prompts import build_perception_messages
from application.perception import server_launcher
from application.perception.coordinator import PerceptionCoordinator
from core.perception.cache import RPInputCache
from core.perception.models import (
    PerceptionConfig,
    PerceptionDigestResult,
    PerceptionFrame,
    RawPerceptionSnapshot,
    ReflexDecision,
    normalize_scene_type,
)
from frontend_bridge_core.routes.perception_routes import _perception_status
from sdk.exception.types import AppError

_TINY_JPEG_B64 = base64.b64encode(b"\xff\xd8\xff\xd9").decode("ascii")


def _make_valid_png_b64() -> str:
    import struct
    import zlib

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", 2, 2, 8, 2, 0, 0, 0)
    raw_scanlines = b"".join([b"\x00" + b"\xff\x00\x00\x00\xff\x00" for _ in range(2)])
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw_scanlines)) + chunk(b"IEND", b"")
    return base64.b64encode(png).decode("ascii")


_VALID_PNG_B64 = _make_valid_png_b64()


class _VideoCallStubClient:
    def __init__(self, result: PerceptionDigestResult | None = None) -> None:
        self.calls: list[dict[str, object]] = []
        self.ocr_calls = 0
        self.result = result or PerceptionDigestResult(
            reflex=ReflexDecision(act=True, sprite_id=1, bark="你今天精神真不错呀。"),
            salience=0.88,
            player_busy=True,  # coordinator should force False for live camera calls
            digest="对方在镜头前微笑挥手",
            scene="combat",  # coordinator should normalize to camera_call
            mood="joyful",
            visual_change="detail",
        )

    def read_screen_text(self, _frame: PerceptionFrame, _cfg: PerceptionConfig) -> str:
        self.ocr_calls += 1
        return "SHOULD_NOT_OCR_VIDEO_CALL"

    def decide(
        self,
        snapshot: RawPerceptionSnapshot,
        _cfg: PerceptionConfig,
        **kwargs: object,
    ) -> PerceptionDigestResult:
        self.calls.append({"snapshot": snapshot, "kwargs": kwargs})
        return self.result

    def get_cached_voice_style(self, _name: str, _brief: str) -> str:
        return "温柔自然"


def _make_video_coordinator(
    *,
    client: object | None = None,
    proactive_enabled: bool = False,
) -> tuple[PerceptionCoordinator, list[tuple[str, int | None, str]], list[str]]:
    applied: list[tuple[str, int | None, str]] = []
    proactive_prompts: list[str] = []
    coordinator = PerceptionCoordinator(
        get_api_config=lambda: SimpleNamespace(
            perception_enabled=False,
            perception_interval_sec=0.1,
            perception_reflex_enabled=True,
            perception_reflex_cooldown_sec=0.1,
            perception_proactive_enabled=proactive_enabled,
            perception_proactive_cooldown_sec=5.0,
            perception_salience_threshold=0.75,
            perception_ocr_enabled=True,
            perception_ocr_interval_sec=0.5,
        ),
        resolve_character=lambda: SimpleNamespace(
            name="Alice",
            character_brief="helpful companion",
            sprites=["neutral.png"],
            emotion_tags="joyful",
        ),
        is_chat_busy=lambda: False,
        apply_reflex=lambda name, sprite, bark: applied.append((name, sprite, bark)),
        enqueue_proactive_turn=lambda prompt: (proactive_prompts.append(prompt), True)[1],
        decision_client=client or _VideoCallStubClient(),  # type: ignore[arg-type]
        locale="zh_CN",
    )
    return coordinator, applied, proactive_prompts


def test_camera_call_scene_pacing_and_rp_context() -> None:
    assert normalize_scene_type("camera") == "camera_call"
    assert normalize_scene_type("面对面视频") == "camera_call"

    cache = RPInputCache()
    cache.set_video_call_active(True)
    assert cache.current_scene == "camera_call"
    assert cache.to_status_dict()["videoCallActive"] is True

    cache.record_decision(
        PerceptionDigestResult(
            salience=0.9,
            player_busy=False,
            digest="对方把猫抱到了镜头前",
            scene="camera_call",
            mood="joyful",
            visual_change="cut",
        )
    )
    rendered = cache.take_turn_context(proactive=True, salience_threshold=0.5, turn_id="t1")
    assert "通过实时视频通话看到的对方画面观察记录" in rendered
    assert "一对一视频通话" in rendered

    zh_prompt = render_video_call_proactive_turn_instruction(locale="zh_CN")
    en_prompt = render_video_call_proactive_turn_instruction(locale="en")
    assert "视频通话" in zh_prompt
    assert "video call" in en_prompt.lower()

    en_rp = RP_PERCEPTION_CONTEXT_SPEC.render_user(
        RpPerceptionContext(
            locale="en",
            visual_beats=(("cut", 1, "User waved at the camera"),),
            video_call_active=True,
        )
    )
    assert "ongoing video call" in en_rp


def test_video_call_prompt_builder_and_pillow_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    frame = PerceptionFrame(
        image_base64=_TINY_JPEG_B64,
        mime_type="image/jpeg",
        width=640,
        height=480,
        source="video_call",
        captured_at=time.time(),
    )
    previous = PerceptionFrame(
        image_base64="AAAA",
        mime_type="image/jpeg",
        width=640,
        height=480,
        source="video_call",
        captured_at=frame.captured_at - 1.0,
    )
    messages = build_perception_messages(
        RawPerceptionSnapshot(states={}, events=(), frame=frame, revision=1),
        previous_digest="",
        character_name="Alice",
        voice_style="轻快",
    )
    assert len(messages) == 2
    assert "实时视频通话" in messages[0]["content"]
    assert "video_call" not in messages[1]["content"][1]["text"]
    assert "camera_call" in messages[0]["content"]

    real_import = builtins.__import__

    def _no_pil(name: str, *args: object, **kwargs: object):
        if name == "PIL" or name.startswith("PIL."):
            raise ImportError("Pillow not bundled on mobile")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", _no_pil)
    prepared, compared = prepare_screen_frame(frame, previous, 512)
    assert prepared == frame
    assert compared is False

    seen_bodies: list[dict[str, object]] = []

    class _FakeResponse:
        headers = {"Content-Type": "application/json"}

        def __enter__(self) -> "_FakeResponse":
            return self

        def __exit__(self, *_a: object) -> None:
            return None

        def read(self) -> bytes:
            payload = json.dumps(
                {
                    "scene": "camera_call",
                    "mood": "joyful",
                    "visual_change": "detail",
                    "digest": "对方微笑挥手",
                    "salience": 0.85,
                    "player_busy": False,
                    "reflex": {"sprite_id": None, "bark": None},
                }
            )
            return json.dumps({"choices": [{"message": {"content": payload}}]}).encode("utf-8")

    def _fake_open(_self, req, timeout=0):
        seen_bodies.append({"url": req.full_url, "headers": dict(req.header_items()), "body": req.data})
        return _FakeResponse()

    with patch.object(PerceptionDecisionClient, "_open", new=_fake_open):
        decision = PerceptionDecisionClient().decide(
            RawPerceptionSnapshot(states={}, events=(), frame=frame, revision=1),
            PerceptionConfig(enabled=True, ocr_enabled=True, frame_max_side=512),
            previous_frame=previous,
            screen_text=None,
        )
    assert decision.digest == "对方微笑挥手"
    assert len(seen_bodies) == 1
    assert "X-Shinsekai-OCR-Frame-Max-Side" not in str(seen_bodies[0]["headers"])


def test_coordinator_video_call_lifecycle_mutual_exclusion_and_proactive() -> None:
    stub = _VideoCallStubClient()
    coordinator, applied, proactive_prompts = _make_video_coordinator(client=stub, proactive_enabled=True)
    coordinator.start()
    try:
        status = coordinator.ingest(
            {
                "source": "video_call",
                "videoCallActive": True,
                "imageBase64": _TINY_JPEG_B64,
                "mimeType": "image/jpeg",
                "width": 640,
                "height": 480,
                "capturedAtMs": int(time.time() * 1000),
            }
        )
        assert status["videoCallActive"] is True
        assert status["screenShareActive"] is False
        assert status["active"] is True

        coordinator.wait_for_buffered_context(timeout=3.0)
        assert len(stub.calls) >= 1
        assert stub.ocr_calls == 0
        assert coordinator.rp_input_cache.current_scene == "camera_call"
        assert coordinator.rp_input_cache.player_busy is False
        assert applied
        assert any("视频通话" in prompt for prompt in proactive_prompts)

        switched = coordinator.set_screen_share_active(True)
        assert switched["screenShareActive"] is True
        assert switched["videoCallActive"] is False

        back_to_video = coordinator.set_video_call_active(True)
        assert back_to_video["videoCallActive"] is True
        assert back_to_video["screenShareActive"] is False

        ended = coordinator.ingest({"source": "video_call", "videoCallActive": False})
        assert ended["videoCallActive"] is False

        late_calls_before = len(stub.calls)
        coordinator.ingest(
            {
                "source": "video_call",
                "videoCallActive": False,
                "imageBase64": _TINY_JPEG_B64,
                "capturedAtMs": int(time.time() * 1000),
            }
        )
        assert coordinator.raw_buffer.stats()["hasPendingFrame"] is False
        assert len(stub.calls) == late_calls_before
    finally:
        coordinator.stop(timeout=2.0)


def test_mobile_perception_server_unsupported_and_status_route(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SHINSEKAI_RUNTIME_TARGET", "mobile")

    assert server_launcher.is_local_perception_server_supported() is False
    setup = server_launcher.inspect_perception_setup()
    assert setup["status"] == "remote_only"
    assert setup["localServerSupported"] is False

    mgr = server_launcher.PerceptionLocalServerManager()
    local_status = mgr.status()
    assert local_status["state"] == "unsupported"
    assert local_status["localServerSupported"] is False

    with pytest.raises(AppError) as exc_info:
        mgr.start()
    assert exc_info.value.error_code == "perception_local_server_unsupported"
    assert exc_info.value.http_status == 400

    api_cfg = SimpleNamespace(
        perception_enabled=False,
        perception_base_url="https://api.example.com/v1",
        perception_api_key="sk-test",
        perception_model="qwen-vl-max",
        perception_interval_sec=2.0,
        perception_capture_interval_sec=0.5,
        perception_ocr_interval_sec=1.0,
        perception_frame_max_side=512,
        perception_diff_threshold=0.05,
        perception_reflex_enabled=True,
        perception_reflex_cooldown_sec=15.0,
        perception_proactive_enabled=True,
        perception_salience_threshold=0.78,
        perception_proactive_cooldown_sec=25.0,
        perception_use_gguf=False,
        perception_python_path="",
    )
    fake_state = SimpleNamespace(
        config_manager=SimpleNamespace(config=SimpleNamespace(api_config=api_cfg)),
        chat_session={},
        chat_stream=None,
        auth_token="tok",
    )
    fake_request = SimpleNamespace(state=fake_state, query={})
    response = _perception_status(fake_request)  # type: ignore[arg-type]
    assert response.data["localServerSupported"] is False
    assert response.data["setup"]["status"] == "remote_only"
    assert response.data["localServer"]["state"] == "unsupported"


def test_video_call_isolates_retained_game_telemetry_and_skips_screen_fallback() -> None:
    frame = PerceptionFrame(
        image_base64=_VALID_PNG_B64,
        mime_type="image/png",
        width=2,
        height=2,
        source="video_call",
        game="StaleGame",
        captured_at=time.time(),
    )
    polluted_snapshot = RawPerceptionSnapshot(
        states={"plugin:StaleGame": {"hp": 12, "boss": "Dragon"}},
        events=(),
        frame=frame,
        revision=4,
    )
    messages = build_perception_messages(
        polluted_snapshot,
        previous_digest="",
        character_name="Alice",
        voice_style="轻快",
    )
    user_prompt = messages[1]["content"][1]["text"]
    assert "StaleGame" not in user_prompt
    assert "Dragon" not in user_prompt

    seen_payloads: list[dict[str, object]] = []

    class _EmptyBarkResponse:
        headers = {"Content-Type": "application/json"}

        def __enter__(self) -> "_EmptyBarkResponse":
            return self

        def __exit__(self, *_a: object) -> None:
            return None

        def read(self) -> bytes:
            payload = json.dumps(
                {
                    "scene": "camera_call",
                    "mood": "calm",
                    "visual_change": "cut",
                    "digest": "对方刚拿起了咖啡杯",
                    "salience": 0.9,
                    "player_busy": True,
                    "reflex": {"sprite_id": None, "bark": ""},
                }
            )
            return json.dumps({"choices": [{"message": {"content": payload}}]}).encode("utf-8")

    def _capture_open(_self, req, timeout=0):
        seen_payloads.append(json.loads(req.data.decode("utf-8")))
        return _EmptyBarkResponse()

    with patch.object(PerceptionDecisionClient, "_open", new=_capture_open):
        direct_decision = PerceptionDecisionClient().decide(
            polluted_snapshot,
            PerceptionConfig(enabled=True, frame_max_side=512),
        )
    assert direct_decision.game == ""
    assert "StaleGame" not in json.dumps(seen_payloads[0], ensure_ascii=False)
    assert "Dragon" not in json.dumps(seen_payloads[0], ensure_ascii=False)

    silent_stub = _VideoCallStubClient(
        result=PerceptionDigestResult(
            reflex=ReflexDecision(act=False, sprite_id=None, bark=""),
            salience=0.92,
            player_busy=True,
            digest="对方举起手比了个耶",
            scene="combat",
            mood="joyful",
            visual_change="cut",
            game="StaleGame",
        )
    )
    coordinator, applied, _proactive = _make_video_coordinator(client=silent_stub, proactive_enabled=False)
    coordinator.start()
    try:
        coordinator.ingest(
            {
                "source": "plugin",
                "game": "StaleGame",
                "state": {"hp": 12, "boss": "Dragon"},
            }
        )
        coordinator.ingest(
            {
                "source": "video_call",
                "videoCallActive": True,
                "game": "StaleGame",
                "imageBase64": _TINY_JPEG_B64,
                "capturedAtMs": int(time.time() * 1000),
            }
        )
        coordinator.wait_for_buffered_context(timeout=3.0)
        assert silent_stub.calls
        sent_snapshot = silent_stub.calls[-1]["snapshot"]
        assert isinstance(sent_snapshot, RawPerceptionSnapshot)
        assert sent_snapshot.states == {}
        assert sent_snapshot.events == ()
        assert sent_snapshot.primary_game == ""
        assert applied == []
    finally:
        coordinator.stop(timeout=2.0)


def test_camera_call_change_none_novel_digest_and_18s_ttl_not_dropped() -> None:
    from application.perception.proactive_gate import compute_proactive_turn_threshold, maybe_trigger_proactive_turn

    enqueued: list[str] = []
    coord = PerceptionCoordinator(
        get_api_config=lambda: SimpleNamespace(
            perception_enabled=True, perception_proactive_enabled=True,
            perception_salience_threshold=0.85, perception_proactive_cooldown_sec=25.0,
        ),
        resolve_character=lambda: None, is_chat_busy=lambda: False,
        apply_reflex=lambda *_args: None,
        enqueue_proactive_turn=lambda prompt: (enqueued.append(prompt), True)[1],
    )
    coord.set_video_call_active(True)
    cfg = coord.current_config()
    now = time.time()
    coord.rp_input_cache.record_decision(
        PerceptionDigestResult(digest="对方穿着粉色外套", salience=0.45, importance="low", scene="camera_call", visual_change="detail", created_at=now),
        proactive_threshold=0.71,
    )
    maybe_trigger_proactive_turn(coord, cfg)
    assert len(enqueued) == 1
    assert "粉色外套" in coord.rp_input_cache.take_turn_context(
        turn_id="t1", proactive=True, salience_threshold=compute_proactive_turn_threshold(coord) or 0.0
    )
    coord.gatekeeper.reset()
    obs_now = time.time()
    coord.rp_input_cache.record_decision(
        PerceptionDigestResult(digest="对方正在整理头发，神情专注", salience=0.45, importance="low", scene="camera_call", visual_change="none", created_at=obs_now - 11.0),
        proactive_threshold=0.71,
    )
    assert len(coord.rp_input_cache._visual.beats) == 2
    maybe_trigger_proactive_turn(coord, cfg)
    assert len(enqueued) == 2
    assert "整理头发" in coord.rp_input_cache.take_turn_context(
        turn_id="t2", proactive=True, salience_threshold=compute_proactive_turn_threshold(coord) or 0.0
    )
    before = len(coord.rp_input_cache._notable_events)
    coord.rp_input_cache.record_decision(
        PerceptionDigestResult(digest="对方正在整理头发，神情专注。", salience=0.45, importance="low", scene="camera_call", visual_change="none", created_at=obs_now),
        proactive_threshold=0.71,
    )
    assert len(coord.rp_input_cache._notable_events) == before
