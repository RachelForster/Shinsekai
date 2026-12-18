"""A page of screen text reaches the chat as one entry and never counts as subtitles."""

from __future__ import annotations

from types import SimpleNamespace
import time

from application.perception.coordinator import PerceptionCoordinator
from core.perception.cache import RPInputCache
from core.perception.models import PerceptionDigestResult
from core.perception.policy import PerceptionMemoryPolicy, ScreenOcrPolicy

PAGE = "\n".join(f"第{index}段正文写着不同的内容" for index in range(12))


def _read_again(text: str) -> str:
    return text.replace("第3段正文", "第3段止文")


def test_reading_the_same_page_again_does_not_pile_up() -> None:
    cache = RPInputCache()
    now = time.time()
    assert cache.record_screen_text(PAGE, captured_at=now - 3.0, source="page")
    assert not cache.record_screen_text(_read_again(PAGE), captured_at=now - 2.0, source="page")
    assert not cache.record_screen_text(PAGE, captured_at=now - 1.0, source="page")

    context = cache.format_for_rp_context(include_recent_events=True)
    assert context.count("第0段正文") == 1
    assert "第11段正文" in context
    assert "[屏幕文字]" in context
    assert cache.recent_subtitles() == []


def test_a_new_page_replaces_the_old_one_and_keeps_a_short_trace() -> None:
    cache = RPInputCache()
    now = time.time()
    cache.record_screen_text(PAGE, captured_at=now - 5.0, source="page")
    other = "\n".join(f"另一页第{index}行" + "很长的说明" * 12 for index in range(12))
    assert cache.record_screen_text(other, captured_at=now - 1.0, source="page")

    items = [item for item in cache._subtitles.items if item.source == "page"]
    assert len(items) == 1 and "另一页第0行" in items[0].text
    staged = [text for _ts, kind, text in cache._episodes.staging if kind == "屏幕文字"]
    assert len(staged) == 1 and staged[0].startswith("第0段正文") and len(staged[0]) <= 240


def test_page_text_does_not_look_like_a_lecture_or_subtitles() -> None:
    cache = RPInputCache()
    cache.record_screen_text(PAGE, captured_at=time.time(), source="page")
    signals = cache.activity_signals(now=time.time())
    assert signals.subtitle_count_30s == 0
    assert signals.seconds_since_last_subtitle is None


def test_the_recognition_loop_files_pages_and_subtitles_separately() -> None:
    modes: list[str] = []
    decided: list[str] = []

    class _Client:
        def read_screen_text(self, frame, _config):
            modes.append(frame.ocr_scope.mode)
            return PAGE if frame.image_base64 == "UEFHRQ==" else "今晚就出发"

        def decide(self, _snapshot, _config, **kwargs):
            decided.append(kwargs["screen_text"])
            return PerceptionDigestResult()

    coord = PerceptionCoordinator(
        get_api_config=lambda: SimpleNamespace(
            perception_enabled=True, perception_ocr_enabled=True, perception_ocr_interval_sec=0.5,
        ),
        resolve_character=lambda: None,
        is_chat_busy=lambda: False,
        apply_reflex=lambda *_args: None,
        enqueue_proactive_turn=lambda _prompt: False,
        decision_client=_Client(),  # type: ignore[arg-type]
    )
    frame = {"source": "screen_share", "screenShareActive": True, "ocrScope": {"mode": "auto"}}

    def wait_for(text: str) -> bool:
        deadline = time.time() + 3.0
        while time.time() < deadline:
            if any(text in item.text for item in coord.rp_input_cache._subtitles.items):
                return True
            time.sleep(0.02)
        return False

    coord.start()
    try:
        coord.ingest({**frame, "imageBase64": "UEFHRQ==", "frameDiff": 0.1})
        assert wait_for("第0段正文")
        assert coord._latest_ocr[1] == ""
        coord.ingest({**frame, "imageBase64": "VklERU8=", "frameDiff": 0.1})
        assert wait_for("今晚就出发")
        assert coord.rp_input_cache.recent_subtitles() == ["今晚就出发"]
    finally:
        coord.stop(timeout=2.0)
    assert modes[:2] == ["auto", "auto"]
    assert all("正文" not in text for text in decided)


def test_unified_screen_ocr_policy_flows_into_cache_and_survives_reset() -> None:
    custom_ocr = ScreenOcrPolicy(
        page_text_max_chars=160,
        staged_page_max_chars=60,
        page_same_similarity=0.95,
        page_evict_similarity=0.6,
    )
    policy = PerceptionMemoryPolicy(ocr=custom_ocr)
    cache = RPInputCache(policy=policy)
    now = time.time()
    assert cache.record_screen_text(PAGE, captured_at=now - 5.0, source="page")
    first_stored = next(item for item in cache._subtitles.items if item.source == "page")
    assert len(first_stored.text) <= 160

    other = "\n".join(f"全新页面第{index}行内容" for index in range(12))
    assert cache.record_screen_text(other, captured_at=now - 1.0, source="page")
    staged = [text for _ts, kind, text in cache._episodes.staging if kind == "屏幕文字"]
    assert len(staged) == 1 and len(staged[0]) <= 60

    cache.clear()
    assert isinstance(cache.policy.ocr, ScreenOcrPolicy)
    assert cache.policy.ocr == custom_ocr
