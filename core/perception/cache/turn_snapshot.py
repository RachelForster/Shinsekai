"""RP turn context extraction, proactive trigger prompt rendering, and status snapshots."""

from __future__ import annotations

import time
from typing import Any

from core.perception.cache.formatter import PROACTIVE_EVENT_MAX_AGE_SEC
from core.perception.models import PerceptionConfig
from core.perception.pacing import proactive_scene_delivery_hint
from sdk.lang import Translator


def _proactive_event_max_age(cache: Any, pacing: Any) -> float:
    base = max(PROACTIVE_EVENT_MAX_AGE_SEC, pacing.pending_event_max_age_sec)
    runtime = getattr(cache, "_strategy_runtime", None)
    if runtime is not None:
        proactive = runtime.active_bundle.proactive
        strat_ttl = float(
            getattr(proactive, "max_ttl_sec", getattr(proactive, "ttl_sec", 0.0)) or 0.0
        )
        base = max(base, strat_ttl)
    return base


def take_turn_context_snapshot(
    cache: Any,
    *,
    turn_id: str = "",
    proactive: bool = False,
    salience_threshold: float = 0.0,
    allow_consumed_context: bool = False,
    translate: Translator | None = None,
    now: float | None = None,
    user_query: str = "",
    focus_recent_only: bool = False,
) -> str:
    """Render and freeze (by `turn_id`) the perception context block (caller holds lock)."""
    clean_turn_id = str(turn_id or "").strip()
    if clean_turn_id and clean_turn_id in cache._frozen_turns:
        return cache._frozen_turns[clean_turn_id]

    tr_fn = cache._resolve_translator(translate)
    current_ts = time.time() if now is None else float(now)
    if proactive:
        pacing = cache._adaptive_pacing_locked(now=current_ts)
        event_max_age = _proactive_event_max_age(cache, pacing)
        peak = cache.pending_salience(max_age_sec=event_max_age)
        if peak < salience_threshold:
            return ""
        trigger_cutoff = current_ts - event_max_age
        trigger_event = max(
            (
                ev
                for ev in cache._notable_events
                if not ev.consumed
                and ev.seq > cache._consumed_seq
                and ev.timestamp >= trigger_cutoff
            ),
            key=lambda ev: (ev.salience, ev.seq),
            default=None,
        )
        block, snapshot_seq = cache._render_locked(
            now=current_ts,
            max_age_sec=max(16.0, event_max_age) if salience_threshold else event_max_age,
            include_recent_events=False,
            pending_only=True,
            translate=tr_fn,
        )
        if block:
            if trigger_event is not None and block.count("\n  * ") >= 2:
                focus_line = (
                    tr_fn(
                        "perception.rp_trigger_focus",
                        focus=trigger_event.summary[:72],
                    )
                    if tr_fn is not None
                    else (
                        f"- 本次触发焦点：{trigger_event.summary[:72]}"
                        "（聚焦此新变化自然回应一句，切勿逐条复述或重复旧话题）"
                    )
                )
                block = f"{block}\n{focus_line}"
            delivery_hint = proactive_scene_delivery_hint(
                pacing,
                translate=tr_fn,
            )
            if not delivery_hint and getattr(cache, "_strategy_runtime", None) is not None:
                hint_key = cache._strategy_runtime.active_bundle.profile.delivery_hint_key
                if hint_key and tr_fn is not None:
                    delivery_hint = tr_fn(hint_key)
            if delivery_hint:
                block = f"{block}\n{delivery_hint}"
    elif allow_consumed_context:
        block, snapshot_seq = cache._render_locked(
            now=current_ts,
            max_age_sec=cache.effective_live_window_sec(),
            include_recent_events=True,
            pending_only=False,
            translate=tr_fn,
            user_query=user_query,
            focus_recent_only=focus_recent_only,
        )
    else:
        block, snapshot_seq = cache._render_locked(
            now=current_ts,
            max_age_sec=cache.effective_live_window_sec(),
            include_recent_events=False,
            pending_only=True,
            translate=tr_fn,
            user_query=user_query,
            focus_recent_only=focus_recent_only,
        )

    if snapshot_seq > cache._consumed_seq:
        cache.mark_consumed(up_to_seq=snapshot_seq)
    if clean_turn_id:
        cache._frozen_turns[clean_turn_id] = block
        while len(cache._frozen_turns) > 12:
            cache._frozen_turns.popitem(last=False)
    return block


