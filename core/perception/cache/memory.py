"""Session Vision Memory (`RPInputCache`) coordinating tracks, dual episodes, policy, and watermarks."""

from __future__ import annotations

from collections import OrderedDict, deque
from collections.abc import Callable, Mapping
import threading
import time
from typing import Any

from core.perception.cache.activity import (
    apply_digest_decision, build_activity_signals, build_summary_job_payload,
    discard_live_window_state, record_screen_text_state, reset_activity_tracking,
    resolve_cache_policy, resolve_cache_translator, stage_live_window_to_episodes,
    sweep_expired_live_window,
)
from core.perception.cache.episodes import EpisodeArchive
from core.perception.cache.strategy_render import (
    StructuredContextRenderer,
    collect_pending_proactive_candidates,
    render_cache_locked,
)
from core.perception.cache.tracks import SubtitleTrack, VisualTrack
from core.perception.cache.turn_snapshot import (
    build_cache_status_dict, build_proactive_trigger_prompt, format_cache_rp_context,
    has_recent_pending_observations_in_cache, take_turn_context_snapshot,
)
from core.perception.models import (
    CachedPerceptionEvent, PerceptionConfig, PerceptionDigestResult,
    ReflexDecision, SceneType, TextObservationSource, VisionEpisode,
)
from core.perception.pacing import AdaptivePacingProfile, SceneActivitySignals, compute_adaptive_pacing
from core.perception.policy import PerceptionMemoryPolicy
from core.perception.strategies.contracts import ProactiveCandidate, ResolvedStrategyBundle
from core.perception.strategy_runtime import PerceptionStrategyRuntime
from sdk.lang import Translator


