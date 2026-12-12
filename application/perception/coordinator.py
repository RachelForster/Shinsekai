"""Runtime coordinator connecting raw ingestion, local VLM reflex/digest, and RP Gatekeeper."""

from __future__ import annotations

from collections import deque
from collections.abc import Callable, Collection, Mapping
from dataclasses import replace
import logging
import threading
import time
from typing import Any

from ai.llm.template.integrations.localization import LocaleInput
from ai.perception.cloud_summary import CloudTextCompletionFn
from ai.perception.decision_client import PerceptionDecisionClient
from application.perception.cursor_reader import (
    CursorObservation,
    CursorProbe,
    CursorReadingTracker,
)
from application.perception.decision_runner import run_decision_loop
from application.perception.expressions import (
    allowed_sprite_indices_for,
    character_prompt_metadata,
)
from application.perception.ingestion import (
    build_coordinator_status_snapshot,
    ingest_perception_payload,
)
from application.perception.proactive_gate import (
    compute_proactive_turn_threshold,
    ingest_screen_audio_state,
    maybe_trigger_proactive_turn,
    resolve_screen_audio_for_proactive,
)
from application.perception.reflex_policy import ReflexPolicy, comparison_text
from application.perception.screen_workers import (
    maybe_run_idle_maintenance,
    maybe_schedule_cloud_summary,
    run_cursor_loop,
    run_due_cloud_summary,
    run_ocr_loop,
    step_cursor_once,
)
from application.perception.strategy_wiring import (
    ensure_coordinator_turn_freshness,
    resolve_coordinator_bundle,
    wire_cache_i18n,
)
from application.perception.text_reflex_worker import TextReflexState
from core.perception.cache import RPInputCache
from core.perception.gatekeeper import PerceptionGatekeeper, ScreenPlaybackAudio
from core.perception.models import (
    PerceptionConfig,
    PerceptionDigestResult,
    PerceptionFrame,
    ReflexDecision,
    normalize_scene_mood,
    normalize_scene_type,
)
from core.perception.pacing import AdaptivePacingProfile, compute_adaptive_pacing
from core.perception.raw_buffer import PerceptionRawBuffer
from core.perception.strategies import FreshnessPlan, ModeResolutionResult, ResolvedStrategyBundle, SceneProfileRegistry
from core.perception.strategy_runtime import PerceptionStrategyRuntime

logger = logging.getLogger(__name__)


