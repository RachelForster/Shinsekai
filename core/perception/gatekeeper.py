"""Gatekeeper policy controlling when digested perception triggers the main RP LLM."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
import threading
import time
from typing import TYPE_CHECKING, Literal

from core.perception.cache import PROACTIVE_EVENT_MAX_AGE_SEC, RPInputCache
from core.perception.models import (
    URGENT_SCREEN_SALIENCE,
    PerceptionConfig,
    ScreenPlaybackAudio,
)

if TYPE_CHECKING:
    from core.perception.strategy_runtime import PerceptionStrategyRuntime


ProactiveAction = Literal["none", "bubble_only", "speak"]


@dataclass(frozen=True, slots=True)
class GatekeeperVerdict:
    """Result of evaluating whether to fire a proactive main-RP turn."""

    allow: bool
    reason: str
    salience: float = 0.0
    scene: str = "auto"
    action: ProactiveAction = "none"
    candidate_summary: str = ""
    effective_threshold: float = 0.0
    ttl_sec: float = 0.0
    strategy_scene: str = ""


class PerceptionGatekeeper:
    """Decide when `RPInputCache` warrants an unsolicited main RP LLM turn."""

    def __init__(
        self,
        *,
        monotonic_fn: Callable[[], float] = time.monotonic,
        strategy_runtime: PerceptionStrategyRuntime | None = None,
    ) -> None:
        self._monotonic = monotonic_fn
        self._strategy_runtime: PerceptionStrategyRuntime | None = strategy_runtime
        self._lock = threading.RLock()
        self._last_proactive_at: float = 0.0
        self._last_conversation_activity_at: float = 0.0
        self._last_user_activity_at: float = 0.0
        self._unanswered_proactive_count: int = 0
        self._last_observed_scene: str = "auto"

    @property
    def strategy_runtime(self) -> PerceptionStrategyRuntime | None:
        return self._strategy_runtime

    def attach_strategy_runtime(self, runtime: PerceptionStrategyRuntime | None) -> None:
        with self._lock:
            self._strategy_runtime = runtime

    def reset(self) -> None:
        """Clear cooldown and conversational engagement tracking."""
        with self._lock:
            self._last_proactive_at = 0.0
            self._last_conversation_activity_at = 0.0
            self._last_user_activity_at = 0.0
            self._unanswered_proactive_count = 0
            self._last_observed_scene = "auto"

    def notify_conversation_activity(self, *, from_user: bool = False) -> None:
        """Record that a real user or assistant message occurred."""
        now = self._monotonic()
        with self._lock:
            self._last_conversation_activity_at = now
            if from_user:
                self._last_user_activity_at = now
                self._unanswered_proactive_count = 0

    def notify_proactive_fired(self) -> None:
        """Record that a proactive perception turn was admitted."""
        now = self._monotonic()
        with self._lock:
            self._last_proactive_at = now
            self._last_conversation_activity_at = now
            self._unanswered_proactive_count += 1

    def engagement_state(self, *, now: float | None = None) -> tuple[int, float | None]:
        """Return `(unanswered_proactive_count, seconds_since_user_reply)`."""
        mono = self._monotonic() if now is None else float(now)
        with self._lock:
            since_user = (
                max(0.0, mono - self._last_user_activity_at)
                if self._last_user_activity_at > 0.0
                else None
            )
            return self._unanswered_proactive_count, since_user

    def evaluate(
        self,
        cache: RPInputCache,
        config: PerceptionConfig,
        *,
        chat_busy: bool = False,
        screen_audio: ScreenPlaybackAudio | None = None,
    ) -> GatekeeperVerdict:
        """Return whether `cache` should trigger a proactive RP turn right now."""
        if not config.enabled:
            return GatekeeperVerdict(False, "perception_disabled")
        if not config.proactive_enabled:
            return GatekeeperVerdict(False, "proactive_disabled")
        if chat_busy:
            return GatekeeperVerdict(False, "chat_busy")
        if not cache.has_context():
            return GatekeeperVerdict(False, "empty_cache")

        now = self._monotonic()
        unanswered, since_user = self.engagement_state(now=now)
        pacing = cache.adaptive_pacing(
            config,
            unanswered_proactive_count=unanswered,
            seconds_since_user_reply=since_user,
        )
        if pacing.scene != "auto":
            with self._lock:
                if (
                    self._last_observed_scene != "auto"
                    and pacing.scene != self._last_observed_scene
                    and pacing.scene != "idle"
                    and self._unanswered_proactive_count > 0
                ):
                    self._unanswered_proactive_count = max(0, self._unanswered_proactive_count - 1)
                    unanswered = self._unanswered_proactive_count
                    pacing = cache.adaptive_pacing(
                        config,
                        unanswered_proactive_count=unanswered,
                        seconds_since_user_reply=since_user,
                    )
                self._last_observed_scene = pacing.scene

        if self._strategy_runtime is not None:
            return self._evaluate_with_strategies(
                cache,
                config,
                pacing=pacing,
                now_mono=now,
                unanswered=unanswered,
                since_user=since_user,
                chat_busy=chat_busy,
                screen_audio=screen_audio,
            )

        event_max_age = max(PROACTIVE_EVENT_MAX_AGE_SEC, pacing.pending_event_max_age_sec)
        effective_salience = cache.pending_salience(max_age_sec=event_max_age)
        urgent = effective_salience >= URGENT_SCREEN_SALIENCE
        if cache.player_busy and not urgent:
            # Avoid interrupting high-APM combat with full TTS dialogue unless critical (>=0.95)
            return GatekeeperVerdict(
                False,
                "player_busy",
                salience=cache.latest_salience,
                scene=pacing.scene,
            )

        playback_stopped = screen_audio == "stopped" and cache.has_recent_pending_observations(
            max_age_sec=event_max_age
        )
        if screen_audio == "playing" and not urgent and not playback_stopped:
            return GatekeeperVerdict(
                False,
                "waiting_for_screen_audio_gap",
                salience=effective_salience,
                scene=pacing.scene,
            )
        if screen_audio == "unavailable" and not urgent and not playback_stopped:
            if not pacing.allow_without_audio:
                return GatekeeperVerdict(
                    False,
                    "waiting_for_screen_audio_gap",
                    salience=effective_salience,
                    scene=pacing.scene,
                )
            since_sub = cache.seconds_since_last_subtitle()
            if (
                pacing.require_subtitle_lull_without_audio_sec > 0.0
                and since_sub is not None
                and since_sub < pacing.require_subtitle_lull_without_audio_sec
            ):
                return GatekeeperVerdict(
                    False,
                    "waiting_for_subtitle_gap",
                    salience=effective_salience,
                    scene=pacing.scene,
                )

        threshold = pacing.proactive_salience_threshold
        if (pacing.scene == "video_call" or not playback_stopped) and (
            effective_salience <= 0.0 or effective_salience < threshold
        ):
            return GatekeeperVerdict(
                False,
                "below_salience_threshold",
                salience=effective_salience,
                scene=pacing.scene,
            )

        if urgent or playback_stopped:
            cooldown_sec = config.proactive_cooldown_sec
            if playback_stopped and unanswered >= 3:
                cooldown_sec = min(600.0, cooldown_sec * 1.5)
        else:
            cooldown_sec = pacing.proactive_cooldown_sec
            if screen_audio == "quiet":
                cooldown_sec = max(cooldown_sec, pacing.quiet_audio_min_interval_sec)
            elif (
                screen_audio == "unavailable"
                and not pacing.recent_highlight
                and not pacing.post_combat_breather
            ):
                cooldown_sec = min(600.0, cooldown_sec * 1.2)

        with self._lock:
            if (
                self._last_proactive_at > 0.0
                and (now - self._last_proactive_at) < cooldown_sec
            ):
                return GatekeeperVerdict(
                    False,
                    "proactive_cooldown",
                    salience=effective_salience,
                    scene=pacing.scene,
                )
            # Small grace window (3.0s) right after user/assistant activity so turns don't collide
            if (
                self._last_conversation_activity_at > 0.0
                and (now - self._last_conversation_activity_at) < 3.0
            ):
                return GatekeeperVerdict(
                    False,
                    "recent_turn_grace",
                    salience=effective_salience,
                    scene=pacing.scene,
                )

        if playback_stopped:
            return GatekeeperVerdict(True, "playback_stopped", salience=effective_salience, scene=pacing.scene, action="speak", effective_threshold=0.0)
        if urgent and screen_audio is not None:
            return GatekeeperVerdict(True, "urgent_screen", salience=effective_salience, scene=pacing.scene, action="speak", effective_threshold=threshold)
        if pacing.post_combat_breather and not urgent:
            return GatekeeperVerdict(True, "post_combat_breather", salience=effective_salience, scene=pacing.scene, action="speak", effective_threshold=threshold)
        if pacing.recent_highlight and not urgent and screen_audio != "quiet":
            return GatekeeperVerdict(True, "highlight_focus", salience=effective_salience, scene=pacing.scene, action="speak", effective_threshold=threshold)
        if screen_audio is not None:
            reason = "quiet_screen" if screen_audio == "quiet" else "adaptive_screen"
            return GatekeeperVerdict(True, reason, salience=effective_salience, scene=pacing.scene, action="speak", effective_threshold=threshold)
        return GatekeeperVerdict(True, "admitted", salience=effective_salience, scene=pacing.scene, action="speak", effective_threshold=threshold)

    def _evaluate_with_strategies(
        self,
        cache: RPInputCache,
        config: PerceptionConfig,
        *,
        pacing: Any,
        now_mono: float,
        unanswered: int,
        since_user: float | None,
        chat_busy: bool,
        screen_audio: ScreenPlaybackAudio | None,
    ) -> GatekeeperVerdict:
        """Evaluate S6 `ProactiveStrategy` from the active S1 YAML `ResolvedStrategyBundle`."""
        from core.perception.strategies.contracts import ProactiveContext

        assert self._strategy_runtime is not None
        now_wall = time.time()
        signals = cache.activity_signals(
            now=now_wall,
            unanswered_proactive_count=unanswered,
            seconds_since_user_reply=since_user,
        )
        _mode_res, bundle = self._strategy_runtime.resolve(signals, now=now_mono)
        cache.sync_active_strategy_limits()
        strategy_scene = bundle.profile.scene_id

        # Shared-screen video call (not live webcam `camera_call`) keeps its stricter threshold
        # even when audio appears stopped.
        if pacing.scene == "video_call" and not cache.video_call_active:
            event_max_age = max(PROACTIVE_EVENT_MAX_AGE_SEC, pacing.pending_event_max_age_sec)
            eff_sal = cache.pending_salience(max_age_sec=event_max_age)
            threshold = pacing.proactive_salience_threshold
            if screen_audio == "playing" and eff_sal < URGENT_SCREEN_SALIENCE:
                return GatekeeperVerdict(
                    False, "waiting_for_screen_audio_gap", salience=eff_sal,
                    scene="video_call", action="none", effective_threshold=threshold,
                    strategy_scene=strategy_scene,
                )
            if eff_sal <= 0.0 or eff_sal < threshold:
                return GatekeeperVerdict(
                    False, "below_salience_threshold", salience=eff_sal,
                    scene="video_call", action="none", effective_threshold=threshold,
                    strategy_scene=strategy_scene,
                )

        include_stopped_fallback = screen_audio == "stopped" and pacing.scene != "video_call"
        candidates = cache.pending_proactive_candidates(
            now=now_wall,
            include_stopped_fallback=include_stopped_fallback,
        )
        if not candidates:
            return GatekeeperVerdict(
                False, "stale_or_empty", scene=pacing.scene,
                action="none", strategy_scene=strategy_scene,
            )

        has_urgent = any(cand.salience >= URGENT_SCREEN_SALIENCE for cand in candidates)
        if has_urgent or screen_audio == "stopped":
            effective_cooldown = config.proactive_cooldown_sec
            if screen_audio == "stopped" and unanswered >= 3:
                effective_cooldown = min(600.0, effective_cooldown * 1.5)
        else:
            effective_cooldown = pacing.proactive_cooldown_sec
            if screen_audio == "quiet":
                effective_cooldown = max(effective_cooldown, pacing.quiet_audio_min_interval_sec)

        with self._lock:
            since_proactive = (
                max(0.0, now_mono - self._last_proactive_at)
                if self._last_proactive_at > 0.0
                else None
            )
            since_turn = (
                max(0.0, now_mono - self._last_conversation_activity_at)
                if self._last_conversation_activity_at > 0.0
                else None
            )

        context = ProactiveContext(
            now=now_wall,
            wall_now=now_wall,
            candidates=candidates,
            chat_busy=chat_busy,
            screen_audio=screen_audio,
            player_busy=cache.player_busy,
            post_combat_breather=pacing.post_combat_breather,
            seconds_since_last_proactive=since_proactive,
            seconds_since_last_turn=since_turn,
            base_salience_threshold=config.salience_threshold,
            base_cooldown_sec=effective_cooldown,
            unanswered_count=unanswered,
        )
        decision = bundle.proactive.evaluate(context)
        if decision.candidate is not None and not bundle.proactive.is_still_fresh(
            decision.candidate, now_wall
        ):
            return GatekeeperVerdict(
                False,
                "stale_candidate_dropped",
                salience=decision.candidate.salience,
                scene=pacing.scene if pacing.scene != "auto" else strategy_scene,
                action="none",
                effective_threshold=decision.effective_threshold,
                ttl_sec=decision.ttl_sec,
                strategy_scene=strategy_scene,
            )

        cand = decision.candidate
        sal = cand.salience if cand is not None else max((c.salience for c in candidates), default=0.0)
        summary = cand.summary if cand is not None else ""
        verdict_scene = pacing.scene if pacing.scene != "auto" else strategy_scene
        return GatekeeperVerdict(
            allow=(decision.action == "speak"),
            reason=decision.reason,
            salience=sal,
            scene=verdict_scene,
            action=decision.action,
            candidate_summary=summary,
            effective_threshold=decision.effective_threshold,
            ttl_sec=decision.ttl_sec,
            strategy_scene=strategy_scene,
        )
