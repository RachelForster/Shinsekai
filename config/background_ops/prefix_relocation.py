"""Directory relocation and path-rewriting primitives when background ``sprite_prefix`` changes."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any
from uuid import uuid4

from config.background_ops.target import BackgroundProfileError
from config.character_ops.prefix_path_rewrite import (
    _rewrite_entry_fields,
    _rewrite_path,
    resolve_prefix_dir,
)
from config.character_ops.prefix_relocation import (
    PlannedDirRename,
    PrefixRelocationPlan,
    _is_same_entry,
)
from i18n import tr


def plan_background_prefix_relocation(
    old_prefix: str,
    new_prefix: str,
    *,
    background_id: str = "",
    upload_dir: str | Path | None = None,
    bgm_dir: str | Path | None = None,
) -> PrefixRelocationPlan:
    """Pre-flight validate roots and build a deterministic background relocation plan."""
    tx_id = uuid4().hex
    planned: list[PlannedDirRename] = []
    roots = (("backgrounds", upload_dir), ("bgm", bgm_dir))

    for category, base_dir in roots:
        if base_dir is None:
            continue
        base_resolved = Path(base_dir).resolve(strict=False)
        try:
            old_dir = resolve_prefix_dir(base_resolved, old_prefix)
        except (ValueError, PermissionError):
            continue
        try:
            new_dir = resolve_prefix_dir(base_resolved, new_prefix)
        except (ValueError, PermissionError) as exc:
            raise BackgroundProfileError(
                tr(
                    "crud.bg.prefix_dir_rename_failed",
                    old_path=old_dir.as_posix(),
                    new_path=str(new_prefix),
                    error=exc,
                )
            ) from exc

        if not old_dir.exists():
            continue

        case_only = False
        removed_empty_target = False
        temp_dir: Path | None = None
        if _is_same_entry(old_dir, new_dir):
            case_only = True
            temp_dir = base_resolved / f".{old_dir.name}.reloc-{tx_id[:8]}"
        elif new_dir.exists():
            if new_dir.is_dir() and not any(new_dir.iterdir()):
                removed_empty_target = True
            else:
                raise BackgroundProfileError(
                    tr(
                        "crud.bg.prefix_dir_exists",
                        prefix=new_prefix,
                        path=new_dir.as_posix(),
                    )
                )

        planned.append(
            PlannedDirRename(
                category=category,
                base_dir=base_resolved,
                old_dir=old_dir,
                new_dir=new_dir,
                temp_dir=temp_dir,
                case_only=case_only,
                removed_empty_target=removed_empty_target,
            )
        )

    return PrefixRelocationPlan(
        tx_id=tx_id,
        character_id=str(background_id or ""),
        old_prefix=old_prefix,
        new_prefix=new_prefix,
        entries=tuple(planned),
    )


def _build_background_dir_pairs(
    old_prefix: str,
    new_prefix: str,
    *,
    upload_dir: str | Path | None,
    bgm_dir: str | Path | None,
    project_root: Path | None,
) -> tuple[dict[str, tuple[Path, Path]], list[Path]]:
    pairs: dict[str, tuple[Path, Path]] = {}
    rel_bases: list[Path] = []
    seen_bases: set[str] = set()

    def _add_rel_base(candidate: Path | None) -> None:
        if candidate is None:
            return
        resolved = candidate.resolve(strict=False)
        key = resolved.as_posix().casefold() if os.name == "nt" else resolved.as_posix()
        if key not in seen_bases:
            seen_bases.add(key)
            rel_bases.append(resolved)

    _add_rel_base(project_root)

    for category, base_dir in (("backgrounds", upload_dir), ("bgm", bgm_dir)):
        if base_dir is None:
            continue
        base_resolved = Path(base_dir).resolve(strict=False)
        _add_rel_base(
            base_resolved.parent.parent
            if base_resolved.parent.name == "data"
            else base_resolved.parent
        )
        _add_rel_base(base_resolved.parent)
        try:
            old_dir = resolve_prefix_dir(base_resolved, old_prefix)
            new_dir = resolve_prefix_dir(base_resolved, new_prefix)
        except (ValueError, PermissionError):
            continue
        pairs[category] = (old_dir, new_dir)

    _add_rel_base(Path.cwd())
    return pairs, rel_bases


def rewrite_background_prefix_paths(
    merged: dict[str, Any],
    old_prefix: str,
    new_prefix: str,
    *,
    upload_dir: str | Path | None = None,
    bgm_dir: str | Path | None = None,
    project_root: Path | None = None,
) -> None:
    """Rewrite background sprite and BGM paths inside ``merged`` from ``old_prefix`` to ``new_prefix``."""
    pairs_by_cat, rel_bases = _build_background_dir_pairs(
        old_prefix,
        new_prefix,
        upload_dir=upload_dir,
        bgm_dir=bgm_dir,
        project_root=project_root,
    )
    if not pairs_by_cat:
        return

    bg_pairs = [pairs_by_cat["backgrounds"]] if "backgrounds" in pairs_by_cat else []
    bgm_pairs = [pairs_by_cat["bgm"]] if "bgm" in pairs_by_cat else []

    if bg_pairs and isinstance(merged.get("sprites"), list):
        merged["sprites"] = [
            _rewrite_entry_fields(item, {"path": bg_pairs}, rel_bases=rel_bases)
            for item in merged["sprites"]
        ]

    if bgm_pairs and isinstance(merged.get("bgm_list"), list):
        merged["bgm_list"] = [
            _rewrite_path(item, bgm_pairs, rel_bases=rel_bases)
            if isinstance(item, str) and item
            else item
            for item in merged["bgm_list"]
        ]


__all__ = [
    "plan_background_prefix_relocation",
    "rewrite_background_prefix_paths",
]
