"""Observation ingestion, activity tracking, and pacing signal builders for `RPInputCache`."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
import time
from typing import Any

from core.perception.policy import PerceptionMemoryPolicy
from core.perception.strategies.contracts import MemoryCompactionInput
from sdk.lang import Translator

from core.perception.cache.tracks import (
    clean_visual_summary,
    is_ambient_reaction_bark,
    is_near_identical,
    observation_key,
    text_source_label,
)
from core.perception.models import (
    CachedPerceptionEvent,
    PerceptionConfig,
    PerceptionDigestResult,
    TextObservationSource,
    normalize_scene_mood,
    normalize_scene_type,
    normalize_visual_change,
)
from core.perception.pacing import (
    POST_COMBAT_BREATHER_WINDOW_SEC,
    SceneActivitySignals,
    majority_scene_vote,
)


def resolve_cache_policy(
    *,
    policy: PerceptionMemoryPolicy | None = None,
    max_recent_digests: int | None = None,
    max_subtitles: int | None = None,
    max_episodes: int | None = None,
    archive_batch_size: int | None = None,
    max_notable_events: int | None = None,
    notable_salience_floor: float | None = None,
) -> PerceptionMemoryPolicy:
    """Resolve and normalize an initial `PerceptionMemoryPolicy` for `RPInputCache`."""
    effective_policy = policy if policy is not None else PerceptionMemoryPolicy()
    if max_recent_digests is not None:
        effective_policy.max_visual_track_beats = max(2, int(max_recent_digests))
    if max_subtitles is not None:
        effective_policy.max_subtitle_track_items = max(4, int(max_subtitles))
    if max_episodes is not None:
        effective_policy.max_archived_episodes = max(2, int(max_episodes))
    if archive_batch_size is not None:
        effective_policy.archive_batch_size = max(4, int(archive_batch_size))
    if max_notable_events is not None:
        effective_policy.max_notable_events = max(4, int(max_notable_events))
    if notable_salience_floor is not None:
        effective_policy.notable_salience_floor = max(
            0.1, min(1.0, float(notable_salience_floor))
        )
    effective_policy._baseline = effective_policy.to_dict()
    return effective_policy


def resolve_cache_translator(
    cache: Any,
    explicit: Translator | None = None,
) -> Translator | None:
    """Resolve the effective translator for `RPInputCache` rendering."""
    if explicit is not None:
        return explicit
    if cache._translator_provider is not None:
        try:
            resolved = cache._translator_provider()
            if resolved is not None:
                return resolved
        except Exception:
            pass
    return cache._translator


def reset_activity_tracking(cache: Any, *, preserve_episodes: bool = False) -> None:
    """Reset transient visual/subtitle/combat activity counters on `RPInputCache`."""
    cache._current_mood = "unclear"
    cache._current_mood_at = 0.0
    cache._recent_scene_votes.clear()
    cache._first_observation_at = 0.0
    cache._last_activity_change_at = 0.0
    cache._combat_busy_since = 0.0
    cache._combat_ended_at = 0.0
    cache._combat_peak_salience = 0.0
    cache._last_subtitle_observed_at = 0.0
    cache._last_highlight_at = 0.0
    cache._last_cursor_at = 0.0
    cache._topic_changed_since_summary = False
    cache._notable_events.clear()
    if not preserve_episodes:
        cache._latest_salience = 0.0
        cache._player_busy = False
        cache._active_game = ""
        cache._last_reflex = None
        cache._updated_at = 0.0
        cache._last_latency_ms = 0.0
        cache._digest_count = 0


def discard_live_window_state(cache: Any, *, clear_staging: bool = True) -> None:
    """Drop the current share's live visual/text tracks and invalidate frozen turn snapshots."""
    cache._visual.clear()
    cache._subtitles.clear(preserve_highlights=False)
    cache._frozen_turns.clear()
    cache._context_generation += 1
    if clear_staging:
        cache._episodes.staging.clear()
    reset_activity_tracking(cache, preserve_episodes=True)
    cache._player_busy = False
    cache.mark_consumed()


