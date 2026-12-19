"""The reflex switch decides whether the local perception model may show bubbles or swap sprites.

With `perception_reflex_enabled` off (the default for new installs) the local model only
describes and scores the screen; reacting is left to the character's own turn.
"""

from __future__ import annotations

import base64
import io
import json
from pathlib import Path
import time
from types import SimpleNamespace
from typing import Any

import pytest

from ai.llm.template.core.context import TemplateContext
from ai.perception.decision_client import _TEST_IMAGE_BASE64, PerceptionDecisionClient
from application.perception.coordinator import PerceptionCoordinator
from application.perception.cursor_reader import CursorPatch, CursorSample
from application.perception.text_reflex_worker import maybe_schedule_text_micro_reflex
from config.models import ApiConfig, normalize_saved_api_config_dict
from core.perception.gatekeeper import GatekeeperVerdict, PerceptionGatekeeper
from core.perception.models import (
    PerceptionConfig,
    PerceptionDigestResult,
    PerceptionFrame,
    ReflexDecision,
    ScreenOcrScope,
)
from core.storage.codecs import PydanticYamlCodec
from test.unit.application.perception.privacy_fakes import FakeDesktop, share

CHARACTER = SimpleNamespace(
    name="Nanami",
    character_brief="",
    sprites=[{"path": "calm.png"}, {"path": "surprised.png"}],
    emotion_tags="立绘 1：平静\n立绘 2：惊讶\n",
)
Applied = list[tuple[str, int | None, str]]


def _api(*, reflex: bool, **extra: Any) -> SimpleNamespace:
    return SimpleNamespace(perception_reflex_enabled=reflex, perception_reflex_cooldown_sec=1.0, **extra)


def _coordinator(api: SimpleNamespace, applied: Applied, **kwargs: Any) -> PerceptionCoordinator:
    return PerceptionCoordinator(
        get_api_config=lambda: api,
        resolve_character=lambda: CHARACTER,
        is_chat_busy=lambda: False,
        apply_reflex=lambda name, sprite, bark: applied.append((name, sprite, bark)),
        enqueue_proactive_turn=lambda _prompt: False,
        **kwargs,
    )


def test_new_installs_start_with_the_switch_off_and_saved_choices_are_kept() -> None:
    codec = PydanticYamlCodec(ApiConfig, pre_decode=normalize_saved_api_config_dict)

    assert ApiConfig().perception_reflex_enabled is False
    assert ApiConfig.model_validate({}).perception_reflex_enabled is False
    assert codec.default().perception_reflex_enabled is False
    assert codec.decode(b"").perception_reflex_enabled is False
    # A file saved before the switch existed ran with reflexes on and keeps them on.
    assert codec.decode(b"perception_enabled: true\n").perception_reflex_enabled is True
    assert codec.decode(b"perception_reflex_enabled: false\n").perception_reflex_enabled is False
    assert codec.decode(b"perception_reflex_enabled: null\n").perception_reflex_enabled is False
    assert codec.decode(b"perception_reflex_enabled: true\n").perception_reflex_enabled is True
    assert normalize_saved_api_config_dict(None) is None
    # The runtime view is derived from ApiConfig on every read and never saved on its own.
    assert PerceptionConfig().reflex_enabled is False
    assert PerceptionConfig.from_api_config(ApiConfig()).reflex_enabled is False
    assert PerceptionConfig.from_api_config(SimpleNamespace()).reflex_enabled is False


