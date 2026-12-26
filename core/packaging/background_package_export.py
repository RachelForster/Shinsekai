"""Export builder for background packages (``.bg``)."""

from __future__ import annotations

from collections.abc import Sequence
import os
from pathlib import Path
import tempfile
from typing import Any

import yaml

from config.models import Background
from core.packaging.background_package_assets import (
    _bundle_background_entries,
    _dedupe_paths,
    _derive_fallback_prefix,
)
from core.packaging.zip_io import safe_package_name, write_directory_zip
from sdk.exception import AppError

RESERVED_BACKGROUND_PACKAGE_FIELDS = frozenset({"id"})


def export_background_package(
    backgrounds: Sequence[Background],
    output_path: str | os.PathLike[str],
    *,
    background_upload_dir: Path,
    bgm_upload_dir: Path,
    project_root: Path | None = None,
    allowed_roots: Sequence[Path] = (),
) -> Path:
    """Export backgrounds and bundled media into a ``.bg`` archive."""
    resolved_bg_dir = background_upload_dir.resolve(strict=False)
    resolved_bgm_dir = bgm_upload_dir.resolve(strict=False)
    inferred_bg_root = (
        resolved_bg_dir.parent.parent
        if resolved_bg_dir.parent.name == "data"
        else resolved_bg_dir.parent
    )
    inferred_bgm_root = (
        resolved_bgm_dir.parent.parent
        if resolved_bgm_dir.parent.name == "data"
        else resolved_bgm_dir.parent
    )
    effective_project_root = (
        project_root.resolve(strict=False) if project_root is not None else inferred_bg_root
    )
    extra_roots = [Path(root) for root in allowed_roots]
    trusted_bg_roots = _dedupe_paths(
        (
            effective_project_root,
            inferred_bg_root,
            resolved_bg_dir,
            resolved_bg_dir.parent,
            *extra_roots,
        )
    )
    trusted_bgm_roots = _dedupe_paths(
        (
            effective_project_root,
            inferred_bgm_root,
            resolved_bgm_dir,
            resolved_bgm_dir.parent,
            *extra_roots,
        )
    )

    with tempfile.TemporaryDirectory(prefix="shinsekai-bg-export-") as raw_temp:
        temp_dir = Path(raw_temp)
        background_data_list: list[dict[str, Any]] = []

        for config in backgrounds:
            bg_data = config.model_dump(
                exclude_none=True,
                mode="json",
                exclude=set(RESERVED_BACKGROUND_PACKAGE_FIELDS),
            )
            bg_name = str(bg_data.get("name") or "")
            raw_prefix = str(bg_data.get("sprite_prefix") or "").strip()
            try:
                prefix = safe_package_name(raw_prefix, "background sprite_prefix")
            except ValueError as exc:
                raise AppError(
                    "bg_export_invalid_prefix",
                    {"name": bg_name, "prefix": raw_prefix},
                    f"Invalid background sprite_prefix: {raw_prefix!r}",
                    http_status=400,
                ) from exc

            raw_sprites = bg_data.get("sprites")
            sprites_list = list(raw_sprites) if isinstance(raw_sprites, list) else []
            raw_bgms = bg_data.get("bgm_list")
            bgm_list = list(raw_bgms) if isinstance(raw_bgms, list) else []

            if not prefix and (sprites_list or bgm_list):
                prefix = _derive_fallback_prefix(bg_name)
                bg_data["sprite_prefix"] = prefix

            if sprites_list:
                sprite_entries: list[tuple[int, Any]] = []
                normalized_sprites: list[dict[str, Any]] = []
                for idx, item in enumerate(sprites_list):
                    sprite_obj = (
                        dict(item)
                        if isinstance(item, dict)
                        else {"path": getattr(item, "path", "")}
                    )
                    normalized_sprites.append(sprite_obj)
                    sprite_entries.append((idx, sprite_obj.get("path")))
                exported_sprites = _bundle_background_entries(
                    sprite_entries,
                    asset_kind="image",
                    bg_name=bg_name,
                    category_dir=resolved_bg_dir,
                    category_name="backgrounds",
                    source_prefix_dir=resolved_bg_dir / prefix if prefix else None,
                    dest_root=temp_dir / "sprites" / prefix,
                    trusted_roots=trusted_bg_roots,
                )
                for sprite_obj, pkg_rel in zip(normalized_sprites, exported_sprites):
                    sprite_obj["path"] = pkg_rel
                bg_data["sprites"] = normalized_sprites

            if bgm_list:
                exported_bgms = _bundle_background_entries(
                    list(enumerate(bgm_list)),
                    asset_kind="bgm",
                    bg_name=bg_name,
                    category_dir=resolved_bgm_dir,
                    category_name="bgm",
                    source_prefix_dir=resolved_bgm_dir / prefix if prefix else None,
                    dest_root=temp_dir / "bgm" / prefix,
                    trusted_roots=trusted_bgm_roots,
                )
                bg_data["bgm_list"] = exported_bgms

            background_data_list.append(bg_data)

        (temp_dir / "background.yaml").write_text(
            yaml.safe_dump(background_data_list, allow_unicode=True, sort_keys=False),
            encoding="utf-8",
        )
        return write_directory_zip(temp_dir, output_path)