def build_activity_signals(
    cache: Any,
    *,
    now: float,
    unanswered_proactive_count: int = 0,
    seconds_since_user_reply: float | None = None,
) -> SceneActivitySignals:
    """Aggregate recent visual, text, and interaction counters into `SceneActivitySignals`."""
    explicit_scene = majority_scene_vote(cache._recent_scene_votes, now=now, window_sec=20.0)
    subtitle_count_30s = sum(
        1
        for item in cache._subtitles.items
        if item.source == "subtitle" and 0.0 <= now - item.timestamp <= 30.0
    )
    visual_cuts_30s = sum(
        1
        for beat in cache._visual.beats
        if beat.kind == "cut" and 0.0 <= now - beat.timestamp <= 30.0
    )
    post_combat_sec: float | None = None
    if (
        not cache._player_busy
        and cache._combat_ended_at > 0.0
        and 0.0 <= now - cache._combat_ended_at <= POST_COMBAT_BREATHER_WINDOW_SEC
    ):
        post_combat_sec = now - cache._combat_ended_at
    static_sec = (
        max(0.0, now - cache._last_activity_change_at)
        if cache._last_activity_change_at > 0.0
        else 0.0
    )
    since_sub = cache.seconds_since_last_subtitle(now=now)
    since_hl = max(0.0, now - cache._last_highlight_at) if cache._last_highlight_at > 0.0 else None
    since_cur = max(0.0, now - cache._last_cursor_at) if cache._last_cursor_at > 0.0 else None
    return SceneActivitySignals(
        explicit_scene=explicit_scene,
        cloud_scene=cache.policy.cloud_scene,
        scene_pace=cache.policy.scene_pace,
        mood=cache._current_mood,
        player_busy=cache._player_busy,
        camera_call=bool(getattr(cache, "_video_call_active", False)),
        post_combat_breather_sec=post_combat_sec,
        combat_peak_salience=cache._combat_peak_salience,
        active_game=cache._active_game,
        subtitle_count_30s=subtitle_count_30s,
        seconds_since_last_subtitle=since_sub,
        seconds_since_last_highlight=since_hl,
        seconds_since_last_cursor=since_cur,
        visual_cuts_30s=visual_cuts_30s,
        static_duration_sec=static_sec,
        unanswered_proactive_count=unanswered_proactive_count,
        seconds_since_user_reply=seconds_since_user_reply,
    )


def record_screen_text_state(
    cache: Any,
    text: str,
    *,
    captured_at: float,
    source: TextObservationSource = "subtitle",
) -> bool:
    """Ingest a subtitle, highlight, or cursor text line into `cache` (caller holds lock)."""
    clean_raw = str(text or "").strip()
    changed = cache._subtitles.record_text(
        text,
        captured_at=captured_at,
        alloc_seq=cache._alloc_seq,
        on_evict=cache._episodes.stage,
        source=source,
    )
    if not clean_raw:
        return changed

    cache._updated_at = max(cache._updated_at, captured_at)
    if cache._first_observation_at <= 0.0:
        cache._first_observation_at = captured_at
    if source == "subtitle" and observation_key(clean_raw):
        cache._last_subtitle_observed_at = max(cache._last_subtitle_observed_at, captured_at)
    if not changed:
        return changed

    cache._last_activity_change_at = max(cache._last_activity_change_at, captured_at)
    if source == "highlight":
        cache._last_highlight_at = max(cache._last_highlight_at, captured_at)
        hl_summary = clean_raw[:160]
        hl_key = observation_key(hl_summary)
        if len(hl_key) >= 6 and (
            not cache._notable_events
            or observation_key(cache._notable_events[-1].summary) != hl_key
        ):
            cache._notable_events.append(
                CachedPerceptionEvent(
                    summary=hl_summary,
                    salience=0.72,
                    game=cache._active_game,
                    timestamp=captured_at,
                    consumed=False,
                    seq=cache._alloc_seq(),
                    source="highlight",
                    is_highlight=True,
                )
            )
    elif source == "cursor":
        cache._last_cursor_at = max(cache._last_cursor_at, captured_at)
    return changed


