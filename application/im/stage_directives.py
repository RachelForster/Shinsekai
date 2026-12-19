"""Stage catalog assembly and directive resolution for IM live video calls."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field
import re
from typing import Any

from ai.llm.template.integrations.localization import translate_template
from application.chat.build_effect_context import SelectedEffectContext, build_effect_context
from application.chat.presentation.effect_resolution import (
    IMAGE_EFFECT_DURATION_MS,
    EffectCatalog,
    parse_effect_directive,
    resolve_effect_assets,
)
from config.sprites.assets import get_character_assets
from config.sprites.groups import (
    filter_sprite_indices_for_group,
    has_multiple_sprite_groups,
    resolve_default_sprite_group,
)
from core.media.asset_tags import tag_contents
from core.messaging.stage_effects import (
    character_motion_duration_ms,
    normalize_character_motion,
    normalize_scene_transition,
)
from core.storage.stores.im_models import ImThread
from core.storage.stores.im_stage_segments import make_stage_action_segment

_TRANSPARENT_BG_NAMES: frozenset[str] = frozenset({"透明场景", "transparent", "transparent scene"})
_INT_RE = re.compile(r"^-?\d+$")


@dataclass(frozen=True, slots=True)
class ImVideoStageCatalog:
    """Resolved sprite, background, and effect catalogs for one video-call turn."""

    catalog_text: str = ""
    default_background_path: str = ""
    background_sprites: tuple[tuple[int, str, str], ...] = ()
    effect_context: SelectedEffectContext = field(default_factory=lambda: SelectedEffectContext((), (), {}))
    character_sprite_counts: dict[str, int] = field(default_factory=dict)


def _list_backgrounds(state: Any) -> list[Any]:
    cfg_mgr = getattr(state, "config_manager", None)
    cfg = getattr(cfg_mgr, "config", None)
    bg_list = getattr(cfg, "background_list", None)
    if isinstance(bg_list, Sequence) and not isinstance(bg_list, (str, bytes)):
        return list(bg_list)
    lister = getattr(cfg_mgr, "list_backgrounds", None)
    if callable(lister):
        return list(lister() or [])
    stores = getattr(state, "stores", None)
    bg_store = getattr(stores, "backgrounds", None)
    store_list = getattr(bg_store, "list_all", None)
    if callable(store_list):
        return list(store_list() or [])
    return []


def _select_default_background(state: Any) -> Any | None:
    backgrounds = _list_backgrounds(state)
    for bg in backgrounds:
        name = str(getattr(bg, "name", "") or "").strip()
        sprites = getattr(bg, "sprites", None) or []
        if sprites and name.casefold() not in _TRANSPARENT_BG_NAMES:
            return bg
    return None


def _sprite_path(entry: Any) -> str:
    if isinstance(entry, dict):
        return str(entry.get("path") or "").strip()
    return str(getattr(entry, "path", "") or "").strip()


def resolve_default_thread_background_path(state: Any, thread: ImThread | None = None) -> str:
    """Return the first sprite path of the default non-transparent scene background, if any."""
    _ = thread
    bg = _select_default_background(state)
    if bg is None:
        return ""
    sprites = getattr(bg, "sprites", None) or []
    return _sprite_path(sprites[0]) if sprites else ""


def _list_all_effects(state: Any) -> list[Any]:
    cfg_mgr = getattr(state, "config_manager", None)
    lister = getattr(cfg_mgr, "list_effects", None)
    if callable(lister):
        try:
            return list(lister() or [])
        except Exception:
            return []
    cfg = getattr(cfg_mgr, "config", None)
    effect_list = getattr(cfg, "effect_list", None)
    if isinstance(effect_list, Sequence) and not isinstance(effect_list, (str, bytes)):
        return list(effect_list)
    return []


class _EffectListReader:
    def __init__(self, effects: Sequence[Any]) -> None:
        self._effects = list(effects)

    def list_effects(self) -> Sequence[Any]:
        return self._effects


def build_im_video_stage_catalog(
    state: Any,
    thread: ImThread,
    *,
    locale: str,
) -> ImVideoStageCatalog:
    """Build prompt catalog text and lookup maps for an active IM video call."""
    cfg_mgr = getattr(state, "config_manager", None)
    getter = getattr(cfg_mgr, "get_character_by_name", None)
    sprite_lines: list[str] = []
    sprite_counts: dict[str, int] = {}

    if callable(getter):
        for name in thread.characters:
            char = getter(name)
            if char is None:
                continue
            try:
                assets = get_character_assets(char, getattr(char, "avatar_type", "static"))
            except Exception:
                continue
            sprites = list(assets.sprites or ())
            if not sprites:
                continue
            sprite_counts[name] = len(sprites)
            tags = tag_contents(assets.emotion_tags or "", len(sprites))
            if has_multiple_sprite_groups(char):
                default_group = resolve_default_sprite_group(char)
                indices = [i for i in filter_sprite_indices_for_group(char, default_group) if 0 <= i < len(sprites)]
            else:
                indices = list(range(len(sprites)))
            formatted = ", ".join(
                f"{idx + 1}:{tags[idx]}" if idx < len(tags) and tags[idx] else f"{idx + 1}:"
                for idx in indices
            )
            if formatted:
                sprite_lines.append(f"- {name}: {formatted}")

    bg = _select_default_background(state)
    bg_entries: list[tuple[int, str, str]] = []
    default_bg_path = ""
    if bg is not None:
        raw_sprites = list(getattr(bg, "sprites", None) or ())
        bg_tags = tag_contents(str(getattr(bg, "bg_tags", "") or ""), len(raw_sprites))
        for idx, sp in enumerate(raw_sprites):
            path = _sprite_path(sp)
            if not path:
                continue
            label = bg_tags[idx] if idx < len(bg_tags) else ""
            bg_entries.append((idx + 1, path, label))
        if bg_entries:
            default_bg_path = bg_entries[0][1]

    all_effects = _list_all_effects(state)
    effect_names = [str(getattr(ef, "name", "") or "").strip() for ef in all_effects if getattr(ef, "name", None)]
    effect_ctx = (
        build_effect_context(_EffectListReader(all_effects), effect_names)
        if effect_names
        else SelectedEffectContext((), (), {})
    )

    blocks: list[str] = []
    if sprite_lines:
        header = translate_template("session.im_video_stage_sprites_header", locale=locale)
        blocks.append(f"{header}\n" + "\n".join(sprite_lines))
    if bg_entries:
        header = translate_template("session.im_video_stage_scenes_header", locale=locale)
        scene_desc = ", ".join(f"{num}:{label}" if label else f"{num}:" for num, _path, label in bg_entries)
        blocks.append(f"{header}\n{scene_desc}")
    if effect_ctx.catalog:
        header = translate_template("session.im_video_stage_effects_header", locale=locale)
        eff_lines = [f"- {entry.label} [{entry.kind}; {', '.join(entry.modes)}]" for entry in effect_ctx.catalog]
        blocks.append(f"{header}\n" + "\n".join(eff_lines))

    return ImVideoStageCatalog(
        catalog_text="\n\n".join(blocks),
        default_background_path=default_bg_path,
        background_sprites=tuple(bg_entries),
        effect_context=effect_ctx,
        character_sprite_counts=sprite_counts,
    )


def _resolve_sprite_index(raw_sprite: str, max_count: int) -> int | None:
    clean = str(raw_sprite or "").strip()
    if not clean or clean == "-1" or max_count <= 0:
        return None
    if not _INT_RE.match(clean):
        return None
    one_based = int(clean)
    if 1 <= one_based <= max_count:
        return one_based - 1
    return None


def _resolve_background_path(raw_scene: str, catalog: ImVideoStageCatalog) -> str:
    clean = str(raw_scene or "").strip()
    if not clean or not catalog.background_sprites:
        return ""
    if _INT_RE.match(clean):
        target = int(clean)
        for num, path, _label in catalog.background_sprites:
            if num == target:
                return path
        return ""
    low = clean.casefold()
    for _num, path, label in catalog.background_sprites:
        if label and label.strip().casefold() == low:
            return path
    for _num, path, label in catalog.background_sprites:
        if label and low in label.casefold():
            return path
    return ""


def _resolve_effect_payload(raw_effect: str, catalog: ImVideoStageCatalog) -> tuple[dict[str, Any] | None, bool]:
    directive = parse_effect_directive(raw_effect)
    if directive is None:
        return None, False
    if directive.mode == "leave":
        return {"mode": "leave"}, True
    if directive.mode == "ambient_stop_all":
        return {"mode": "ambient_stop_all"}, False
    if directive.mode == "ambient_stop":
        return {"mode": "ambient_stop", "ambient_key": directive.keyword, "keyword": directive.keyword}, False

    effect_catalog = EffectCatalog(
        audio_map=catalog.effect_context.keyword_map,
        image_map=catalog.effect_context.image_keyword_map,
        ambient_map=catalog.effect_context.ambient_keyword_map,
    )
    assets = resolve_effect_assets(directive.keyword, effect_catalog)

    if directive.mode == "stop":
        return {"mode": "stop", "keyword": assets.audio_key or directive.keyword}, False
    if directive.mode == "loop":
        if not assets.audio_path:
            return None, False
        return {"mode": "loop", "keyword": assets.audio_key or directive.keyword, "audio_url": assets.audio_path}, False
    if directive.mode in {"ambient", "expose", "shelter"}:
        if assets.ambient_asset is None:
            return None, False
        return {
            "mode": directive.mode,
            "keyword": directive.keyword,
            "ambient_key": assets.ambient_key or directive.keyword,
            "ambient_url": assets.ambient_asset.path,
            "ambient_layer": assets.ambient_asset.layer if assets.ambient_asset.layer in {"back", "front"} else "back",
            "ambient_audio_url": assets.ambient_asset.audio_path,
        }, False

    if not assets.audio_path and not assets.image_path:
        return None, False
    payload: dict[str, Any] = {"mode": "once", "keyword": directive.keyword}
    if assets.audio_path:
        payload["audio_url"] = assets.audio_path
    if assets.image_path:
        payload["image_url"] = assets.image_path
        payload["image_duration_ms"] = IMAGE_EFFECT_DURATION_MS
    return payload, False


def resolve_im_stage_action_segment(
    item: Any,
    *,
    catalog: ImVideoStageCatalog,
) -> dict[str, Any] | None:
    """Resolve raw XML stage attributes on ``item`` into a ``shinsekai.stage_action`` segment."""
    speaker = str(getattr(item, "speaker", "") or "").strip()
    data: dict[str, Any] = {}
    if speaker:
        data["speaker"] = speaker

    sprite_idx = _resolve_sprite_index(
        str(getattr(item, "sprite", "") or ""),
        catalog.character_sprite_counts.get(speaker, 0),
    )
    if sprite_idx is not None:
        data["sprite_index"] = sprite_idx

    motion = normalize_character_motion(getattr(item, "motion", ""))
    if motion:
        data["motion"] = motion
        data["motion_duration_ms"] = character_motion_duration_ms(motion)

    bg_path = _resolve_background_path(str(getattr(item, "scene_sprite", "") or ""), catalog)
    if bg_path:
        data["background_path"] = bg_path
        transition = normalize_scene_transition(getattr(item, "scene_transition", ""))
        if transition:
            data["background_transition"] = transition

    leaves = list(getattr(item, "leave_speakers", ()) or ())
    effect_payload, effect_is_leave = _resolve_effect_payload(str(getattr(item, "effect", "") or ""), catalog)
    if effect_payload is not None:
        data["effect"] = effect_payload
    if effect_is_leave and speaker and speaker not in leaves:
        leaves.append(speaker)
    if leaves:
        data["leave_speakers"] = leaves

    return make_stage_action_segment(data)


__all__ = [
    "ImVideoStageCatalog",
    "build_im_video_stage_catalog",
    "resolve_default_thread_background_path",
    "resolve_im_stage_action_segment",
]
