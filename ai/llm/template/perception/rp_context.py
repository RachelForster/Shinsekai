"""Pure Composite prompt sections and translators for RP Vision Memory injection."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal

from sdk.lang import LocaleCode, Translator, normalize_lang

from ..core.catalog import PROMPT_CATALOG
from ..core.context import TemplateContext
from ..core.prompt_spec import PromptLanguagePolicy, PromptSpec
from ..core.section import I18nSection, Section, TextSection

PERCEPTION_CONTEXT_SENTINEL = "[Shinsekai realtime game perception cache]"


@dataclass(frozen=True)
class RpPerceptionContext(TemplateContext):
    """Structured projection of Vision Memory rendered for main RP turns."""

    active_game: str = ""
    overall_summary: str = ""
    recent_episodes: tuple[tuple[int, str], ...] = ()
    anchor: tuple[int, bool, str] | None = None
    visual_beats: tuple[tuple[str, int, str], ...] = ()
    subtitles: tuple[tuple[str, str], ...] = ()
    delta_mode: Literal["none", "stale", "fresh"] = "none"
    fresh_preview: str = ""
    player_busy: bool = False
    video_call_active: bool = False

    def has_observations(self) -> bool:
        return bool(
            self.overall_summary
            or self.recent_episodes
            or self.anchor is not None
            or self.visual_beats
            or self.subtitles
        )


class _RpPerceptionBodySection(Section[RpPerceptionContext]):
    def _resolve_children(
        self,
        context: RpPerceptionContext,
    ) -> tuple[Section[RpPerceptionContext], ...]:
        if not context.has_observations():
            return ()
        children: list[Section[RpPerceptionContext]] = []
        game_suffix = (
            context.tr("perception.rp_game_suffix", game=context.active_game)
            if context.active_game
            else ""
        )
        children.append(
            TextSection(
                "header",
                priority=10,
                text=f"{PERCEPTION_CONTEXT_SENTINEL}{game_suffix}",
            )
        )
        intro_key = (
            "perception.rp_intro_video_call"
            if context.video_call_active
            else "perception.rp_intro"
        )
        children.append(
            I18nSection("intro", priority=20, key=intro_key)
        )

        ep_lines: list[str] = []
        if context.overall_summary:
            ep_lines.append(
                context.tr("perception.rp_overall_item", summary=context.overall_summary)
            )
        for mins, summary in context.recent_episodes:
            ep_lines.append(
                context.tr("perception.rp_episode_item", mins=mins, summary=summary)
            )
        if ep_lines:
            children.append(
                Section(
                    "episodes",
                    priority=30,
                    separator="\n",
                    children=(
                        I18nSection(
                            "episodes_header",
                            priority=10,
                            key="perception.rp_episodes_header",
                        ),
                        TextSection(
                            "episodes_items",
                            priority=20,
                            text="\n".join(ep_lines),
                        ),
                    ),
                )
            )

        if context.anchor is not None:
            age, is_fresh, anchor_text = context.anchor
            anchor_key = (
                "perception.rp_anchor_fresh"
                if is_fresh
                else "perception.rp_anchor_carried"
            )
            children.append(
                I18nSection(
                    "anchor",
                    priority=40,
                    key=anchor_key,
                    params={"age": age, "text": anchor_text},
                )
            )

        if context.visual_beats:
            if len(context.visual_beats) == 1 and context.anchor is None:
                _kind, age, summary = context.visual_beats[0]
                children.append(
                    I18nSection(
                        "single_visual",
                        priority=50,
                        key="perception.rp_single_visual",
                        params={"age": age, "summary": summary},
                    )
                )
            else:
                detail_tag = context.tr("perception.rp_visual_detail_tag")
                cut_tag = context.tr("perception.rp_visual_cut_tag")
                beat_lines = "\n".join(
                    f"  * [{detail_tag if kind == 'detail' else cut_tag}] {summary}"
                    for kind, _age, summary in context.visual_beats
                )
                children.append(
                    Section(
                        "visual_list",
                        priority=50,
                        separator="\n",
                        children=(
                            I18nSection(
                                "visual_header",
                                priority=10,
                                key="perception.rp_visual_list_header",
                            ),
                            TextSection("visual_items", priority=20, text=beat_lines),
                        ),
                    )
                )

        if context.subtitles:
            source_map = {
                "highlight": context.tr("perception.source_highlight"),
                "subtitle": context.tr("perception.source_subtitle"),
                "cursor": context.tr("perception.source_cursor"),
                "page": context.tr("perception.source_page"),
            }
            sub_lines = "\n".join(
                f"  * [{source_map.get(src, source_map['subtitle'])}] {text}"
                for src, text in context.subtitles
            )
            children.append(
                Section(
                    "subtitles",
                    priority=60,
                    separator="\n",
                    children=(
                        I18nSection(
                            "subtitles_header",
                            priority=10,
                            key="perception.rp_subtitles_header",
                        ),
                        TextSection("subtitles_items", priority=20, text=sub_lines),
                    ),
                )
            )

        if context.delta_mode == "stale":
            children.append(
                I18nSection(
                    "stale_hint",
                    priority=70,
                    key="perception.rp_no_new_changes_hint",
                )
            )
        elif context.delta_mode == "fresh" and context.fresh_preview:
            children.append(
                I18nSection(
                    "fresh_hint",
                    priority=70,
                    key="perception.rp_fresh_delta_hint",
                    params={"preview": context.fresh_preview},
                )
            )

        if context.player_busy:
            children.append(
                I18nSection(
                    "player_busy",
                    priority=80,
                    key="perception.rp_player_busy",
                )
            )
        return tuple(children)


def build_rp_perception_section() -> Section[RpPerceptionContext]:
    return _RpPerceptionBodySection("perception_rp_context", separator="\n")


RP_PERCEPTION_CONTEXT_SPEC: PromptSpec[RpPerceptionContext, RpPerceptionContext] = (
    PromptSpec(
        id="perception.rp_context",
        language_policy=PromptLanguagePolicy.FOLLOW_UI,
        user_builder=build_rp_perception_section,
    )
)


@dataclass(frozen=True)
class StructuredRpPerceptionContext(TemplateContext):
    """Structured S7 context projection rendered via catalog sections and localized tags."""

    sections: tuple[tuple[str, tuple[tuple[str, str, int | None, str], ...]], ...] = ()
    active_game: str = ""
    video_call_active: bool = False
    delta_mode: Literal["none", "stale", "fresh"] = "none"
    fresh_preview: str = ""

    def has_observations(self) -> bool:
        return any(items for _heading_key, items in self.sections)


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


class _StructuredRpPerceptionBodySection(Section[StructuredRpPerceptionContext]):
    @staticmethod
    def _format_entry(
        context: StructuredRpPerceptionContext,
        kind: str,
        source: str,
        episode_index: int | None,
        text: str,
    ) -> str:
        if kind == "player_busy":
            return context.tr("perception.rp_player_busy")
        if kind == "episode":
            tag = context.tr("perception.ctx_tag_episode", index=episode_index or 1)
            return f"  * [{tag}] {text}"
        if kind == "text":
            src = str(source or "subtitle").strip() or "subtitle"
            src_key = _SOURCE_TAG_KEY_MAP.get(src)
            tag = context.tr(src_key) if src_key is not None else src
            return f"  * [{tag}] {text}"
        tag_key = _ENTRY_TAG_KEY_MAP.get(kind, "perception.ctx_tag_visual")
        tag = context.tr(tag_key)
        return f"  * [{tag}] {text}"

    def _resolve_children(
        self,
        context: StructuredRpPerceptionContext,
    ) -> tuple[Section[StructuredRpPerceptionContext], ...]:
        if not context.has_observations():
            return ()
        children: list[Section[StructuredRpPerceptionContext]] = []
        game_suffix = (
            context.tr("perception.rp_game_suffix", game=context.active_game)
            if context.active_game
            else ""
        )
        children.append(
            TextSection(
                "header",
                priority=10,
                text=f"{PERCEPTION_CONTEXT_SENTINEL}{game_suffix}",
            )
        )
        intro_key = (
            "perception.rp_intro_video_call"
            if context.video_call_active
            else "perception.rp_intro"
        )
        children.append(I18nSection("intro", priority=20, key=intro_key))

        for idx, (heading_key, items) in enumerate(context.sections):
            formatted_lines = [
                self._format_entry(context, kind, source, ep_idx, text)
                for kind, source, ep_idx, text in items
                if kind == "player_busy" or text
            ]
            if not formatted_lines:
                continue
            children.append(
                Section(
                    f"section_{idx}",
                    priority=30 + idx,
                    separator="\n",
                    children=(
                        I18nSection(f"heading_{idx}", priority=10, key=heading_key),
                        TextSection(f"items_{idx}", priority=20, text="\n".join(formatted_lines)),
                    ),
                )
            )

        if context.delta_mode == "stale":
            children.append(
                I18nSection("stale_hint", priority=80, key="perception.rp_no_new_changes_hint")
            )
        elif context.delta_mode == "fresh" and context.fresh_preview:
            children.append(
                I18nSection(
                    "fresh_hint",
                    priority=80,
                    key="perception.rp_fresh_delta_hint",
                    params={"preview": context.fresh_preview},
                )
            )
        return tuple(children)


def build_structured_rp_perception_section() -> Section[StructuredRpPerceptionContext]:
    return _StructuredRpPerceptionBodySection("perception_structured_rp_context", separator="\n")


STRUCTURED_RP_PERCEPTION_CONTEXT_SPEC: PromptSpec[
    StructuredRpPerceptionContext, StructuredRpPerceptionContext
] = PromptSpec(
    id="perception.structured_rp_context",
    language_policy=PromptLanguagePolicy.FOLLOW_UI,
    user_builder=build_structured_rp_perception_section,
)


def _coerce_structured_sections(
    sections_or_rendered: Any,
) -> tuple[
    tuple[tuple[str, tuple[tuple[str, str, int | None, str], ...]], ...],
    str,
    bool,
]:
    if hasattr(sections_or_rendered, "sections"):
        raw_sections = getattr(sections_or_rendered, "sections") or ()
        inferred_game = str(getattr(sections_or_rendered, "active_game", "") or "")
        inferred_vc = bool(getattr(sections_or_rendered, "video_call_active", False))
        normalized = tuple(
            (
                str(sec.heading_key),
                tuple(
                    (
                        str(item.kind),
                        str(item.source or ""),
                        item.episode_index,
                        str(item.text or ""),
                    )
                    for item in sec.items
                ),
            )
            for sec in raw_sections
            if getattr(sec, "items", ())
        )
        return normalized, inferred_game, inferred_vc
    return tuple(sections_or_rendered or ()), "", False


def render_structured_rp_perception_context(
    sections_or_rendered: Any,
    *,
    locale: str | None = None,
    active_game: str | None = None,
    video_call_active: bool | None = None,
    delta_mode: Literal["none", "stale", "fresh"] = "none",
    fresh_preview: str = "",
    translate: Translator | None = None,
) -> str:
    """Render structured S7 sections through `STRUCTURED_RP_PERCEPTION_CONTEXT_SPEC`."""
    sections, inferred_game, inferred_vc = _coerce_structured_sections(sections_or_rendered)
    resolved: LocaleCode = normalize_lang(locale) if locale else "zh_CN"
    ctx = StructuredRpPerceptionContext(
        locale=resolved,
        translator=translate if translate is not None else PROMPT_CATALOG.translator(resolved),
        sections=sections,
        active_game=inferred_game if active_game is None else active_game,
        video_call_active=inferred_vc if video_call_active is None else video_call_active,
        delta_mode=delta_mode,
        fresh_preview=fresh_preview,
    )
    return STRUCTURED_RP_PERCEPTION_CONTEXT_SPEC.render_user(ctx)


def build_perception_translator(locale: str | None = None) -> Translator:
    """Return a stateless `Translator` bound to `locale` for `core.perception` injection."""
    resolved: LocaleCode = normalize_lang(locale) if locale else "zh_CN"
    return PROMPT_CATALOG.translator(resolved)


def render_proactive_turn_instruction(*, locale: str | None = None) -> str:
    resolved = normalize_lang(locale) if locale else "zh_CN"
    return PROMPT_CATALOG.translate(
        "perception.proactive_turn_instruction",
        locale=resolved,
    )


def render_video_call_proactive_turn_instruction(*, locale: str | None = None) -> str:
    resolved = normalize_lang(locale) if locale else "zh_CN"
    return PROMPT_CATALOG.translate(
        "perception.proactive_trigger_prompt_video_call_suffix",
        locale=resolved,
    )


def render_proactive_collapsed_history(*, locale: str | None = None) -> str:
    resolved = normalize_lang(locale) if locale else "zh_CN"
    return PROMPT_CATALOG.translate(
        "perception.proactive_collapsed_history",
        locale=resolved,
    )


def render_perception_turn_reply_suffix(*, locale: str | None = None) -> str:
    resolved = normalize_lang(locale) if locale else "zh_CN"
    return PROMPT_CATALOG.translate(
        "perception.rp_turn_reply_suffix",
        locale=resolved,
    )


__all__ = [
    "PERCEPTION_CONTEXT_SENTINEL",
    "RP_PERCEPTION_CONTEXT_SPEC",
    "RpPerceptionContext",
    "STRUCTURED_RP_PERCEPTION_CONTEXT_SPEC",
    "StructuredRpPerceptionContext",
    "build_perception_translator",
    "build_rp_perception_section",
    "build_structured_rp_perception_section",
    "render_perception_turn_reply_suffix",
    "render_proactive_collapsed_history",
    "render_proactive_turn_instruction",
    "render_structured_rp_perception_context",
    "render_video_call_proactive_turn_instruction",
]
