"""Read-only presentation contracts exposed by the host to SessionBehavior plugins."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class BackgroundMediaView:
    """Read-only view of a configured background group without host filesystem paths."""

    name: str
    is_transparent: bool = False
    scene_tags: tuple[str, ...] = ()
    scene_count: int = 0
    bgm_tags: tuple[str, ...] = ()
    bgm_count: int = 0


@dataclass(frozen=True)
class EffectItemView:
    """Read-only descriptor of one bound effect keyword inside an effect group."""

    label: str
    kind: str = "audio"
    modes: tuple[str, ...] = ()


@dataclass(frozen=True)
class EffectGroupView:
    """Read-only summary of one configured effect group."""

    name: str
    prompt_text: str = ""
    selected: bool = False
    items: tuple[EffectItemView, ...] = ()


@dataclass(frozen=True)
class SessionPresentationProfile:
    """Host session dialog format, media mode, voice rules, and active requirements."""

    output_format: str = "json_v1"
    media_selection_mode: str = "indexed"
    locale: str = "zh_CN"
    voice_language: str = "ja"
    use_llm_translation: bool = False
    target_voice_name: str = ""
    schema_hint: str = ""
    format_reminder: str = ""
    response_format_type: str = "text"
    requirements: tuple[str, ...] = ()
    enabled_features: tuple[str, ...] = ()


__all__ = [
    "BackgroundMediaView",
    "EffectGroupView",
    "EffectItemView",
    "SessionPresentationProfile",
]