class RPInputCache:
    """Thread-safe Tier-1 Vision Memory with adaptive policy, dual-stage summaries, and `seq` watermarks."""

    def __init__(
        self,
        *,
        policy: PerceptionMemoryPolicy | None = None,
        max_recent_digests: int | None = None,
        max_subtitles: int | None = None,
        max_episodes: int | None = None,
        archive_batch_size: int | None = None,
        max_notable_events: int | None = None,
        notable_salience_floor: float | None = None,
        translator: Translator | None = None,
        translator_provider: Callable[[], Translator | None] | None = None,
        strategy_runtime: PerceptionStrategyRuntime | None = None,
        structured_renderer: StructuredContextRenderer | None = None,
    ) -> None:
        self._lock = threading.RLock()
        self._translator: Translator | None = translator
        self._translator_provider: Callable[[], Translator | None] | None = translator_provider
        self._strategy_runtime: PerceptionStrategyRuntime | None = strategy_runtime
        self._structured_renderer: StructuredContextRenderer | None = structured_renderer
        self.policy: PerceptionMemoryPolicy = resolve_cache_policy(
            policy=policy,
            max_recent_digests=max_recent_digests,
            max_subtitles=max_subtitles,
            max_episodes=max_episodes,
            archive_batch_size=archive_batch_size,
            max_notable_events=max_notable_events,
            notable_salience_floor=notable_salience_floor,
        )

        self._visual = VisualTrack(max_beats=self.policy.max_visual_track_beats)
        self._subtitles = SubtitleTrack(max_items=self.policy.max_subtitle_track_items, ocr_policy=self.policy.ocr)
        self._episodes = EpisodeArchive(
            max_episodes=self.policy.max_archived_episodes, batch_size=self.policy.archive_batch_size,
            ocr_policy=self.policy.ocr,
        )
        self._max_notable_events = self.policy.max_notable_events

        self._next_seq: int = 0
        self._consumed_seq: int = 0
        self._context_generation: int = 0
        self._frozen_turns: OrderedDict[str, str] = OrderedDict()

        self._current_mood: str = "unclear"
        self._current_mood_at: float = 0.0
        self._recent_scene_votes: deque[tuple[float, str]] = deque(maxlen=5)
        self._first_observation_at: float = 0.0
        self._last_activity_change_at: float = 0.0
        self._combat_busy_since: float = 0.0
        self._combat_ended_at: float = 0.0
        self._combat_peak_salience: float = 0.0
        self._last_subtitle_observed_at: float = 0.0
        self._last_highlight_at: float = 0.0
        self._last_cursor_at: float = 0.0
        self._topic_changed_since_summary: bool = False
        self._notable_events: deque[CachedPerceptionEvent] = deque(maxlen=self._max_notable_events)
        self._latest_salience: float = 0.0
        self._player_busy: bool = False
        self._video_call_active: bool = False
        self._active_game: str = ""
        self._last_reflex: ReflexDecision | None = None
        self._updated_at: float = 0.0
        self._last_latency_ms: float = 0.0
        self._digest_count: int = 0
        if self._strategy_runtime is not None:
            self._sync_strategy_limits_locked()

    @property
    def strategy_runtime(self) -> PerceptionStrategyRuntime | None:
        return self._strategy_runtime

    def attach_strategy_runtime(self, runtime: PerceptionStrategyRuntime | None) -> None:
        with self._lock:
            self._strategy_runtime = runtime
            if runtime is not None:
                self._sync_strategy_limits_locked()

    def _sync_strategy_limits_locked(self) -> None:
        if self._strategy_runtime is None:
            return
        spec = self._strategy_runtime.active_bundle.memory.policy_spec()
        self._subtitles.max_items = spec.max_text_items
        self._subtitles.max_chars = spec.max_text_chars
        self._visual.max_beats = spec.max_visual_beats

    def sync_active_strategy_limits(self) -> None:
        with self._lock:
            self._sync_strategy_limits_locked()

    def resolve_active_strategy_bundle(
        self, *, now: float | None = None, mono_now: float | None = None,
        unanswered_proactive_count: int = 0, seconds_since_user_reply: float | None = None,
    ) -> ResolvedStrategyBundle | None:
        with self._lock:
            if self._strategy_runtime is None:
                return None
            signals = self._activity_signals_locked(
                now=time.time() if now is None else float(now),
                unanswered_proactive_count=unanswered_proactive_count,
                seconds_since_user_reply=seconds_since_user_reply,
            )
            _res, bundle = self._strategy_runtime.resolve(signals, now=mono_now)
            self._sync_strategy_limits_locked()
            return bundle

    def active_memory_strategy(self) -> Any | None:
        return None if self._strategy_runtime is None else self._strategy_runtime.active_bundle.memory

    def effective_live_window_sec(self) -> float:
        mem = self.active_memory_strategy()
        return mem.policy_spec().live_window_sec if mem is not None else self.policy.live_window_sec

    def pending_proactive_candidates(
        self, *, now: float | None = None, max_age_sec: float = 0.0,
        include_stopped_fallback: bool = False,
    ) -> tuple[ProactiveCandidate, ...]:
        ts = time.time() if now is None else float(now)
        with self._lock:
            return collect_pending_proactive_candidates(
                self, now=ts, max_age_sec=max_age_sec, include_stopped_fallback=include_stopped_fallback,
            )

    def _alloc_seq(self) -> int:
        self._next_seq += 1
        return self._next_seq

    def set_video_call_active(self, active: bool) -> None:
        with self._lock:
            self._video_call_active = bool(active)

    def set_active_game_hint(self, game: str) -> None:
        if clean := str(game or "").strip():
            with self._lock:
                self._active_game = self._active_game or clean

    @property
    def video_call_active(self) -> bool:
        with self._lock:
            return self._video_call_active

    def _activity_signals_locked(
        self, *, now: float, unanswered_proactive_count: int = 0, seconds_since_user_reply: float | None = None,
    ) -> SceneActivitySignals:
        return build_activity_signals(
            self, now=now, unanswered_proactive_count=unanswered_proactive_count,
            seconds_since_user_reply=seconds_since_user_reply,
        )

    def _adaptive_pacing_locked(
        self, config: PerceptionConfig | None = None, *, now: float | None = None,
        unanswered_proactive_count: int = 0, seconds_since_user_reply: float | None = None,
    ) -> AdaptivePacingProfile:
        ts = time.time() if now is None else float(now)
        signals = self._activity_signals_locked(
            now=ts, unanswered_proactive_count=unanswered_proactive_count,
            seconds_since_user_reply=seconds_since_user_reply,
        )
        return compute_adaptive_pacing(signals, config or PerceptionConfig(), self.policy)

    def activity_signals(
        self, *, now: float | None = None, unanswered_proactive_count: int = 0,
        seconds_since_user_reply: float | None = None,
    ) -> SceneActivitySignals:
        ts = time.time() if now is None else float(now)
        with self._lock:
            return self._activity_signals_locked(
                now=ts, unanswered_proactive_count=unanswered_proactive_count,
                seconds_since_user_reply=seconds_since_user_reply,
            )

    def adaptive_pacing(
        self, config: PerceptionConfig | None = None, *, now: float | None = None,
        unanswered_proactive_count: int = 0, seconds_since_user_reply: float | None = None,
    ) -> AdaptivePacingProfile:
        with self._lock:
            return self._adaptive_pacing_locked(
                config, now=now, unanswered_proactive_count=unanswered_proactive_count,
                seconds_since_user_reply=seconds_since_user_reply,
            )

    @property
    def current_scene(self) -> SceneType:
        with self._lock:
            return self._adaptive_pacing_locked().scene

    def seconds_since_last_subtitle(self, *, now: float | None = None) -> float | None:
        """Return the time since OCR last saw a subtitle, including repeat readings."""
        ts = time.time() if now is None else float(now)
        with self._lock:
            if self._last_subtitle_observed_at <= 0.0:
                return None
            return max(0.0, ts - self._last_subtitle_observed_at)

    def apply_cloud_guidance(self, guidance: Mapping[str, Any] | None) -> dict[str, Any]:
        """Thread-safely apply adaptive parameter adjustments from the Cloud LLM."""
        with self._lock:
            return self.policy.apply_cloud_guidance(guidance)

    def record_screen_text(
        self, text: str, *, captured_at: float, source: TextObservationSource = "subtitle",
    ) -> bool:
        with self._lock:
            return record_screen_text_state(self, text, captured_at=captured_at, source=source)

    def record_highlighted_text(self, text: str, *, captured_at: float | None = None) -> bool:
        ts = time.time() if captured_at is None else float(captured_at)
        return self.record_screen_text(text, captured_at=ts, source="highlight")

    def record_cursor_text(self, text: str, *, captured_at: float | None = None) -> bool:
        ts = time.time() if captured_at is None else float(captured_at)
        return self.record_screen_text(text, captured_at=ts, source="cursor")

    def record_decision(
        self, result: PerceptionDigestResult, *, proactive_threshold: float | None = None,
    ) -> None:
        with self._lock:
            apply_digest_decision(self, result, proactive_threshold=proactive_threshold)

    @property
    def current_digest(self) -> str:
        with self._lock:
            return self._visual.current_digest or self._visual.scene_anchor

    @property
    def scene_anchor(self) -> str:
        with self._lock:
            return self._visual.scene_anchor

    @property
    def current_mood(self) -> str:
        with self._lock:
            return self._current_mood

    @property
    def overall_summary(self) -> str:
        with self._lock:
            return self._episodes.overall_summary

    @property
    def episodes(self) -> list[VisionEpisode]:
        with self._lock:
            return list(self._episodes.episodes)

    def recent_subtitles(self, *, limit: int = 4, max_age_sec: float = 45.0) -> list[str]:
        with self._lock:
            return self._subtitles.recent_lines(now=time.time(), limit=limit, max_age_sec=max_age_sec)

    def sweep_expired_live_window(self, *, now: float | None = None) -> int:
        """Move beats and subtitles older than `policy.live_window_sec` into episodic staging."""
        ts = time.time() if now is None else float(now)
        with self._lock:
            return sweep_expired_live_window(self, now=ts)

    def prepare_summary_job(self, *, now: float | None = None, force: bool = False) -> dict[str, Any] | None:
        """Sweep aged-out live items and pop a due 2-minute summary job for the Cloud LLM."""
        ts = time.time() if now is None else float(now)
        with self._lock:
            return build_summary_job_payload(self, now=ts, force=force)

    def commit_summary_job(
        self, *, minute_summary: str, overall_summary: str, start_ts: float, end_ts: float,
        mood: str = "unclear", guidance: Mapping[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Store dual-stage Cloud LLM summaries and apply any returned adaptive guidance."""
        with self._lock:
            mem = self.active_memory_strategy()
            spec = mem.policy_spec() if mem is not None else None
            minute_limit = spec.episode_max_chars if spec is not None else self.policy.minute_summary_max_chars
            overall_limit = spec.overall_max_chars if spec is not None else self.policy.overall_summary_max_chars
            self._episodes.record_dual_summary(
                minute_summary=minute_summary, overall_summary=overall_summary,
                start_ts=start_ts, end_ts=end_ts, mood=mood or self._current_mood,
                minute_max_chars=minute_limit,
                overall_max_chars=overall_limit, alloc_seq=self._alloc_seq,
            )
            applied = self.policy.apply_cloud_guidance(guidance)
            if self._strategy_runtime is not None:
                self.resolve_active_strategy_bundle()
            return applied

    def needs_episode_compaction(self, *, min_items: int | None = None) -> bool:
        with self._lock:
            return self._episodes.needs_compaction(min_items=min_items)

    def pop_archive_batch(
        self, *, min_items: int | None = None, max_items: int = 20, force: bool = False,
    ) -> list[tuple[float, str, str]]:
        with self._lock:
            return self._episodes.pop_batch(min_items=min_items, max_items=max_items, force=force)

    def append_episode(
        self, summary: str, *, start_ts: float, end_ts: float,
        mood: str = "unclear", overall_summary: str | None = None,
    ) -> VisionEpisode | None:
        with self._lock:
            return self._episodes.append(
                summary, start_ts=start_ts, end_ts=end_ts, mood=mood, alloc_seq=self._alloc_seq,
                overall_summary=overall_summary,
                minute_max_chars=max(140, self.policy.minute_summary_max_chars),
                overall_max_chars=self.policy.overall_summary_max_chars,
            )

    @property
    def latest_salience(self) -> float:
        with self._lock:
            return self._latest_salience

    @property
    def unconsumed_peak_salience(self) -> float:
        return self.pending_salience()

    def pending_salience(self, *, max_age_sec: float = 0.0) -> float:
        with self._lock:
            cutoff = time.time() - max_age_sec if max_age_sec > 0 else 0.0
            return max(
                (
                    ev.salience for ev in self._notable_events
                    if not ev.consumed and ev.seq > self._consumed_seq and ev.timestamp >= cutoff
                ),
                default=0.0,
            )

    @property
    def player_busy(self) -> bool:
        with self._lock:
            return self._player_busy

    def has_context(self) -> bool:
        with self._lock:
            return bool(
                self._episodes.overall_summary or self._episodes.episodes
                or self._visual.scene_anchor or self._visual.beats
                or self._subtitles.items or self._notable_events
            )

    def has_unconsumed_notable(self) -> bool:
        with self._lock:
            return any(not ev.consumed and ev.seq > self._consumed_seq for ev in self._notable_events)

    def mark_consumed(self, *, up_to_seq: int | None = None) -> None:
        with self._lock:
            target_seq = self._next_seq if up_to_seq is None else max(self._consumed_seq, int(up_to_seq))
            self._consumed_seq = target_seq
            for ev in self._notable_events:
                if ev.seq <= target_seq:
                    ev.consumed = True

    def set_translator_provider(self, provider: Callable[[], Translator | None] | None) -> None:
        with self._lock:
            self._translator_provider = provider

    def set_structured_renderer(self, renderer: StructuredContextRenderer | None) -> None:
        with self._lock:
            self._structured_renderer = renderer

    def _resolve_translator(self, explicit: Translator | None = None) -> Translator | None:
        return resolve_cache_translator(self, explicit)

    def format_for_rp_context(
        self, *, consume: bool = True, max_age_sec: float = 300.0,
        include_recent_events: bool = False, pending_only: bool = False,
        translate: Translator | None = None, user_query: str = "",
        focus_recent_only: bool = False,
    ) -> str:
        return format_cache_rp_context(
            self, consume=consume, max_age_sec=max_age_sec,
            include_recent_events=include_recent_events, pending_only=pending_only,
            translate=translate, now=time.time(), user_query=user_query,
            focus_recent_only=focus_recent_only,
        )

    def _render_locked(
        self, *, now: float, max_age_sec: float, include_recent_events: bool,
        pending_only: bool, translate: Translator | None = None,
        user_query: str = "", focus_recent_only: bool = False,
    ) -> tuple[str, int]:
        return render_cache_locked(
            self, now=now, max_age_sec=max_age_sec, include_recent_events=include_recent_events,
            pending_only=pending_only, translate=translate,
            user_query=user_query, focus_recent_only=focus_recent_only,
        )

    def take_turn_context(
        self, *, turn_id: str = "", proactive: bool = False, salience_threshold: float = 0.0,
        allow_consumed_context: bool = False, translate: Translator | None = None,
        user_query: str = "", focus_recent_only: bool = False,
    ) -> str:
        with self._lock:
            return take_turn_context_snapshot(
                self, turn_id=turn_id, proactive=proactive, salience_threshold=salience_threshold,
                allow_consumed_context=allow_consumed_context, translate=translate, now=time.time(),
                user_query=user_query, focus_recent_only=focus_recent_only,
            )

    def has_recent_pending_observations(self, *, max_age_sec: float | None = None) -> bool:
        return has_recent_pending_observations_in_cache(
            self, max_age_sec=max_age_sec, now=time.time(),
        )

    def format_proactive_trigger_prompt(
        self, *, consume: bool = True, translate: Translator | None = None,
    ) -> str:
        return build_proactive_trigger_prompt(
            self, consume=consume, translate=translate, now=time.time(),
        )

    @property
    def context_generation(self) -> int:
        with self._lock:
            return self._context_generation

    def clear(self) -> None:
        with self._lock:
            self._next_seq = 0
            self._consumed_seq = 0
            self._context_generation += 1
            self._frozen_turns.clear()
            self._visual.clear()
            self._subtitles.clear()
            self._episodes.clear()
            self.policy.reset_adaptive()
            self._video_call_active = False
            reset_activity_tracking(self, preserve_episodes=False)

    def archive_live_window_for_pause(self) -> None:
        with self._lock:
            self.mark_consumed()
            self._subtitles.reset_raw_tracking()

    def discard_live_window_for_pause(self) -> None:
        with self._lock:
            discard_live_window_state(self, clear_staging=True)

    def reset_working_window_preserving_episodes(self) -> None:
        with self._lock:
            stage_live_window_to_episodes(self)
            discard_live_window_state(self, clear_staging=False)

    def clear_screen_text(self, *, preserve_highlights: bool = False) -> None:
        with self._lock:
            self._subtitles.clear(preserve_highlights=preserve_highlights)
            self._last_subtitle_observed_at = 0.0
            self._last_cursor_at = 0.0
            if not preserve_highlights:
                self._last_highlight_at = 0.0

    def to_status_dict(self, config: PerceptionConfig | None = None) -> dict[str, Any]:
        with self._lock:
            return build_cache_status_dict(self, config)
