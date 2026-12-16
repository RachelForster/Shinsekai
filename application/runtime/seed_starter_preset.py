"""One-time seeding of built-in starter character and background packages."""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
import logging
import os
from pathlib import Path
from typing import TYPE_CHECKING, Any

from ai.llm.template.core import PROMPT_CATALOG
from ai.llm.template.integrations.localization import resolve_template_locale
from config.models import Background, Character
from core.packaging import (
    resolve_name_conflict,
    rollback_staged_assets,
    stage_background_package_import,
    stage_character_package_import,
)
from core.paths import app_root, source_root
from sdk.lang import normalize_lang

if TYPE_CHECKING:
    from application.runtime.stores import AppStores

logger = logging.getLogger(__name__)

STARTER_CHARACTER_ID = "starter_hoshina"
STARTER_CHARACTER_PREFIX = "starter_hoshina"
STARTER_CHARACTER_NAME = "Hoshina"
STARTER_BACKGROUND_ID = "starter_scenes"
STARTER_BACKGROUND_PREFIX = "starter_scenes"
STARTER_BACKGROUND_NAME = "Default Scenes"

# The single-picture starter background shipped before the scene group replaced it.
LEGACY_BACKGROUND_ID = "starter_observatory"
LEGACY_BACKGROUND_NAME = "Starlight Observatory"
LEGACY_BACKGROUND_FILENAME = "observatory_bg.webp"

STARTER_CHAR_PACKAGE_FILENAME = "hoshina.char"
STARTER_BG_PACKAGE_FILENAME = "scenes.bg"
STARTER_REF_AUDIO_PROMPT_TEXT = "大家好，欢迎来到新世界程序。希望大家在这里玩得开心哦。"
STARTER_REF_AUDIO_PROMPT_LANG = "zh"


@dataclass(frozen=True, slots=True)
class StarterSeedResult:
    """Outcome summary returned by ``seed_starter_presets_once``."""

    seeded: bool
    reason: str
    character_id: str = ""
    background_id: str = ""


def _dedupe_roots(roots: Sequence[Path]) -> tuple[Path, ...]:
    out: list[Path] = []
    seen: set[str] = set()
    for root in roots:
        try:
            resolved = root.expanduser().resolve(strict=False)
        except (OSError, RuntimeError, ValueError):
            resolved = root
        key = os.path.normcase(str(resolved))
        if key in seen:
            continue
        seen.add(key)
        out.append(resolved)
    return tuple(out)


def _find_starter_package_dir(
    project_root: Path,
    source_roots: Sequence[Path] | None = None,
) -> Path | None:
    candidates = (
        _dedupe_roots(source_roots)
        if source_roots is not None
        else _dedupe_roots((source_root(), app_root(), project_root))
    )
    required = (STARTER_CHAR_PACKAGE_FILENAME, STARTER_BG_PACKAGE_FILENAME)
    for root in candidates:
        starter_dir = root / "assets" / "starter" / "hoshina"
        if starter_dir.is_dir() and all((starter_dir / name).is_file() for name in required):
            return starter_dir
    return None


def _find_untouched_legacy_background(backgrounds: Iterable[Background]) -> Background | None:
    """Return the old starter background unless the user renamed it or added media to it."""
    for bg in backgrounds:
        if bg.id != LEGACY_BACKGROUND_ID or bg.name != LEGACY_BACKGROUND_NAME or bg.bgm_list:
            continue
        names = [Path(sprite.path.replace("\\", "/")).name for sprite in bg.sprites]
        if names in ([], [LEGACY_BACKGROUND_FILENAME]):
            return bg
    return None


def _remove_legacy_background_files(backgrounds_dir: Path) -> None:
    legacy_dir = backgrounds_dir / LEGACY_BACKGROUND_ID
    try:
        (legacy_dir / LEGACY_BACKGROUND_FILENAME).unlink(missing_ok=True)
        if legacy_dir.is_dir() and not any(legacy_dir.iterdir()):
            legacy_dir.rmdir()
    except OSError as exc:
        logger.warning("Could not remove the old starter background files: %s", exc)


def _mark_seeded(stores: AppStores, *, replaced_background: str = "", background: str = "") -> None:
    """Record both seeds, and move the last launch off a background that no longer exists."""

    def _update(state: Any) -> Any:
        changes: dict[str, Any] = {"starter_preset_seeded": True, "starter_scenes_seeded": True}
        launch = state.template_last_launch
        if replaced_background and launch and launch.get("background") == replaced_background:
            changes["template_last_launch"] = {**launch, "background": background}
        return state.model_copy(update=changes)

    stores.ui_state.update(_update)