@pytest.mark.parametrize(
    ("saved", "expected"),
    [
        (None, False),
        ("perception_enabled: true\nperception_reflex_cooldown_sec: 12.0\n", True),
        ("perception_enabled: true\nperception_reflex_enabled: false\n", False),
        ("perception_enabled: true\nperception_reflex_enabled: true\n", True),
    ],
    ids=["fresh-install", "saved-before-the-switch-existed", "explicit-off", "explicit-on"],
)
def test_app_stores_load_api_yaml_with_the_right_reflex_default(
    tmp_path: Path, saved: str | None, expected: bool,
) -> None:
    from application.runtime.stores import build_app_stores

    if saved is not None:
        config_dir = tmp_path / "data" / "config"
        config_dir.mkdir(parents=True)
        (config_dir / "api.yaml").write_text(saved, encoding="utf-8")

    stores = build_app_stores(tmp_path, bind_globals=False)
    try:
        assert stores.api_settings.get().perception_reflex_enabled is expected
    finally:
        stores.close()


@pytest.mark.parametrize(
    ("saved", "expected"),
    [
        (None, False),
        ("", False),
        ("perception_enabled: true\nperception_reflex_cooldown_sec: 12.0\n", True),
        ("perception_enabled: true\nperception_reflex_enabled: false\n", False),
        ("perception_enabled: true\nperception_reflex_enabled: null\n", False),
        ("perception_enabled: true\nperception_reflex_enabled: true\n", True),
    ],
    ids=[
        "fresh-install",
        "empty-file",
        "saved-before-the-switch-existed",
        "explicit-off",
        "explicit-null",
        "explicit-on",
    ],
)
def test_yaml_fallback_and_chat_startup_apply_the_same_reflex_migration(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, saved: str | None, expected: bool,
) -> None:
    from application.chat.runtime.startup import load_chat_config_with_stores
    from config.config_manager import ConfigManager
    from config.yaml_fallback import load_yaml_app_config, load_yaml_file

    config_dir = tmp_path / "data" / "config"
    if saved is not None:
        config_dir.mkdir(parents=True)
        (config_dir / "api.yaml").write_text(saved, encoding="utf-8")

    fallback = load_yaml_app_config(
        load_yaml_file,
        api_path=config_dir / "api.yaml",
        system_path=config_dir / "system_config.yaml",
        characters_path=config_dir / "characters.yaml",
        background_path=config_dir / "background.yaml",
        effect_path=config_dir / "effect.yaml",
    )
    assert fallback.api_config.perception_reflex_enabled is expected

    # Chat startup retains the YAML fallback when neither shinsekai.db nor characters.yaml exists.
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("SHINSEKAI_PROJECT_ROOT", str(tmp_path))
    monkeypatch.setattr(ConfigManager, "_instance", None)
    monkeypatch.setattr(ConfigManager, "_backends_by_root", {})
    config_manager, stores = load_chat_config_with_stores()
    try:
        assert stores is None
        assert config_manager.active_backend is None
        assert config_manager.config.api_config.perception_reflex_enabled is expected
    finally:
        if stores is not None:
            stores.close()


class _SnowResponse(io.BytesIO):
    """A local model reply that offers a bark even when told not to."""

    headers = {"Content-Type": "application/json"}

    def __init__(self) -> None:
        content = json.dumps(
            {
                "scene": "casual_media",
                "mood": "calm",
                "visual_change": "cut",
                "digest": "窗外开始下雪",
                "salience": 0.5,
                "player_busy": False,
                "reflex": {"sprite_id": 2, "bark": "下雪了！"},
            },
            ensure_ascii=False,
        )
        super().__init__(json.dumps({"choices": [{"message": {"content": content}}]}).encode("utf-8"))


