"""Strategy-driven RP context renderer combining S4 recall and S7 ContextRenderStrategy."""

from __future__ import annotations

from collections.abc import Sequence

from core.perception.cache.episodes import EpisodeArchive
from core.perception.cache.formatter import PERCEPTION_CONTEXT_MARKER, _tr_rp
from core.perception.cache.tracks import (
    SubtitleTrack,
    VisualTrack,
    clean_visual_summary,
    dedupe_incremental_visual_clauses,
    is_near_identical,
    observation_key,
    register_visual_clauses,
    text_source_label,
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

_DEFAULT_STRUCTURED_RP_TEMPLATES: dict[str, str] = {
    "perception.ctx_section_now": "【此刻】",
    "perception.ctx_section_recent": "【近期动态】",
    "perception.ctx_section_recent_transcript": "【近期字幕与文字】",
    "perception.ctx_section_archive": "【前情背景（仅供参考）】",
    "perception.ctx_section_knowledge_notes": "【知识要点回顾】",
    "perception.ctx_section_story_archive": "【剧情前情回顾】",
    "perception.ctx_tag_screen": "画面",
    "perception.ctx_tag_slide": "板书/幻灯",
    "perception.ctx_tag_scene": "场景",
    "perception.ctx_tag_camera": "镜头",
    "perception.ctx_tag_visual": "视觉",
    "perception.ctx_tag_cut": "切镜",
    "perception.ctx_tag_overall": "总体纪要",
    "perception.ctx_tag_episode": "分段 #{index}",
}

_ENTRY_TAG_KEY_MAP: dict[str, str] = {
    "screen": "perception.ctx_tag_screen",
    "slide": "perception.ctx_tag_slide",
    "scene": "perception.ctx_tag_scene",
    "camera": "perception.ctx_tag_camera",
    "visual": "perception.ctx_tag_visual",
    "cut": "perception.ctx_tag_cut",
    "overall": "perception.ctx_tag_overall",
}


def _tr_structured(translate: Translator | None, key: str, **params: object) -> str:
    if translate is not None:
        return translate(key, **params)
    template = _DEFAULT_STRUCTURED_RP_TEMPLATES.get(key, key)
    return template.format(**params) if params else template


def _format_structured_entry(translate: Translator | None, item: RenderedContextItem) -> str:
    if item.kind == "player_busy":
        return _tr_rp(translate, "perception.rp_player_busy")
    text = item.text.strip()
    if not text:
        return ""
    if item.kind == "episode":
        tag = _tr_structured(
            translate,
            "perception.ctx_tag_episode",
            index=item.episode_index or 1,
        )
        return f"  * [{tag}] {text}"
    if item.kind == "text":
        tag = _source_tag(item.source or "subtitle", translate)
        return f"  * [{tag}] {text}"
    tag_key = _ENTRY_TAG_KEY_MAP.get(item.kind, "perception.ctx_tag_visual")
    tag = _tr_structured(translate, tag_key)
    return f"  * [{tag}] {text}"


def _render_structured_sections(
    rendered: RenderedContext,
    translate: Translator | None,
) -> list[str]:
    lines: list[str] = []
    for section in rendered.sections:
        entry_lines = [
            formatted
            for item in section.items
            if (formatted := _format_structured_entry(translate, item))
        ]
        if not entry_lines:
            continue
        lines.append(_tr_structured(translate, section.heading_key))
        lines.extend(entry_lines)
    return lines


def _source_tag(source: str, translate: Translator | None) -> str:
    if translate is not None:
        key = (
            f"perception.source_{source}"
            if source in {"highlight", "subtitle", "cursor"}
            else "perception.source_subtitle"
        )
        return translate(key)
    return text_source_label(source)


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
    body_lines = _render_structured_sections(rendered, translate)
    if not body_lines:
        return "", consumed_seq

    meta_suffix = (
        _tr_rp(translate, "perception.rp_game_suffix", game=active_game) if active_game else ""
    )
    intro_key = "perception.rp_intro_video_call" if video_call_active else "perception.rp_intro"
    lines = [
        f"{PERCEPTION_CONTEXT_MARKER}{meta_suffix}",
        _tr_rp(translate, intro_key),
        *body_lines,
    ]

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
            lines.append(_tr_rp(translate, "perception.rp_no_new_changes_hint"))
        elif fresh_items and has_older_items:
            preview = " / ".join(s[:36] for s in fresh_items[-2:])
            lines.append(_tr_rp(translate, "perception.rp_fresh_delta_hint", preview=preview))

    return "\n".join(lines), snapshot_max_seq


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
            if item.seq > consumed_seq and item.timestamp >= cutoff:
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
    "collect_pending_proactive_candidates",
    "render_cache_locked",
    "render_rp_context_with_strategies",
]