def apply_digest_decision(
    cache: Any,
    result: PerceptionDigestResult,
    *,
    proactive_threshold: float | None = None,
) -> None:
    """Apply a structured perception decision onto `cache` tracks and counters (caller holds lock)."""
    raw_digest = str(result.digest or "").strip()
    salience = max(0.0, min(1.0, float(result.salience or 0.0)))
    now = float(result.created_at or time.time())
    scene_tag = normalize_scene_type(result.scene)
    mood = normalize_scene_mood(result.mood)
    visual_change = normalize_visual_change(result.visual_change, has_digest=bool(raw_digest))

    was_busy = cache._player_busy
    now_busy = bool(result.player_busy)
    if now_busy:
        if not was_busy:
            cache._combat_busy_since = now
            cache._combat_peak_salience = salience
        else:
            cache._combat_peak_salience = max(cache._combat_peak_salience, salience)
        cache._combat_ended_at = 0.0
    elif was_busy:
        cache._combat_ended_at = now
    cache._player_busy = now_busy
    cache._latest_salience = salience

    if result.game:
        cache._active_game = str(result.game).strip()[:64]
    if scene_tag and scene_tag != "auto":
        cache._recent_scene_votes.append((now, scene_tag))
    if mood and mood != "unclear":
        cache._current_mood = mood
        cache._current_mood_at = now
    elif cache._current_mood_at > 0 and now - cache._current_mood_at > 25.0:
        cache._current_mood = "unclear"

    if result.reflex.act and not is_ambient_reaction_bark(result.reflex.bark):
        cache._last_reflex = result.reflex
    elif result.reflex.act and cache._last_reflex is None:
        cache._last_reflex = replace(result.reflex, bark="")

    cache._updated_at = max(cache._updated_at, now)
    if cache._first_observation_at <= 0.0:
        cache._first_observation_at = now
    if (visual_change != "none" and raw_digest) or now_busy or was_busy:
        cache._last_activity_change_at = max(cache._last_activity_change_at, now)
    elif cache._last_activity_change_at <= 0.0:
        cache._last_activity_change_at = now
    cache._last_latency_ms = float(result.latency_ms or 0.0)
    cache._digest_count += 1

    if result.ocr_text:
        record_screen_text_state(cache, result.ocr_text, captured_at=now)

    subtitle_keys = cache._subtitles.subtitle_keys(recent=10)
    cleaned_visual = clean_visual_summary(raw_digest, subtitle_keys) if raw_digest else ""
    cache._visual.record_visual(
        cleaned_visual,
        visual_change=visual_change,
        salience=salience,
        now=now,
        alloc_seq=cache._alloc_seq,
        on_evict=cache._episodes.stage,
    )
    if visual_change == "cut" and cleaned_visual:
        cache._topic_changed_since_summary = True

    base_cfg = PerceptionConfig(
        salience_threshold=(
            proactive_threshold
            if proactive_threshold is not None
            else cache.policy.proactive_salience_threshold
        )
    )
    pacing = cache._adaptive_pacing_locked(base_cfg, now=now)
    floor = cache.policy.notable_salience_floor
    if proactive_threshold is not None:
        floor = min(floor, proactive_threshold)
    if pacing.scene != "auto" or pacing.post_combat_breather or pacing.recent_highlight:
        floor = min(floor, pacing.proactive_salience_threshold)
    if now_busy:
        floor = min(floor, max(0.65, base_cfg.salience_threshold - 0.18))
    if cache._video_call_active and raw_digest:
        floor = min(floor, 0.35)
    if salience >= floor:
        event_summary = cleaned_visual
        if not event_summary:
            unconsumed_sub = next(
                (
                    item.text
                    for item in reversed(cache._subtitles.items)
                    if item.source != "page" and item.seq > cache._consumed_seq
                ),
                "",
            )
            event_summary = unconsumed_sub or raw_digest or cache._visual.scene_anchor
        if event_summary and not any(
            observation_key(ev.summary) == observation_key(event_summary)
            or is_near_identical(ev.summary, event_summary, threshold=0.84)
            for ev in list(cache._notable_events)[-4:]
        ):
            cache._notable_events.append(
                CachedPerceptionEvent(
                    summary=event_summary,
                    salience=salience,
                    game=cache._active_game,
                    timestamp=now,
                    consumed=False,
                    seq=cache._alloc_seq(),
                    source="vlm",
                    is_highlight=False,
                    is_topic_pause=(visual_change == "cut"),
                )
            )


