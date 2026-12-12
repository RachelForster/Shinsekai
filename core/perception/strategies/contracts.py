"""Shared immutable contracts, DTOs, and declarative scene specs for Perception strategies."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from core.perception.gatekeeper import ScreenPlaybackAudio
from core.perception.models import VisionEpisode
from core.perception.pacing import (
    POST_COMBAT_BREATHER_WINDOW_SEC,
    RECENT_CURSOR_WINDOW_SEC,
    RECENT_HIGHLIGHT_WINDOW_SEC,
    SceneActivitySignals,
)

StrategyKind = Literal[
    "mode_resolution",
    "ingestion",
    "vlm_perception",
    "memory",
    "freshness",
    "proactive",
    "context_render",
]

STRATEGY_KINDS: tuple[StrategyKind, ...] = (
    "mode_resolution",
    "ingestion",
    "vlm_perception",
    "memory",
    "freshness",
    "proactive",
    "context_render",
)


@dataclass(frozen=True, slots=True)
class StrategyBinding:
    """Declarative reference to a registered strategy ID and its parameters."""

    strategy_id: str
    params: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class SceneMatchRules:
    """Declarative signal matching rules evaluated without hardcoding scene IDs."""

    camera_call: bool | None = None
    player_busy: bool | None = None
    post_combat_breather: bool | None = None
    has_active_game: bool | None = None
    has_recent_highlight: bool | None = None
    has_recent_cursor: bool | None = None
    min_subtitle_count_30s: int | None = None
    max_subtitle_count_30s: int | None = None
    min_static_duration_sec: float | None = None
    max_static_duration_sec: float | None = None
    min_visual_cuts_30s: int | None = None
    max_visual_cuts_30s: int | None = None
    explicit_scenes: tuple[str, ...] = ()
    cloud_scenes: tuple[str, ...] = ()
    moods: tuple[str, ...] = ()
    default_fallback: bool = False
    any_of: tuple["SceneMatchRules", ...] = ()

    def _has_direct_constraints(self) -> bool:
        return any(
            item is not None
            for item in (
                self.camera_call,
                self.player_busy,
                self.post_combat_breather,
                self.has_active_game,
                self.has_recent_highlight,
                self.has_recent_cursor,
                self.min_subtitle_count_30s,
                self.max_subtitle_count_30s,
                self.min_static_duration_sec,
                self.max_static_duration_sec,
                self.min_visual_cuts_30s,
                self.max_visual_cuts_30s,
            )
        ) or bool(self.explicit_scenes or self.cloud_scenes or self.moods)

    def _matches_direct(self, signals: SceneActivitySignals) -> bool:
        if self.camera_call is not None and bool(signals.camera_call) != self.camera_call:
            return False
        if self.player_busy is not None and bool(signals.player_busy) != self.player_busy:
            return False
        breather = (
            not signals.player_busy
            and signals.post_combat_breather_sec is not None
            and 0.0 <= signals.post_combat_breather_sec <= POST_COMBAT_BREATHER_WINDOW_SEC
        )
        if self.post_combat_breather is not None and breather != self.post_combat_breather:
            return False
        active_game = bool(str(signals.active_game or "").strip())
        if self.has_active_game is not None and active_game != self.has_active_game:
            return False
        recent_hl = (
            signals.seconds_since_last_highlight is not None
            and 0.0 <= signals.seconds_since_last_highlight <= RECENT_HIGHLIGHT_WINDOW_SEC
        )
        if self.has_recent_highlight is not None and recent_hl != self.has_recent_highlight:
            return False
        recent_cur = (
            signals.seconds_since_last_cursor is not None
            and 0.0 <= signals.seconds_since_last_cursor <= RECENT_CURSOR_WINDOW_SEC
        )
        if self.has_recent_cursor is not None and recent_cur != self.has_recent_cursor:
            return False
        if (
            self.min_subtitle_count_30s is not None
            and signals.subtitle_count_30s < self.min_subtitle_count_30s
        ):
            return False
        if (
            self.max_subtitle_count_30s is not None
            and signals.subtitle_count_30s > self.max_subtitle_count_30s
        ):
            return False
        if (
            self.min_static_duration_sec is not None
            and signals.static_duration_sec < self.min_static_duration_sec
        ):
            return False
        if (
            self.max_static_duration_sec is not None
            and signals.static_duration_sec > self.max_static_duration_sec
        ):
            return False
        if self.min_visual_cuts_30s is not None and signals.visual_cuts_30s < self.min_visual_cuts_30s:
            return False
        if self.max_visual_cuts_30s is not None and signals.visual_cuts_30s > self.max_visual_cuts_30s:
            return False
        if self.explicit_scenes and signals.explicit_scene not in self.explicit_scenes:
            return False
        if self.cloud_scenes and signals.cloud_scene not in self.cloud_scenes:
            return False
        if self.moods and signals.mood not in self.moods:
            return False
        return True

    def matches(self, signals: SceneActivitySignals) -> bool:
        """Return True if runtime `signals` satisfy these declarative rules."""
        has_direct = self._has_direct_constraints()
        if has_direct and not self._matches_direct(signals):
            return False
        if self.any_of:
            return any(branch.matches(signals) for branch in self.any_of)
        return has_direct or self.default_fallback


@dataclass(frozen=True, slots=True)
class SceneProfileSpec:
    """Declarative YAML-backed specification of a perception scene and its strategies."""

    scene_id: str
    title_key: str
    description_key: str = ""
    priority: int = 50
    aliases: tuple[str, ...] = ()
    selectable: bool = True
    match_rules: SceneMatchRules = field(default_factory=SceneMatchRules)
    mode_resolution: StrategyBinding = field(
        default_factory=lambda: StrategyBinding("hybrid_cloud_guided")
    )
    ingestion: StrategyBinding = field(
        default_factory=lambda: StrategyBinding("balanced_media")
    )
    vlm_perception: StrategyBinding = field(
        default_factory=lambda: StrategyBinding("slim_2b_gguf")
    )
    memory: StrategyBinding = field(
        default_factory=lambda: StrategyBinding("episodic_story")
    )
    freshness: StrategyBinding = field(
        default_factory=lambda: StrategyBinding("on_demand_sync_capture")
    )
    proactive: tuple[StrategyBinding, ...] = ()
    context_render: StrategyBinding = field(
        default_factory=lambda: StrategyBinding("now_first_inverted_pyramid")
    )
    delivery_hint_key: str = ""
    source_path: Path | None = None


@dataclass(frozen=True, slots=True)
class ModeResolutionContext:
    """Input signals and hysteresis state for S1 ModeResolutionStrategy."""

    signals: SceneActivitySignals
    pinned_scene: str | None = None
    current_scene: str = ""
    current_scene_since: float = 0.0
    now: float = 0.0
    default_scene: str = "casual_media"


@dataclass(frozen=True, slots=True)
class ModeResolutionResult:
    """Resolved scene decision produced by S1 ModeResolutionStrategy."""

    scene_id: str
    source: str
    reason: str
    switched: bool


@dataclass(frozen=True, slots=True)
class IngestionContext:
    """Frame/OCR scheduling context for S2 IngestionStrategy."""

    source: str = "screen_share"
    frame_diff: float = 0.0
    seconds_since_last_vlm: float = 0.0
    seconds_since_last_ocr: float = 0.0
    has_new_subtitle: bool = False
    ocr_enabled: bool = True
    is_user_query: bool = False


@dataclass(frozen=True, slots=True)
class IngestionPlan:
    """Concrete OCR/VLM admission decisions produced by S2 IngestionStrategy."""

    run_ocr: bool
    ocr_scope_mode: Literal["bottom", "full", "region", "cursor"]
    run_vlm: bool
    accept_game_events: bool
    reason: str = ""


@dataclass(frozen=True, slots=True)
class VlmDecisionContext:
    """Runtime conditions for S3 VlmPerceptionStrategy."""

    is_user_query: bool = False
    page_changed: bool = False
    has_frame: bool = True
    frame_source: str = "screen_share"
    is_gguf: bool = True


@dataclass(frozen=True, slots=True)
class VlmRequestPlan:
    """Prompt/schema plan produced by S3 VlmPerceptionStrategy."""

    should_invoke: bool
    response_format: dict[str, Any] | None
    include_sprite_choices: bool
    include_reflex_instructions: bool
    max_tokens: int = 192
    reason: str = ""


@dataclass(frozen=True, slots=True)
class MemoryCompactionInput:
    """Staging buffer metrics for S4 MemoryStrategy."""

    staged_item_count: int
    staged_char_count: int
    seconds_since_last_summary: float
    page_or_topic_changed: bool = False


@dataclass(frozen=True, slots=True)
class MemoryCompactionDecision:
    """Compaction trigger decision produced by S4 MemoryStrategy."""

    should_compact: bool
    reason: str = ""


@dataclass(frozen=True, slots=True)
class MemoryPolicySpec:
    """Bounded window, summarization, and recall parameters from S4 MemoryStrategy."""

    live_window_sec: float
    max_text_items: int
    max_text_chars: int
    max_visual_beats: int
    merge_adjacent_text: bool
    keep_visual_slot_in_summary: bool
    episode_max_chars: int
    overall_max_chars: int
    max_recalled_episodes: int


@dataclass(frozen=True, slots=True)
class FreshnessContext:
    """User/proactive turn timing context for S5 FreshnessStrategy."""

    source: str = "user"
    user_query: str = ""
    seconds_since_last_frame: float | None = None
    seconds_since_last_ocr: float | None = None
    has_dirty_buffer: bool = False
    screen_share_active: bool = True


@dataclass(frozen=True, slots=True)
class FreshnessPlan:
    """On-demand capture & wait directives from S5 FreshnessStrategy."""

    request_fresh_capture: bool
    wait_for_buffer: bool
    max_wait_sec: float
    focus_recent_only: bool
    reason: str = ""


@dataclass(frozen=True, slots=True)
class ProactiveCandidate:
    """One candidate observation competing to trigger a proactive response."""

    event_id: str
    summary: str
    salience: float
    created_at: float
    is_highlight: bool = False
    is_topic_pause: bool = False
    source: str = "vlm"


@dataclass(frozen=True, slots=True)
class ProactiveContext:
    """Runtime gating state for S6 ProactiveStrategy."""

    now: float
    wall_now: float
    candidates: tuple[ProactiveCandidate, ...]
    chat_busy: bool = False
    screen_audio: ScreenPlaybackAudio | None = None
    player_busy: bool = False
    post_combat_breather: bool = False
    seconds_since_last_proactive: float | None = None
    seconds_since_last_turn: float | None = None
    base_salience_threshold: float = 0.85
    base_cooldown_sec: float = 25.0
    unanswered_count: int = 0


@dataclass(frozen=True, slots=True)
class ProactiveDecision:
    """Proactive action verdict produced by S6 ProactiveStrategy."""

    action: Literal["none", "bubble_only", "speak"]
    reason: str
    candidate: ProactiveCandidate | None = None
    effective_threshold: float = 0.0
    ttl_sec: float = 0.0


@dataclass(frozen=True, slots=True)
class ContextRenderInput:
    """Normalized memory snapshot consumed by S7 ContextRenderStrategy."""

    now: float
    current_visual: str = ""
    current_text: str = ""
    current_text_source: str = "subtitle"
    current_age_sec: float | None = None
    recent_visuals: tuple[str, ...] = ()
    recent_texts: tuple[tuple[str, str], ...] = ()
    episodes: tuple[VisionEpisode, ...] = ()
    overall_summary: str = ""
    active_game: str = ""
    player_busy: bool = False
    user_query: str = ""
    focus_recent_only: bool = False


ContextSectionKind = Literal[
    "now",
    "recent",
    "recent_transcript",
    "archive",
    "knowledge_notes",
    "story_archive",
]
ContextEntryKind = Literal[
    "screen",
    "slide",
    "scene",
    "camera",
    "visual",
    "cut",
    "text",
    "overall",
    "episode",
    "player_busy",
]


@dataclass(frozen=True, slots=True)
class RenderedContextItem:
    """One structured observation entry inside a rendered perception section."""

    kind: ContextEntryKind
    text: str = ""
    source: str = ""
    episode_index: int | None = None


@dataclass(frozen=True, slots=True)
class RenderedContextSection:
    """One semantic section with its catalog heading key and structured entries."""

    kind: ContextSectionKind
    heading_key: str
    items: tuple[RenderedContextItem, ...]


@dataclass(frozen=True, slots=True)
class RenderedContext:
    """Pure structured RP perception context plan emitted by S7 ContextRenderStrategy."""

    sections: tuple[RenderedContextSection, ...]
    omitted_visual_noise: bool = False
    video_call_active: bool = False
    active_game: str = ""

    @property
    def has_content(self) -> bool:
        return bool(self.sections)


@dataclass(frozen=True, slots=True)
class ResolvedStrategyBundle:
    """Complete instantiated S1–S7 strategy set assembled for a `SceneProfileSpec`."""

    profile: SceneProfileSpec
    mode_resolution: Any
    ingestion: Any
    vlm_perception: Any
    memory: Any
    freshness: Any
    proactive: Any
    context_render: Any