def seed_starter_presets_once(
    stores: AppStores,
    *,
    source_roots: Sequence[Path] | None = None,
    ui_language: str | None = None,
) -> StarterSeedResult:
    """Import starter .char/.bg packages once without overwriting or reviving deleted items.

    The background group has its own flag, so installs that were seeded with the old
    single-picture background get the new group once, and the untouched old one goes away.
    """
    ui_state = stores.ui_state.get()
    if ui_state.starter_preset_seeded and ui_state.starter_scenes_seeded:
        return StarterSeedResult(seeded=False, reason="already_seeded")

    existing_chars = list(stores.characters.list_all())
    existing_bgs = list(stores.backgrounds.list_all())

    has_starter_char = ui_state.starter_preset_seeded or any(
        char.id == STARTER_CHARACTER_ID
        or char.sprite_prefix.casefold() == STARTER_CHARACTER_PREFIX.casefold()
        or char.name.casefold() == STARTER_CHARACTER_NAME.casefold()
        for char in existing_chars
    )
    has_starter_bg = ui_state.starter_scenes_seeded or any(
        bg.id == STARTER_BACKGROUND_ID
        or bg.sprite_prefix.casefold() == STARTER_BACKGROUND_PREFIX.casefold()
        or bg.name.casefold() == STARTER_BACKGROUND_NAME.casefold()
        for bg in existing_bgs
    )
    if has_starter_char and has_starter_bg:
        _mark_seeded(stores)
        return StarterSeedResult(seeded=False, reason="already_present")

    package_dir = _find_starter_package_dir(stores.layout.project_root, source_roots)
    if package_dir is None:
        logger.warning(
            "Starter asset directory assets/starter/hoshina not found; skipping starter preset seed."
        )
        return StarterSeedResult(seeded=False, reason="assets_missing")

    created_dirs: list[Path] = []
    starter_char: Character | None = None
    starter_bg: Background | None = None
    legacy_bg = None if has_starter_bg else _find_untouched_legacy_background(existing_bgs)
    try:
        if not has_starter_char:
            staged_char = stage_character_package_import(
                package_dir / STARTER_CHAR_PACKAGE_FILENAME,
                existing_names=[char.name for char in existing_chars],
                existing_prefixes=[char.sprite_prefix for char in existing_chars],
                sprite_dir=stores.layout.media_dir("sprite"),
                speech_dir=stores.layout.media_dir("speech"),
                model_dir=stores.layout.models_dir,
                cwd_base=stores.layout.project_root,
            )
            created_dirs.extend(staged_char.created_dirs)
            starter_char = staged_char.characters[0].model_copy(
                update={"id": STARTER_CHARACTER_ID}
            )

        if not has_starter_bg:
            staged_bg = stage_background_package_import(
                package_dir / STARTER_BG_PACKAGE_FILENAME,
                existing_configs=existing_bgs,
                background_upload_dir=stores.layout.media_dir("backgrounds"),
                bgm_upload_dir=stores.layout.media_dir("bgm"),
            )
            created_dirs.extend(staged_bg.created_dirs)
            locale = (
                normalize_lang(ui_language)
                if ui_language
                else resolve_template_locale(stores)
            )
            localized_name = PROMPT_CATALOG.translate(
                "session.starter_background_name", locale=locale
            )
            localized_tags = PROMPT_CATALOG.translate(
                "session.starter_background_tags", locale=locale
            )
            starter_bg = staged_bg.backgrounds[0].model_copy(
                update={
                    "id": STARTER_BACKGROUND_ID,
                    "name": resolve_name_conflict(
                        localized_name, {bg.name for bg in existing_bgs}
                    ),
                    "bg_tags": localized_tags,
                }
            )

        with stores.main_db.atomic():
            stores.characters.ensure_self_persona()
            if starter_char is not None:
                stores.characters.put(starter_char.id, starter_char)
            if starter_bg is not None:
                stores.backgrounds.put(starter_bg.id, starter_bg)
            if legacy_bg is not None:
                stores.backgrounds.delete(legacy_bg.id)
    except BaseException:
        rollback_staged_assets(created_dirs)
        raise

    _mark_seeded(
        stores,
        replaced_background=legacy_bg.name if legacy_bg is not None else "",
        background=starter_bg.name if starter_bg is not None else "",
    )
    if legacy_bg is not None:
        _remove_legacy_background_files(stores.layout.media_dir("backgrounds"))
    return StarterSeedResult(
        seeded=True,
        reason="seeded",
        character_id=starter_char.id if starter_char is not None else "",
        background_id=starter_bg.id if starter_bg is not None else "",
    )


def seed_bridge_starter_presets(
    state: Any,
    *,
    project_root: str | Path,
    app_dir: str = "",
) -> StarterSeedResult | None:
    """Seed starter presets for a newly prepared BridgeState and reload config on change."""
    try:
        candidate_roots = [
            source_root(),
            *(
                Path(candidate)
                for candidate in (app_dir, str(project_root))
                if str(candidate or "").strip()
            ),
            app_root(),
        ]
        sys_cfg = getattr(
            getattr(getattr(state, "config_manager", None), "config", None),
            "system_config",
            None,
        )
        ui_language = getattr(sys_cfg, "ui_language", None)
        seed_result = seed_starter_presets_once(
            state.stores,
            source_roots=candidate_roots,
            ui_language=ui_language,
        )
        if seed_result.seeded:
            state.config_manager.reload()
        return seed_result
    except Exception as exc:
        logger.warning("Failed to seed starter presets: %s", exc)
        return None


__all__ = [
    "LEGACY_BACKGROUND_FILENAME",
    "LEGACY_BACKGROUND_ID",
    "LEGACY_BACKGROUND_NAME",
    "STARTER_BACKGROUND_ID",
    "STARTER_BACKGROUND_NAME",
    "STARTER_BACKGROUND_PREFIX",
    "STARTER_BG_PACKAGE_FILENAME",
    "STARTER_CHARACTER_ID",
    "STARTER_CHARACTER_NAME",
    "STARTER_CHARACTER_PREFIX",
    "STARTER_CHAR_PACKAGE_FILENAME",
    "STARTER_REF_AUDIO_PROMPT_LANG",
    "STARTER_REF_AUDIO_PROMPT_TEXT",
    "StarterSeedResult",
    "seed_bridge_starter_presets",
    "seed_starter_presets_once",
]