@pytest.mark.parametrize("reflex_on", [False, True])
def test_decision_loop_uses_the_reflex_disabled_prompt_and_shows_nothing_when_off(reflex_on: bool) -> None:
    sent: list[dict[str, Any]] = []
    client = PerceptionDecisionClient()

    def fake_open(request: Any, timeout: float = 10.0) -> _SnowResponse:
        sent.append(json.loads(request.data.decode("utf-8")))
        return _SnowResponse()

    client._open = fake_open  # type: ignore[method-assign]
    applied: Applied = []
    api = _api(
        reflex=reflex_on,
        perception_use_gguf=False,
        perception_model="Qwen/Qwen3-VL-2B-Instruct",
        perception_ocr_enabled=False,
    )
    coord = _coordinator(api, applied, decision_client=client)
    coord.start()
    try:
        coord.ingest({"source": "screen_share", "screenShareActive": True, "imageBase64": _TEST_IMAGE_BASE64})
        coord.wait_for_buffered_context(timeout=5.0)
    finally:
        coord.stop()

    assert len(sent) == 1
    system_prompt = sent[0]["messages"][0]["content"]
    ctx = TemplateContext(locale="zh_CN")
    disabled_rule = ctx.tr("perception.decision_reflex_disabled")
    reaction_rule = ctx.tr("perception.decision_reaction_watching_screen")
    # The model still describes and scores the screen either way.
    assert coord.rp_input_cache.current_digest == "窗外开始下雪"
    if reflex_on:
        assert reaction_rule in system_prompt and disabled_rule not in system_prompt
        assert applied == [("Nanami", 1, "下雪了！")]
    else:
        assert disabled_rule in system_prompt and reaction_rule not in system_prompt
        assert applied == []


@pytest.mark.parametrize("reflex_on", [False, True])
def test_cloud_text_reflex_is_not_requested_when_off(reflex_on: bool) -> None:
    calls: list[Any] = []

    def fake_cloud(messages: Any) -> str:
        calls.append(messages)
        return '{"sprite_id": 2, "bark": "大过滤器听起来挺吓人的"}'

    applied: Applied = []
    coord = _coordinator(_api(reflex=reflex_on, perception_enabled=True), applied, cloud_complete=fake_cloud)
    coord.set_pinned_scene("knowledge_video")
    coord.set_screen_share_active(True)
    wall = 2000.0
    for offset, line in enumerate(("人们把射电望远镜对准了同一片天空，", "但如果大过滤器的理论是真的，", "那宇宙里没有外星人反而更危险。")):
        coord.rp_input_cache.record_screen_text(line, captured_at=wall + offset)

    scheduled = maybe_schedule_text_micro_reflex(
        coord, coord.current_config(), time_fn=lambda: wall + 3.0, monotonic_fn=lambda: 1000.0, run_sync=True,
    )

    assert scheduled is reflex_on
    assert len(calls) == (1 if reflex_on else 0)
    assert applied == ([("Nanami", 1, "大过滤器听起来挺吓人的")] if reflex_on else [])


def test_switch_turned_off_while_a_reflex_is_in_flight_drops_it() -> None:
    api = _api(reflex=True, perception_enabled=True)
    applied: Applied = []

    def cloud_reply_after_switch_off(_messages: Any) -> str:
        api.perception_reflex_enabled = False  # The user flips the switch while the request runs.
        return '{"sprite_id": 2, "bark": "大过滤器听起来挺吓人的"}'

    coord = _coordinator(api, applied, cloud_complete=cloud_reply_after_switch_off)
    coord.set_pinned_scene("knowledge_video")
    coord.set_screen_share_active(True)
    for offset, line in enumerate(("人们把射电望远镜对准了同一片天空，", "但如果大过滤器的理论是真的，", "那宇宙里没有外星人反而更危险。")):
        coord.rp_input_cache.record_screen_text(line, captured_at=2000.0 + offset)

    assert maybe_schedule_text_micro_reflex(
        coord, coord.current_config(), time_fn=lambda: 2003.0, monotonic_fn=lambda: 1000.0, run_sync=True,
    )
    assert applied == []


class _BubbleOnlyGatekeeper(PerceptionGatekeeper):
    def evaluate(self, *_args: Any, **_kwargs: Any) -> GatekeeperVerdict:
        return GatekeeperVerdict(
            allow=False,
            reason="below_threshold",
            salience=0.6,
            scene="casual_media",
            action="bubble_only",
            candidate_summary="屏幕上弹出新邮件提醒",
        )