def build_proactive_trigger_prompt(
    cache: Any,
    *,
    consume: bool = True,
    translate: Translator | None = None,
    now: float | None = None,
) -> str:
    """Build a standalone proactive trigger prompt from pending observations."""
    current_ts = time.time() if now is None else float(now)
    with cache._lock:
        tr_fn = cache._resolve_translator(translate)
        event_max_age = _proactive_event_max_age(
            cache, cache._adaptive_pacing_locked(now=current_ts)
        )
        video_call_active = bool(getattr(cache, "_video_call_active", False))
    context_block = cache.format_for_rp_context(
        consume=consume,
        max_age_sec=event_max_age,
        include_recent_events=False,
        pending_only=True,
        translate=tr_fn,
    )
    if not context_block:
        return ""
    suffix_key = (
        "perception.proactive_trigger_prompt_video_call_suffix"
        if video_call_active
        else "perception.proactive_trigger_prompt_suffix"
    )
    fallback_suffix = (
        "[系统事件：你们正在实时视频通话，对方尚未开口说话，但上述镜头画面刚刚发生了值得你主动回应的变化。"
        "请以角色身份自然地主动说一两句话做出反应。]"
        if video_call_active
        else (
            "[系统事件：玩家并未打字发言，但上述游戏/屏幕画面刚刚发生了值得你主动搭话的关键一幕。"
            "请以角色身份自然地主动说一两句话做出反应。]"
        )
    )
    suffix = tr_fn(suffix_key) if tr_fn is not None else fallback_suffix
    return f"{context_block}\n\n{suffix}"


def format_cache_rp_context(
    cache: Any,
    *,
    consume: bool = True,
    max_age_sec: float = 300.0,
    include_recent_events: bool = False,
    pending_only: bool = False,
    translate: Translator | None = None,
    now: float | None = None,
    user_query: str = "",
    focus_recent_only: bool = False,
) -> str:
    """Thread-safely format RP context and advance consumed watermark if requested."""
    current_ts = time.time() if now is None else float(now)
    with cache._lock:
        tr_fn = cache._resolve_translator(translate)
        block, snapshot_seq = cache._render_locked(
            now=current_ts,
            max_age_sec=max_age_sec,
            include_recent_events=include_recent_events,
            pending_only=pending_only,
            translate=tr_fn,
            user_query=user_query,
            focus_recent_only=focus_recent_only,
        )
        if consume and block and snapshot_seq > cache._consumed_seq:
            cache.mark_consumed(up_to_seq=snapshot_seq)
        return block


def has_recent_pending_observations_in_cache(
    cache: Any,
    *,
    max_age_sec: float | None = None,
    now: float | None = None,
) -> bool:
    """Return True if cache has unconsumed observations within the pending window."""
    current_ts = time.time() if now is None else float(now)
    with cache._lock:
        effective_age = (
            max_age_sec
            if max_age_sec is not None
            else _proactive_event_max_age(
                cache, cache._adaptive_pacing_locked(now=current_ts)
            )
        )
        block, _ = cache._render_locked(
            now=current_ts,
            max_age_sec=effective_age,
            include_recent_events=False,
            pending_only=True,
        )
        return bool(block)


def build_cache_status_dict(
    cache: Any,
    config: PerceptionConfig | None = None,
) -> dict[str, Any]:
    """Render the serializable status projection for `RPInputCache` (caller holds lock)."""
    pacing = cache._adaptive_pacing_locked(config)
    event_max_age = _proactive_event_max_age(cache, pacing)
    return {
        "currentDigest": cache.current_digest,
        "sceneAnchor": cache._visual.scene_anchor,
        "currentScene": pacing.scene,
        "currentMood": cache._current_mood,
        "overallSummary": cache._episodes.overall_summary,
        "latestSalience": round(cache._latest_salience, 3),
        "unconsumedPeakSalience": round(
            cache.pending_salience(max_age_sec=event_max_age), 3
        ),
        "effectiveSalienceThreshold": round(pacing.proactive_salience_threshold, 3),
        "effectiveProactiveCooldownSec": round(pacing.proactive_cooldown_sec, 1),
        "effectiveReflexCooldownSec": round(pacing.reflex_cooldown_sec, 1),
        "playerBusy": cache._player_busy,
        "videoCallActive": bool(getattr(cache, "_video_call_active", False)),
        "activeGame": cache._active_game,
        "episodeCount": len(cache._episodes.episodes),
        "episodes": [ep.to_dict() for ep in list(cache._episodes.episodes)[-4:]],
        "subtitleCount": len(cache._subtitles.items),
        "policy": cache.policy.to_dict(),
        "lastReflex": (
            {
                "act": cache._last_reflex.act,
                "sprite": cache._last_reflex.sprite,
                "bark": cache._last_reflex.bark,
            }
            if cache._last_reflex is not None
            else None
        ),
        "notableEvents": [ev.to_dict() for ev in list(cache._notable_events)[-6:]],
        "digestCount": cache._digest_count,
        "lastLatencyMs": round(cache._last_latency_ms, 1),
        "updatedAt": cache._updated_at or None,
        **(
            {"strategyRuntime": cache._strategy_runtime.status_dict()}
            if getattr(cache, "_strategy_runtime", None) is not None
            else {}
        ),
    }