def stage_live_window_to_episodes(cache: Any) -> None:
    """Merge live visual and subtitle items chronologically into episode staging (caller holds lock)."""
    merged = [
        *((beat.timestamp, "画面", beat.summary) for beat in cache._visual.beats),
        *(
            (sub.timestamp, text_source_label(sub.source), sub.text)
            for sub in cache._subtitles.items
        ),
    ]
    merged.sort(key=lambda item: item[0])
    for ts, kind, text in merged:
        cache._episodes.stage(ts, kind, text)


def sweep_expired_live_window(cache: Any, *, now: float) -> int:
    """Move beats and subtitles older than the active live window into staging (caller holds lock)."""
    window_sec = cache.effective_live_window_sec()
    cutoff = now - window_sec
    aged: list[tuple[float, str, str]] = []
    cache._visual.evict_older_than(cutoff, lambda t, k, s: aged.append((t, k, s)))
    cache._subtitles.evict_older_than(cutoff, lambda t, k, s: aged.append((t, k, s)))
    aged.sort(key=lambda item: item[0])
    for item_ts, kind, text in aged:
        cache._episodes.stage(item_ts, kind, text)
    return len(aged)


def build_summary_job_payload(cache: Any, *, now: float, force: bool) -> dict[str, Any] | None:
    """Sweep aged live items and pop a due summary job for the Cloud LLM (caller holds lock)."""
    sweep_expired_live_window(cache, now=now)
    memory_strategy = cache.active_memory_strategy()
    if memory_strategy is not None:
        spec = memory_strategy.policy_spec()
        if not cache._episodes.staging:
            return None
        metrics = MemoryCompactionInput(
            staged_item_count=len(cache._episodes.staging),
            staged_char_count=cache._episodes.staged_char_count(),
            seconds_since_last_summary=cache._episodes.seconds_since_last_summary(now),
            page_or_topic_changed=bool(getattr(cache, "_topic_changed_since_summary", False)),
        )
        decision = memory_strategy.should_compact(metrics)
        if not force and not decision.should_compact:
            return None
        batch = cache._episodes.pop_strategy_batch(
            now=now,
            max_items=max(36, spec.max_text_items),
        )
        if not batch:
            return None
        cache._topic_changed_since_summary = False
        return {
            "batch": batch,
            "previous_overall_summary": cache._episodes.overall_summary,
            "recent_episodes": list(cache._episodes.episodes)[-spec.max_recalled_episodes :],
            "policy_snapshot": cache.policy.to_prompt_snapshot(),
            "minute_max_chars": spec.episode_max_chars,
            "overall_max_chars": spec.overall_max_chars,
            "keep_visual_slot_in_summary": spec.keep_visual_slot_in_summary,
            "memory_strategy": memory_strategy.strategy_id,
            "compaction_reason": "force" if force else decision.reason,
            "active_game": cache._active_game,
            "current_mood": cache._current_mood,
        }

    batch = cache._episodes.pop_due_batch(
        now=now,
        interval_sec=cache.policy.minute_summary_interval_sec,
        min_items=cache.policy.min_items_per_summary,
        force=force,
    )
    if not batch:
        return None
    cache._topic_changed_since_summary = False
    return {
        "batch": batch,
        "previous_overall_summary": cache._episodes.overall_summary,
        "recent_episodes": list(cache._episodes.episodes)[-3:],
        "policy_snapshot": cache.policy.to_prompt_snapshot(),
        "minute_max_chars": cache.policy.minute_summary_max_chars,
        "overall_max_chars": cache.policy.overall_summary_max_chars,
        "keep_visual_slot_in_summary": True,
        "active_game": cache._active_game,
        "current_mood": cache._current_mood,
    }