@pytest.mark.parametrize("reflex_on", [False, True])
def test_proactive_gate_bubble_only_stays_silent_when_off(reflex_on: bool) -> None:
    applied: Applied = []
    queued: list[str] = []
    coord = PerceptionCoordinator(
        get_api_config=lambda: _api(reflex=reflex_on, perception_enabled=True),
        resolve_character=lambda: CHARACTER,
        is_chat_busy=lambda: False,
        apply_reflex=lambda name, sprite, bark: applied.append((name, sprite, bark)),
        enqueue_proactive_turn=lambda prompt: queued.append(prompt) or True,
        gatekeeper=_BubbleOnlyGatekeeper(),
    )

    coord._maybe_trigger_proactive(coord.current_config())

    assert queued == []
    assert applied == ([("Nanami", None, "（屏幕上弹出新邮件提醒…）")] if reflex_on else [])


class _HighlightProbe:
    def __init__(self) -> None:
        self.current_sample = CursorSample(x=300, y=260, left_down=True)

    def prepare_thread(self) -> None:
        pass

    def sample(self) -> CursorSample:
        return self.current_sample

    def read_selected_text(self, _x: int, _y: int) -> str:
        return "引力透镜弯曲星光的推导公式"

    def capture_patch(self, _bbox: Any, *, mode: str = "cursor", captured_at: float | None = None) -> CursorPatch:
        frame = PerceptionFrame(
            image_base64=base64.b64encode(b"unused").decode("ascii"),
            source="cursor_ocr",
            captured_at=captured_at or time.time(),
            ocr_scope=ScreenOcrScope(mode=mode),  # type: ignore[arg-type]
        )
        return CursorPatch(frame=frame, luma_thumb=bytes([40]) * 128)

    def close(self) -> None:
        pass


@pytest.mark.parametrize("reflex_on", [False, True])
def test_highlight_reading_bubble_follows_the_switch_but_still_reaches_the_character(reflex_on: bool) -> None:
    applied: Applied = []
    probe = _HighlightProbe()
    api = _api(reflex=reflex_on, perception_cursor_reading_enabled=True)
    coord = _coordinator(api, applied, cursor_probe=probe, window_inventory=FakeDesktop())
    share(coord)  # the focus is in the shared window
    now_wall = time.time()

    assert coord.step_cursor_once(now_mono=101.2, now_wall=now_wall) is None
    probe.current_sample = CursorSample(x=460, y=262, left_down=False)
    observation = coord.step_cursor_once(now_mono=101.5, now_wall=now_wall + 0.3)

    assert observation is not None and observation.source == "highlight"
    assert applied == ([("Nanami", None, "（正在读：引力透镜弯曲星光的推导公式）")] if reflex_on else [])
    context = coord.rp_input_cache.format_for_rp_context(consume=False, include_recent_events=True)
    assert "引力透镜弯曲星光的推导公式" in context


def test_direct_reflex_requires_both_the_caller_config_and_the_live_switch() -> None:
    applied: Applied = []
    api = _api(reflex=False)
    coord = _coordinator(api, applied)
    decision = ReflexDecision(act=True, sprite_id=2, bark="门开了？")
    kwargs: dict[str, Any] = {
        "character_name": "Nanami",
        "expressions": {},
        "sprite_count": 2,
        "sprite_choices": {1: "平静", 2: "惊讶"},
    }

    assert coord._maybe_fire_reflex(decision, config=PerceptionConfig(reflex_enabled=True), **kwargs) is None
    api.perception_reflex_enabled = True
    assert coord._maybe_fire_reflex(decision, config=PerceptionConfig(reflex_enabled=False), **kwargs) is None
    assert applied == []
    assert coord._maybe_fire_reflex(decision, config=PerceptionConfig(reflex_enabled=True), **kwargs) is not None
    assert applied == [("Nanami", 1, "门开了？")]
