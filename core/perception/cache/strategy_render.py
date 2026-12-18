"""Strategy-driven RP context renderer combining S4 recall and S7 ContextRenderStrategy."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Literal, Protocol

from core.perception.cache.episodes import EpisodeArchive
from core.perception.cache.formatter import PERCEPTION_CONTEXT_MARKER
from core.perception.cache.tracks import (
    SubtitleTrack,
    VisualTrack,
    clean_visual_summary,
    dedupe_incremental_visual_clauses,
    is_near_identical,
    observation_key,
    register_visual_clauses,
)
from core.perception.models import CachedPerceptionEvent, VisualBeat
from core.perception.policy import PerceptionMemoryPolicy
from core.perception.strategies.contracts import (
    ContextRenderInput,
    ProactiveCandidate,
    RenderedContext,
    RenderedContextItem,
    ResolvedStrategyBundle,
)
from sdk.lang import Translator

_NOW_FRESHNESS_FALLBACK_SEC = 15.0


class StructuredContextRenderer(Protocol):
    """Injected localized template renderer (implemented in `ai.llm.template.perception`)."""

    def __call__(
        self,
        sections_or_rendered: RenderedContext,
        *,
        active_game: str | None = None,
        video_call_active: bool | None = None,
        delta_mode: Literal["none", "stale", "fresh"] = "none",
        fresh_preview: str = "",
        translate: Translator | None = None,
    ) -> str: ...


_ENTRY_TAG_KEY_MAP: dict[str, str] = {
    "screen": "perception.ctx_tag_screen",
    "slide": "perception.ctx_tag_slide",
    "scene": "perception.ctx_tag_scene",
    "camera": "perception.ctx_tag_camera",
    "visual": "perception.ctx_tag_visual",
    "cut": "perception.ctx_tag_cut",
    "overall": "perception.ctx_tag_overall",
}

_SOURCE_TAG_KEY_MAP: dict[str, str] = {
    "highlight": "perception.source_highlight",
    "subtitle": "perception.source_subtitle",
    "cursor": "perception.source_cursor",
    "page": "perception.source_page",
}


def _format_fallback_entry(item: RenderedContextItem, translate: Translator | None) -> str:
    if item.kind == "player_busy":
        return (
            translate("perception.rp_player_busy")
            if translate is not None
            else "  * [player_busy]"
        )
    text = item.text.strip()
    if not text:
        return ""
    if translate is None:
        if item.kind == "episode" and item.episode_index is not None:
            tag = f"episode#{item.episode_index}"
        else:
            tag = item.source or item.kind if item.kind == "text" else item.kind
        return f"  * [{tag}] {text}"
    if item.kind == "episode":
        tag = translate("perception.ctx_tag_episode", index=item.episode_index or 1)
    elif item.kind == "text":
        src = str(item.source or "subtitle").strip() or "subtitle"
        tag = translate(_SOURCE_TAG_KEY_MAP.get(src, "perception.source_subtitle"))
    else:
        tag = translate(_ENTRY_TAG_KEY_MAP.get(item.kind, "perception.ctx_tag_visual"))
    return f"  * [{tag}] {text}"


def _render_fallback_text(
    rendered: RenderedContext,
    *,
    translate: Translator | None,
    active_game: str,
    video_call_active: bool,
    delta_mode: Literal["none", "stale", "fresh"],
    fresh_preview: str,
) -> str:
    body_lines: list[str] = []
    for section in rendered.sections:
        entries = [
            line for item in section.items if (line := _format_fallback_entry(item, translate))
        ]
        if entries:
            heading = (
                translate(section.heading_key) if translate is not None else f"[{section.kind}]"
            )
            body_lines.append(heading)
            body_lines.extend(entries)
    if not body_lines:
        return ""
    if translate is None:
        suffix = f" ({active_game})" if active_game else ""
        lines = [f"{PERCEPTION_CONTEXT_MARKER}{suffix}", *body_lines]
        if delta_mode == "stale":
            lines.append("[delta: stale]")
        elif delta_mode == "fresh" and fresh_preview:
            lines.append(f"[delta: fresh | {fresh_preview}]")
        return "\n".join(lines)
    meta_suffix = translate("perception.rp_game_suffix", game=active_game) if active_game else ""
    intro_key = "perception.rp_intro_video_call" if video_call_active else "perception.rp_intro"
    lines = [f"{PERCEPTION_CONTEXT_MARKER}{meta_suffix}", translate(intro_key), *body_lines]
    if delta_mode == "stale":
        lines.append(translate("perception.rp_no_new_changes_hint"))
    elif delta_mode == "fresh" and fresh_preview:
        lines.append(translate("perception.rp_fresh_delta_hint", preview=fresh_preview))
    return "\n".join(lines)


def _trim_subtitles_by_char_budget(items: list, max_chars: int) -> list:
    if max_chars <= 0 or len(items) <= 1:
        return items
    selected = []
    total = 0
    for item in reversed(items):
        length = len(item.text)
        if selected and total + length > max_chars:
            break
        selected.append(item)
        total += length
    selected.reverse()
    return selected


def render_rp_context_with_strategies(
    *,
    bundle: ResolvedStrategyBundle,
    now: float,
    max_age_sec: float,
    include_recent_events: bool,
    pending_only: bool,
    consumed_seq: int,
    active_game: str,
    player_busy: bool,
    updated_at: float,
    visual_track: VisualTrack,
    subtitle_track: SubtitleTrack,
    episode_archive: EpisodeArchive,
    notable_events: Sequence[CachedPerceptionEvent],
    policy: PerceptionMemoryPolicy | None = None,
    translate: Translator | None = None,
    video_call_active: bool = False,
    user_query: str = "",
    focus_recent_only: bool = False,
    structured_renderer: StructuredContextRenderer | None = None,
) -> tuple[str, int]:
    """Render RP perception context via S4 `MemoryStrategy` recall + S7 `ContextRenderStrategy`."""
    mem_spec = bundle.memory.policy_spec()
    effective_window = max_age_sec if max_age_sec > 0 else mem_spec.live_window_sec
    cutoff = now - effective_window if effective_window > 0 else 0.0
    snapshot_max_seq = consumed_seq

    if include_recent_events and not pending_only:
        raw_subs = [item for item in subtitle_track.items if item.timestamp >= cutoff]
    else:
        raw_subs = [
            item
            for item in subtitle_track.items
            if item.timestamp >= cutoff and item.seq > consumed_seq
        ]
    live_subs = _trim_subtitles_by_char_budget(
        raw_subs[-mem_spec.max_text_items :],
        mem_spec.max_text_chars,
    )
    for item in live_subs:
        snapshot_max_seq = max(snapshot_max_seq, item.seq)

    subtitle_keys = subtitle_track.subtitle_keys(recent=16)
    visual_budget = max(1, mem_spec.max_visual_beats)

    if include_recent_events and not pending_only:
        candidate_beats = [b for b in visual_track.beats if b.timestamp >= cutoff]
    else:
        candidate_beats = [
            b
            for b in visual_track.beats
            if b.timestamp >= cutoff and b.seq > consumed_seq
        ]
    for beat in candidate_beats:
        snapshot_max_seq = max(snapshot_max_seq, beat.seq)

    selected_reversed: list[VisualBeat] = []
    seen_visual: set[str] = set()
    for beat in reversed(candidate_beats):
        cleaned = clean_visual_summary(beat.summary, subtitle_keys)
        key = observation_key(cleaned)
        if not key or key in seen_visual:
            continue
        if any(is_near_identical(existing.summary, cleaned, threshold=0.84) for existing in selected_reversed):
            continue
        seen_visual.add(key)
        selected_reversed.append(
            VisualBeat(
                seq=beat.seq,
                timestamp=beat.timestamp,
                kind=beat.kind,
                summary=cleaned,
                salience=beat.salience,
            )
        )
        if len(selected_reversed) >= visual_budget:
            break
    raw_selected_beats = list(reversed(selected_reversed))

    anchor_text = (
        clean_visual_summary(visual_track.scene_anchor, subtitle_keys)
        if visual_track.scene_anchor and visual_track.scene_anchor_at >= cutoff
        else ""
    )
    anchor_is_fresh = visual_track.scene_anchor_seq > consumed_seq
    if anchor_is_fresh:
        snapshot_max_seq = max(snapshot_max_seq, visual_track.scene_anchor_seq)

    seen_clauses: list[tuple[str, tuple[str, ...]]] = []
    deduped_beats: list[VisualBeat] = []
    for beat in raw_selected_beats:
        deduped = dedupe_incremental_visual_clauses(beat.summary, seen_clauses)
        if deduped:
            deduped_beats.append(
                VisualBeat(
                    seq=beat.seq,
                    timestamp=beat.timestamp,
                    kind=beat.kind,
                    summary=deduped,
                    salience=beat.salience,
                )
            )
    if not deduped_beats and anchor_text and (anchor_is_fresh or include_recent_events or not pending_only):
        deduped_beats.append(
            VisualBeat(
                seq=visual_track.scene_anchor_seq,
                timestamp=visual_track.scene_anchor_first_at or visual_track.scene_anchor_at,
                kind="cut",
                summary=anchor_text,
                salience=0.0,
            )
        )
        register_visual_clauses(anchor_text, seen_clauses)

    now_limit = float(getattr(bundle.context_render, "now_max_age_sec", _NOW_FRESHNESS_FALLBACK_SEC))
    current_visual = ""
    current_visual_age: float | None = None
    recent_visuals: list[str] = []
    if deduped_beats:
        latest_beat = deduped_beats[-1]
        latest_age = max(0.0, now - latest_beat.timestamp)
        if latest_age <= now_limit:
            current_visual = latest_beat.summary
            current_visual_age = latest_age
            recent_visuals = [b.summary for b in deduped_beats[:-1]]
        else:
            recent_visuals = [b.summary for b in deduped_beats]

    current_text = ""
    current_text_source = "subtitle"
    current_text_age: float | None = None
    recent_texts: list[tuple[str, str]] = []
    if live_subs:
        latest_sub = live_subs[-1]
        sub_age = max(0.0, now - latest_sub.timestamp)
        if sub_age <= now_limit or pending_only:
            current_text = latest_sub.text
            current_text_source = str(latest_sub.source or "subtitle").strip() or "subtitle"
            current_text_age = sub_age
            recent_texts = [
                (str(item.source or "subtitle").strip() or "subtitle", item.text)
                for item in live_subs[:-1]
            ]
        else:
            recent_texts = [
                (str(item.source or "subtitle").strip() or "subtitle", item.text)
                for item in live_subs
            ]

    current_age_candidates = [a for a in (current_visual_age, current_text_age) if a is not None]
    current_age_sec = min(current_age_candidates) if current_age_candidates else None

    episode_cutoff = now - max(effective_window, 1800.0) if effective_window > 0 else 0.0
    if pending_only or focus_recent_only:
        recalled_episodes = ()
        overall_summary = ""
    else:
        visible_episodes = [ep for ep in episode_archive.episodes if ep.end_ts >= episode_cutoff]
        recalled_episodes = bundle.memory.select_episodes_for_recall(
            visible_episodes,
            query=user_query,
        )
        overall_summary = episode_archive.overall_summary

    for ev in notable_events:
        if ev.timestamp >= cutoff and (
            (include_recent_events and not pending_only) or (not ev.consumed and ev.seq > consumed_seq)
        ):
            snapshot_max_seq = max(snapshot_max_seq, ev.seq)

    render_input = ContextRenderInput(
        now=now,
        current_visual=current_visual,
        current_text=current_text,
        current_text_source=current_text_source,
        current_age_sec=current_age_sec,
        recent_visuals=tuple(recent_visuals),
        recent_texts=tuple(recent_texts),
        episodes=recalled_episodes,
        overall_summary=overall_summary,
        active_game=active_game,
        player_busy=bool(player_busy and updated_at >= cutoff),
        user_query=user_query,
        focus_recent_only=focus_recent_only,
    )
    rendered = bundle.context_render.render(render_input)
    if not rendered.has_content:
        return "", consumed_seq

    delta_mode: Literal["none", "stale", "fresh"] = "none"
    fresh_preview = ""
    if include_recent_events and not pending_only and consumed_seq > 0:
        fresh_items: list[str] = [
            *(b.summary for b in deduped_beats if b.seq > consumed_seq),
            *(item.text for item in live_subs if item.seq > consumed_seq),
        ]
        has_older_items = (
            bool(recalled_episodes or overall_summary)
            or any(b.seq <= consumed_seq for b in deduped_beats)
            or any(item.seq <= consumed_seq for item in live_subs)
        )
        if not fresh_items and has_older_items:
            delta_mode = "stale"
        elif fresh_items and has_older_items:
            delta_mode = "fresh"
            fresh_preview = " / ".join(s[:36] for s in fresh_items[-2:])

    if structured_renderer is not None:
        text = structured_renderer(
            rendered,
            active_game=active_game,
            video_call_active=video_call_active,
            delta_mode=delta_mode,
            fresh_preview=fresh_preview,
            translate=translate,
        ).strip()
    else:
        text = _render_fallback_text(
            rendered,
            translate=translate,
            active_game=active_game,
            video_call_active=video_call_active,
            delta_mode=delta_mode,
            fresh_preview=fresh_preview,
        ).strip()
    if not text:
        return "", consumed_seq
    return text, snapshot_max_seq


def collect_pending_proactive_candidates(
    cache: object,
    *,
    now: float,
    max_age_sec: float = 0.0,
    include_stopped_fallback: bool = False,
) -> tuple[ProactiveCandidate, ...]:
    """Collect unconsumed notable events (plus optional stopped-audio fallback) as S6 candidates."""
    cutoff = now - max_age_sec if max_age_sec > 0 else 0.0
    consumed_seq = getattr(cache, "_consumed_seq", 0)
    candidates: list[ProactiveCandidate] = [
        ProactiveCandidate(
            event_id=f"ev:{ev.seq}",
            summary=ev.summary,
            salience=ev.salience,
            created_at=ev.timestamp,
            is_highlight=ev.is_highlight,
            is_topic_pause=ev.is_topic_pause,
            source=ev.source,
        )
        for ev in getattr(cache, "_notable_events", ())
        if not ev.consumed and ev.seq > consumed_seq and ev.timestamp >= cutoff
    ]
    if include_stopped_fallback and not candidates:
        subtitles = getattr(cache, "_subtitles")
        for item in reversed(subtitles.items):
            if item.source != "page" and item.seq > consumed_seq and item.timestamp >= cutoff:
                candidates.append(
                    ProactiveCandidate(
                        event_id=f"sub:{item.seq}",
                        summary=item.text,
                        salience=0.0,
                        created_at=item.timestamp,
                        is_highlight=(item.source == "highlight"),
                        source=item.source,
                    )
                )
                break
        if not candidates:
            visual = getattr(cache, "_visual")
            for beat in reversed(visual.beats):
                if beat.seq > consumed_seq and beat.timestamp >= cutoff:
                    candidates.append(
                        ProactiveCandidate(
                            event_id=f"vis:{beat.seq}",
                            summary=beat.summary,
                            salience=beat.salience,
                            created_at=beat.timestamp,
                            source="vlm",
                        )
                    )
                    break
    return tuple(candidates)


def render_cache_locked(
    cache: object,
    *,
    now: float,
    max_age_sec: float,
    include_recent_events: bool,
    pending_only: bool,
    translate: Translator | None = None,
    user_query: str = "",
    focus_recent_only: bool = False,
) -> tuple[str, int]:
    """Dispatch `RPInputCache._render_locked` to S4+S7 strategy renderer when runtime is attached."""
    from core.perception.cache.formatter import render_rp_context

    strategy_runtime = getattr(cache, "_strategy_runtime", None)
    if strategy_runtime is not None:
        signals = getattr(cache, "_activity_signals_locked")(now=now)
        _res, bundle = strategy_runtime.resolve(signals)
        getattr(cache, "_sync_strategy_limits_locked")()
        return render_rp_context_with_strategies(
            bundle=bundle,
            now=now,
            max_age_sec=max_age_sec,
            include_recent_events=include_recent_events,
            pending_only=pending_only,
            consumed_seq=getattr(cache, "_consumed_seq"),
            active_game=getattr(cache, "_active_game"),
            player_busy=getattr(cache, "_player_busy"),
            updated_at=getattr(cache, "_updated_at"),
            visual_track=getattr(cache, "_visual"),
            subtitle_track=getattr(cache, "_subtitles"),
            episode_archive=getattr(cache, "_episodes"),
            notable_events=tuple(getattr(cache, "_notable_events")),
            policy=getattr(cache, "policy"),
            translate=translate,
            video_call_active=getattr(cache, "_video_call_active"),
            user_query=user_query,
            focus_recent_only=focus_recent_only,
            structured_renderer=getattr(cache, "_structured_renderer", None),
        )
    return render_rp_context(
        now=now,
        max_age_sec=max_age_sec,
        include_recent_events=include_recent_events,
        pending_only=pending_only,
        consumed_seq=getattr(cache, "_consumed_seq"),
        active_game=getattr(cache, "_active_game"),
        player_busy=getattr(cache, "_player_busy"),
        updated_at=getattr(cache, "_updated_at"),
        visual_track=getattr(cache, "_visual"),
        subtitle_track=getattr(cache, "_subtitles"),
        episode_archive=getattr(cache, "_episodes"),
        notable_events=tuple(getattr(cache, "_notable_events")),
        policy=getattr(cache, "policy"),
        translate=translate,
        video_call_active=getattr(cache, "_video_call_active"),
    )


__all__ = [
    "StructuredContextRenderer",
    "collect_pending_proactive_candidates",
    "render_cache_locked",
    "render_rp_context_with_strategies",
]