class PerceptionCoordinator:
    """Orchestrate Tier-0 raw buffer -> local Qwen3-VL-2B -> fast reflex + Vision Memory."""

    def __init__(
        self,
        *,
        get_api_config: Callable[[], Any],
        resolve_character: Callable[[], Any | None],
        is_chat_busy: Callable[[], bool],
        apply_reflex: Callable[[str, int | None, str], None],
        enqueue_proactive_turn: Callable[[str], bool],
        publish_state: Callable[[dict[str, Any]], None] | None = None,
        notify_once: Callable[[str], None] | None = None,
        raw_buffer: PerceptionRawBuffer | None = None,
        rp_input_cache: RPInputCache | None = None,
        gatekeeper: PerceptionGatekeeper | None = None,
        decision_client: PerceptionDecisionClient | None = None,
        cloud_complete: CloudTextCompletionFn | None = None,
        cursor_probe: CursorProbe | None = None,
        resolve_active_sprite_group: Callable[[Any], str | None] | None = None,
        locale: LocaleInput = None,
        scene_registry: SceneProfileRegistry | None = None,
        strategy_runtime: PerceptionStrategyRuntime | None = None,
        request_fresh_capture: Callable[[str], None] | None = None,
    ) -> None:
        self._get_api_config = get_api_config
        self._resolve_character = resolve_character
        self._resolve_active_sprite_group = resolve_active_sprite_group
        self._locale: LocaleInput = locale
        self._is_chat_busy = is_chat_busy
        self._apply_reflex = apply_reflex
        self._enqueue_proactive_turn = enqueue_proactive_turn
        self._publish_state = publish_state or (lambda _state: None)
        self._notify_once = notify_once or (lambda _msg: None)
        self._cloud_complete = cloud_complete
        self._cursor_probe = cursor_probe
        self._cursor_tracker = CursorReadingTracker()
        self._request_fresh_capture = request_fresh_capture

        self.strategy_runtime = strategy_runtime or PerceptionStrategyRuntime(scene_registry=scene_registry)
        self.raw_buffer = raw_buffer or PerceptionRawBuffer()
        if rp_input_cache is None:
            self.rp_input_cache = RPInputCache(strategy_runtime=self.strategy_runtime)
        else:
            self.rp_input_cache = rp_input_cache
            if (
                (strategy_runtime is not None or scene_registry is not None)
                and self.rp_input_cache.strategy_runtime is None
            ):
                self.rp_input_cache.attach_strategy_runtime(self.strategy_runtime)
        wire_cache_i18n(
            self.rp_input_cache,
            lambda: self._locale() if callable(self._locale) else self._locale,
            force_translator=locale is not None,
        )
        self.gatekeeper = gatekeeper or PerceptionGatekeeper(strategy_runtime=self.strategy_runtime)
        if self.gatekeeper.strategy_runtime is None:
            self.gatekeeper.attach_strategy_runtime(self.strategy_runtime)
        self.decision_client = decision_client or PerceptionDecisionClient()
        self._reflex_policy = ReflexPolicy()

        self._lock = threading.RLock()
        self._analysis_progress = threading.Condition(self._lock)
        self._processed_revision = 0
        self._analysis_epoch = 0
        self._stop_event = threading.Event()
        self._wake_event = threading.Event()
        self._ocr_wake_event = threading.Event()
        self._cursor_wake_event = threading.Event()
        self._worker: threading.Thread | None = None
        self._ocr_worker: threading.Thread | None = None
        self._cursor_worker: threading.Thread | None = None
        self._summary_worker: threading.Thread | None = None

        self._screen_share_active = False
        self._video_call_active = False
        self._screen_generation = 0
        self._screen_audio: ScreenPlaybackAudio = "unavailable"
        self._screen_audio_at = 0.0
        self._playback_stopped_at = 0.0
        self._ocr_scope_revision = 0
        self._latest_screen_frame: PerceptionFrame | None = None
        self._latest_visual_screen_frame: PerceptionFrame | None = None
        self._visual_frame_revision = 0
        self._previous_vision_frame: PerceptionFrame | None = None
        self._latest_ocr: tuple[float, str] = (0.0, "")
        self._last_subtitle_monotonic: float = 0.0
        self._latest_highlight: tuple[float, str] = (0.0, "")
        self._latest_cursor_ocr: tuple[float, str] = (0.0, "")
        self._recent_screen_text: deque[tuple[float, str]] = deque(maxlen=2)
        self._last_vision_ocr_key = ""
        self._screen_digest = ""
        self._screen_digest_at = 0.0
        self._last_infer_monotonic = 0.0
        self._last_ocr_monotonic = 0.0
        self._latest_frame_diff = 1.0
        self._latest_screen_frame_diff = 1.0
        self._user_query_refresh_until = 0.0
        self._text_reflex_state = TextReflexState()
        self._attempted_voice_styles: set[tuple[str, str]] = set()
        self._server_verified = False
        self._last_error = ""
        self._warned_unreachable = False

    def current_config(self) -> PerceptionConfig:
        return PerceptionConfig.from_api_config(self._get_api_config())

    def is_effectively_enabled(self) -> bool:
        with self._lock:
            active = self._screen_share_active or self._video_call_active
        return active or self.current_config().enabled

    def start(self) -> None:
        with self._lock:
            if any(
                worker is not None and worker.is_alive()
                for worker in (self._worker, self._ocr_worker, self._cursor_worker)
            ):
                return
            self._stop_event.clear()
            self._worker = threading.Thread(
                target=self._run_loop,
                name="shinsekai-perception-worker",
                daemon=True,
            )
            self._ocr_worker = threading.Thread(
                target=self._run_ocr_loop,
                name="shinsekai-screen-ocr",
                daemon=True,
            )
            self._worker.start()
            self._ocr_worker.start()
            if self._cursor_probe is not None:
                self._cursor_worker = threading.Thread(
                    target=self._run_cursor_loop,
                    name="shinsekai-cursor-reader",
                    daemon=True,
                )
                self._cursor_worker.start()
        self._emit_state()

    def stop(self, *, timeout: float = 3.0) -> None:
        with self._analysis_progress:
            self._stop_event.set()
            self._wake_event.set()
            self._ocr_wake_event.set()
            self._cursor_wake_event.set()
            workers = (self._worker, self._ocr_worker, self._cursor_worker, self._summary_worker)
            self._analysis_progress.notify_all()
        deadline = time.monotonic() + max(0.1, timeout)
        for worker in workers:
            if worker is not None and worker.is_alive():
                worker.join(timeout=max(0.0, deadline - time.monotonic()))
        if self._cursor_probe is not None:
            try:
                self._cursor_probe.close()
            except Exception:
                logger.debug("cursor probe close failed", exc_info=True)

    def _reset_live_observation_state_locked(self) -> None:
        """Reset transient visual/OCR/reflex state (caller holds `self._lock`)."""
        self._screen_audio = "unavailable"
        self._screen_audio_at = 0.0
        self._playback_stopped_at = 0.0
        self._latest_screen_frame = None
        self._latest_visual_screen_frame = None
        self._previous_vision_frame = None
        self._latest_ocr = (0.0, "")
        self._last_subtitle_monotonic = 0.0
        self._latest_highlight = (0.0, "")
        self._latest_cursor_ocr = (0.0, "")
        self._cursor_tracker.reset()
        self._recent_screen_text.clear()
        self._last_vision_ocr_key = ""
        self._screen_digest = ""
        self._screen_digest_at = 0.0
        self._last_ocr_monotonic = 0.0
        self._latest_frame_diff = 1.0
        self._latest_screen_frame_diff = 1.0
        self._user_query_refresh_until = 0.0
        self._text_reflex_state.reset()
        self._reflex_policy.reset()

    def clear(self) -> dict[str, Any]:
        with self._analysis_progress:
            self.raw_buffer.clear()
            self.rp_input_cache.clear()
            if self._video_call_active:
                self.rp_input_cache.set_video_call_active(True)
            self.gatekeeper.reset()
            self.strategy_runtime.reset(clear_pin=False)
            self._analysis_epoch += 1
            self._reset_live_observation_state_locked()
            self._processed_revision = self.raw_buffer.stats()["revision"]
            self._last_infer_monotonic = 0.0
            self._last_error = ""
            self._analysis_progress.notify_all()
        state = self.status_snapshot()
        self._publish_state(state)
        return state

    def _toggle_live_channel(self, channel: str, active: bool) -> dict[str, Any]:
        target_active = bool(active)
        with self._lock:
            was_screen = self._screen_share_active
            was_video = self._video_call_active
            if channel == "screen_share":
                next_screen = target_active
                next_video = False if target_active else was_video
            else:
                next_video = target_active
                next_screen = False if target_active else was_screen
            changed = (next_screen != was_screen) or (next_video != was_video)
            self._screen_share_active = next_screen
            self._video_call_active = next_video
            if changed:
                self._screen_generation += 1
                self._reset_live_observation_state_locked()
                if was_video and not next_video:
                    self.rp_input_cache.set_video_call_active(False)
                    self.raw_buffer.discard_frame("video_call")
                if was_screen and not next_screen:
                    self.raw_buffer.discard_frame("screen_share")
                if target_active:
                    self.rp_input_cache.reset_working_window_preserving_episodes()
                    self.rp_input_cache.set_video_call_active(channel == "video_call")
                    self._warned_unreachable = False
                    self._last_infer_monotonic = 0.0
                else:
                    self.rp_input_cache.archive_live_window_for_pause()
                    if not self.raw_buffer.has_dirty():
                        self._processed_revision = self.raw_buffer.stats()["revision"]
                        self._analysis_progress.notify_all()
        if changed:
            self._wake_event.set()
            self._ocr_wake_event.set()
            self._cursor_wake_event.set()
            self._emit_state()
        return self.status_snapshot()

    def set_screen_share_active(self, active: bool) -> dict[str, Any]:
        return self._toggle_live_channel("screen_share", active)

    def set_video_call_active(self, active: bool) -> dict[str, Any]:
        return self._toggle_live_channel("video_call", active)

    def wait_for_buffered_context(self, timeout: float = 1.8) -> None:
        """Wait for the current raw revision to finish without changing its schedule."""
        with self._analysis_progress:
            if self._worker is None or not self._worker.is_alive():
                return
            revision = self.raw_buffer.stats()["revision"]
            self._wake_event.set()
            self._analysis_progress.wait_for(
                lambda: self._processed_revision >= revision or self._stop_event.is_set(),
                timeout=timeout,
            )

    def ingest(self, payload: Mapping[str, Any]) -> dict[str, Any]:
        """Accept normalized JSON/frame payload from HTTP route, frontend command, or plugin SDK."""
        return ingest_perception_payload(self, payload, time_fn=time.time)

    def status_snapshot(self) -> dict[str, Any]:
        return build_coordinator_status_snapshot(self)

    def _emit_state(self) -> None:
        try:
            self._publish_state(self.status_snapshot())
        except Exception:
            logger.debug("failed to publish perception state", exc_info=True)

    def _allowed_sprite_indices_for(self, character: Any | None) -> frozenset[int] | None:
        return allowed_sprite_indices_for(character, self._resolve_active_sprite_group)

    def _character_prompt_metadata(self) -> tuple[str, str, dict[str, tuple[int, ...]], dict[int, str], int]:
        return character_prompt_metadata(self._resolve_character(), self._resolve_active_sprite_group)

    def _pacing_for_decision(
        self,
        cfg: PerceptionConfig,
        result: PerceptionDigestResult | None = None,
        *,
        now_wall: float | None = None,
    ) -> AdaptivePacingProfile:
        unanswered, since_user = self.gatekeeper.engagement_state()
        signals = self.rp_input_cache.activity_signals(
            now=now_wall,
            unanswered_proactive_count=unanswered,
            seconds_since_user_reply=since_user,
        )
        if result is not None:
            scene_tag = normalize_scene_type(result.scene)
            mood_tag = normalize_scene_mood(result.mood)
            signals = replace(
                signals,
                explicit_scene=scene_tag if scene_tag and scene_tag != "auto" else signals.explicit_scene,
                mood=mood_tag if mood_tag and mood_tag != "unclear" else signals.mood,
                player_busy=bool(result.player_busy),
                active_game=str(result.game or signals.active_game).strip()[:64],
            )
        return compute_adaptive_pacing(signals, cfg, self.rp_input_cache.policy)

    def _maybe_fire_reflex(
        self,
        reflex: ReflexDecision,
        *,
        character_name: str,
        expressions: Mapping[str, tuple[int, ...]],
        sprite_count: int,
        config: PerceptionConfig,
        sprite_choices: Mapping[int, str] | None = None,
        allowed_indices: Collection[int] | None = None,
        fallback_bark: str = "",
        now_mono: float | None = None,
        reflex_cooldown_sec: float | None = None,
        ambient_cooldown_sec: float | None = None,
        allow_ambient: bool = True,
    ) -> ReflexDecision | None:
        if not config.reflex_enabled or not reflex.act or not character_name:
            return None
        if self._is_chat_busy():
            logger.debug("Perception reaction skipped while chat is busy")
            return None
        if allowed_indices is None:
            allowed_indices = self._allowed_sprite_indices_for(self._resolve_character())
        now = time.monotonic() if now_mono is None else float(now_mono)
        with self._lock:
            emitted = self._reflex_policy.select_emission(
                reflex,
                character_name=character_name,
                expressions=expressions,
                sprite_count=sprite_count,
                config=config,
                sprite_choices=sprite_choices,
                allowed_indices=allowed_indices,
                fallback_bark=fallback_bark,
                now=now,
                reflex_cooldown_sec=reflex_cooldown_sec,
                ambient_cooldown_sec=ambient_cooldown_sec,
                allow_ambient=allow_ambient,
            )
        if emitted is None:
            logger.debug("Perception reaction suppressed by cooldown or deduplication")
            return None
        self._apply_reflex(character_name, emitted.sprite, emitted.bark)
        logger.info(
            "Perception reaction emitted (character=%s, sprite_id=%s, bark=%s)",
            character_name,
            emitted.sprite + 1 if emitted.sprite is not None else None,
            emitted.bark,
            extra={"event": "perception.reflex.emitted"},
        )
        return emitted

    def _are_subtitles_active_locked(self, now_mono: float) -> bool:
        """Return True when screen OCR currently sees subtitles or is within the dialogue gap."""
        _ocr_at, ocr_text = self._latest_ocr
        if comparison_text(ocr_text):
            return True
        if self._last_subtitle_monotonic <= 0.0:
            return False
        return (now_mono - self._last_subtitle_monotonic) < self.rp_input_cache.policy.cursor_subtitle_quiet_sec

    def _run_ocr_loop(self) -> None:
        run_ocr_loop(self, time_fn=time.time, monotonic_fn=time.monotonic)

    def step_cursor_once(
        self, *, now_mono: float | None = None, now_wall: float | None = None,
    ) -> CursorObservation | None:
        return step_cursor_once(
            self, now_mono=now_mono, now_wall=now_wall,
            time_fn=time.time, monotonic_fn=time.monotonic,
        )

    def _run_cursor_loop(self) -> None:
        run_cursor_loop(self)

    def run_due_cloud_summary(self, *, now: float | None = None, force: bool = False) -> bool:
        return run_due_cloud_summary(self, now=now, force=force)

    def _maybe_schedule_cloud_summary(self) -> None:
        maybe_schedule_cloud_summary(self, time_fn=time.time)

    def _maybe_run_idle_maintenance(self, cfg: PerceptionConfig) -> None:
        maybe_run_idle_maintenance(self, cfg)

    def _run_loop(self) -> None:
        run_decision_loop(self, time_fn=time.time, monotonic_fn=time.monotonic)

    def _ingest_screen_audio(self, audio: ScreenPlaybackAudio, captured_at_ms: Any) -> None:
        ingest_screen_audio_state(self, audio, captured_at_ms, time_fn=time.time)

    def _screen_audio_for_proactive(self) -> ScreenPlaybackAudio | None:
        return resolve_screen_audio_for_proactive(self, time_fn=time.time)

    def _maybe_trigger_proactive(self, cfg: PerceptionConfig) -> None:
        maybe_trigger_proactive_turn(self, cfg)

    def proactive_turn_threshold(self) -> float | None:
        return compute_proactive_turn_threshold(self)

    def mark_proactive_turn_admitted(self) -> None:
        with self._lock:
            self._playback_stopped_at = 0.0

    def is_user_query_refresh_active(self, *, now_mono: float | None = None) -> bool:
        now = time.monotonic() if now_mono is None else float(now_mono)
        with self._lock:
            return self._user_query_refresh_until > now

    def resolve_strategy_bundle(
        self, *, now_wall: float | None = None, now_mono: float | None = None,
    ) -> tuple[ModeResolutionResult, ResolvedStrategyBundle]:
        return resolve_coordinator_bundle(self, now_wall=now_wall, now_mono=now_mono)

    def set_pinned_scene(self, scene_id: str | None) -> dict[str, Any]:
        with self._lock:
            self.strategy_runtime.set_pinned_scene(scene_id)
            self.rp_input_cache.sync_active_strategy_limits()
        self._emit_state()
        return self.status_snapshot()

    def ensure_turn_freshness(
        self, *, source: str = "user", user_query: str = "",
    ) -> FreshnessPlan:
        return ensure_coordinator_turn_freshness(
            self, source=source, user_query=user_query,
            time_fn=time.time, monotonic_fn=time.monotonic,
        )
