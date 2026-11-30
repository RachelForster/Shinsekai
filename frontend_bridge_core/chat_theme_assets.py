"""Theme asset management and ZIP export helpers for chat_ui themes."""

from __future__ import annotations

import os
import tempfile
from pathlib import Path, PurePosixPath
from typing import Any, Dict, List
from urllib.parse import quote

from application.runtime.state import BridgeState
from frontend_bridge_core.chat_themes import (
    BUILTIN_THEME_OWNER_MARKER,
    USER_THEMES_DIR,
    _is_builtin_theme_dir,
    _media_url,
    _read_manifest,
    _safe_theme_id,
    _seed_builtin_themes,
    _themes_root,
)
from frontend_bridge_core.i18n_helpers import bridge_error
from sdk.chat_ui_theme import ASSETS_DIR, MANIFEST_NAME, classify_asset_kind, pack_theme
from sdk.host.file_io import durable_mkdir, durable_rename
from sdk.host.path_utils import (
    is_portable_relative_path,
    safe_child_path,
    safe_existing_file_path,
    safe_filename,
)

PROTECTED_THEME_FILES = frozenset({MANIFEST_NAME, BUILTIN_THEME_OWNER_MARKER})
MAX_THEME_ASSET_BYTES = 20 * 1024 * 1024


def _resolve_theme_dir(state: BridgeState | None, theme_id: str) -> tuple[str, Path]:
    _seed_builtin_themes()
    safe_id = _safe_theme_id(theme_id, state)
    theme_dir = safe_child_path(_themes_root(), safe_id)
    if not theme_dir.is_dir() or _read_manifest(theme_dir) is None:
        raise bridge_error(FileNotFoundError, state, "theme_not_found", id=theme_id)
    return safe_id, theme_dir


def _normalize_asset_rel_path(
    state: BridgeState | None,
    raw_path: str,
    *,
    allow_protected_error: bool = False,
) -> str:
    raw = str(raw_path or "").strip().replace("\\", "/")
    if not raw or not is_portable_relative_path(raw):
        raise bridge_error(ValueError, state, "theme_asset_path_invalid", path=raw_path)
    parts = [part for part in PurePosixPath(raw).parts if part not in {"", "."}]
    if not parts or any(part == ".." for part in parts):
        raise bridge_error(ValueError, state, "theme_asset_path_invalid", path=raw_path)
    rel_posix = "/".join(parts)
    if rel_posix in PROTECTED_THEME_FILES:
        if allow_protected_error:
            raise bridge_error(PermissionError, state, "theme_asset_protected", path=rel_posix)
        raise bridge_error(ValueError, state, "theme_asset_path_invalid", path=raw_path)
    if any(part.startswith(".") for part in parts):
        raise bridge_error(ValueError, state, "theme_asset_path_invalid", path=raw_path)
    return rel_posix


def list_chat_theme_assets(state: BridgeState, theme_id: str) -> List[Dict[str, Any]]:
    """List supported static assets inside a theme directory."""
    safe_id, theme_dir = _resolve_theme_dir(state, theme_id)
    items: List[Dict[str, Any]] = []
    for entry in sorted(theme_dir.rglob("*"), key=lambda path: path.as_posix()):
        if not entry.is_file():
            continue
        rel = entry.relative_to(theme_dir).as_posix()
        parts = PurePosixPath(rel).parts
        if rel in PROTECTED_THEME_FILES or any(part.startswith(".") for part in parts):
            continue
        kind = classify_asset_kind(rel)
        if kind is None:
            continue
        items.append(
            {
                "path": rel,
                "url": _media_url(USER_THEMES_DIR / safe_id / rel),
                "kind": kind,
                "size": entry.stat().st_size,
            }
        )
    return items


def upload_chat_theme_asset(
    state: BridgeState,
    theme_id: str,
    uploaded_path: Path,
    *,
    target_path: str = "",
    source_root: Path | None = None,
) -> Dict[str, Any]:
    """Store an uploaded asset inside a user-owned theme directory."""
    safe_id, theme_dir = _resolve_theme_dir(state, theme_id)
    if _is_builtin_theme_dir(safe_id):
        raise bridge_error(PermissionError, state, "theme_builtin_readonly", id=theme_id)

    trusted_source = safe_existing_file_path(
        uploaded_path,
        roots=[source_root or Path(tempfile.gettempdir())],
        field="theme asset",
    )
    uploaded_kind = classify_asset_kind(trusted_source.name)
    if uploaded_kind is None:
        raise bridge_error(
            ValueError,
            state,
            "theme_asset_type_unsupported",
            filename=trusted_source.name,
        )

    size = trusted_source.stat().st_size
    if size > MAX_THEME_ASSET_BYTES:
        raise bridge_error(ValueError, state, "theme_asset_too_large")

    if str(target_path or "").strip():
        rel_posix = _normalize_asset_rel_path(state, target_path)
        target_kind = classify_asset_kind(rel_posix)
        if target_kind is None or target_kind != uploaded_kind:
            raise bridge_error(ValueError, state, "theme_asset_path_invalid", path=target_path)
    else:
        rel_posix = f"{ASSETS_DIR}/{safe_filename(trusted_source.name)}"

    destination = safe_child_path(theme_dir, rel_posix)
    durable_mkdir(destination.parent)
    pending: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="wb",
            dir=destination.parent,
            prefix=".asset.",
            suffix=".tmp",
            delete=False,
        ) as handle:
            handle.write(trusted_source.read_bytes())
            handle.flush()
            os.fsync(handle.fileno())
            pending = Path(handle.name)
        durable_rename(pending, destination, replace=True)
    finally:
        if pending is not None:
            pending.unlink(missing_ok=True)

    return {
        "path": rel_posix,
        "url": _media_url(USER_THEMES_DIR / safe_id / rel_posix),
        "kind": uploaded_kind,
        "size": destination.stat().st_size,
    }


def delete_chat_theme_asset(state: BridgeState, theme_id: str, rel_path: str) -> Dict[str, Any]:
    """Delete a non-manifest asset file from a user-owned theme directory."""
    safe_id, theme_dir = _resolve_theme_dir(state, theme_id)
    if _is_builtin_theme_dir(safe_id):
        raise bridge_error(PermissionError, state, "theme_builtin_readonly", id=theme_id)

    rel_posix = _normalize_asset_rel_path(state, rel_path, allow_protected_error=True)
    target = safe_child_path(theme_dir, rel_posix)
    if not target.is_file():
        raise bridge_error(FileNotFoundError, state, "theme_asset_not_found", path=rel_posix)
    target.unlink()
    return {"path": rel_posix, "deleted": True}


def export_chat_theme_zip(state: BridgeState, theme_id: str) -> Dict[str, str]:
    """Package a theme directory into a downloadable .zip archive."""
    safe_id, theme_dir = _resolve_theme_dir(state, theme_id)
    export_dir = (_themes_root().parent / "export" / "chat_themes").resolve()
    durable_mkdir(export_dir)
    target = safe_child_path(export_dir, f"{safe_id}.zip")
    pending: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="wb",
            dir=export_dir,
            prefix=f".{safe_id}.",
            suffix=".zip.tmp",
            delete=False,
        ) as handle:
            pending = Path(handle.name)
        pack_theme(theme_dir, pending)
        durable_rename(pending, target, replace=True)
    finally:
        if pending is not None:
            pending.unlink(missing_ok=True)

    rel_posix = f"data/export/chat_themes/{safe_id}.zip"
    return {
        "path": rel_posix,
        "downloadUrl": f"/api/download?path={quote(rel_posix, safe='/')}",
    }
