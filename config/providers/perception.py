"""Model identifiers and shared defaults used by perception settings and runtime."""

from __future__ import annotations

import os
from pathlib import Path
import sys

DEFAULT_PERCEPTION_MODEL = "Qwen/Qwen3-VL-2B-Instruct"
GGUF_MODEL_ID = "Qwen/Qwen3-VL-2B-Instruct-GGUF:Q4_K_M"
DEFAULT_SALIENCE_THRESHOLD = 0.85
# Text on a shared screen stays readable at this size; at the former 512 most of it is lost.
DEFAULT_FRAME_MAX_SIDE = 1280
LEGACY_DEFAULT_FRAME_MAX_SIDE = 512

_PYTHON_EXECUTABLES = frozenset({"python", "python3", "python.exe", "python3.exe"})


def _runtime_python_in_root(root: Path) -> Path | None:
    runtime_dir = root / "runtime"
    if os.name == "nt":
        rel_candidates = ("python.exe", "python3.exe", "Scripts/python.exe")
    else:
        rel_candidates = ("bin/python3", "bin/python", "python3", "python")
    for rel in rel_candidates:
        candidate = runtime_dir / rel
        if candidate.is_file():
            return candidate.resolve()
    return None


def _candidate_runtime_roots(
    project_root: str | Path | None = None,
    app_root: str | Path | None = None,
) -> list[Path]:
    raw_roots: list[str | Path] = []
    if project_root:
        raw_roots.append(project_root)
    if app_root:
        raw_roots.append(app_root)
    for env_key in (
        "SHINSEKAI_APP_ROOT",
        "SHINSEKAI_PROJECT_ROOT",
        "EASYAI_PROJECT_ROOT",
        "SHINSEKAI_SOURCE_ROOT",
    ):
        val = os.environ.get(env_key, "").strip()
        if val:
            raw_roots.append(val)
    if getattr(sys, "frozen", False):
        try:
            raw_roots.append(Path(sys.executable).resolve().parent.parent)
        except OSError:
            pass
    raw_roots.append(Path(__file__).resolve().parents[2])
    raw_roots.append(Path.cwd())

    roots: list[Path] = []
    seen: set[str] = set()
    for raw in raw_roots:
        try:
            root = Path(raw).expanduser().resolve(strict=False)
            norm = os.path.normcase(str(root))
        except (OSError, RuntimeError, ValueError):
            continue
        if norm in seen:
            continue
        seen.add(norm)
        roots.append(root)
    return roots


def find_bundled_runtime_python(
    project_root: str | Path | None = None,
    app_root: str | Path | None = None,
) -> Path | None:
    """Return Shinsekai's bundled `runtime/` Python executable when present."""
    for root in _candidate_runtime_roots(project_root=project_root, app_root=app_root):
        found = _runtime_python_in_root(root)
        if found is not None:
            return found
    return None


def shinsekai_runtime_python_path(
    project_root: str | Path | None = None,
    app_root: str | Path | None = None,
) -> str:
    """Resolve Shinsekai's bundled Python interpreter (`runtime/python.exe`) or active Python."""
    found = find_bundled_runtime_python(project_root=project_root, app_root=app_root)
    if found is not None:
        return str(found)

    if not getattr(sys, "frozen", False) and sys.executable:
        try:
            exe = Path(sys.executable)
            if exe.is_file():
                return str(exe.resolve())
        except OSError:
            pass
    return ""


def _path_is_within(candidate: Path, parent: Path) -> bool:
    try:
        cand_norm = Path(os.path.normcase(str(candidate.resolve(strict=False))))
        parent_norm = Path(os.path.normcase(str(parent.resolve(strict=False))))
        return cand_norm.is_relative_to(parent_norm)
    except (OSError, RuntimeError, ValueError):
        return False


def _bundled_release_dir_from_runtime_path(parts: list[str]) -> str | None:
    lowered = [part.casefold() for part in parts]
    if len(parts) < 3 or lowered[-1] not in _PYTHON_EXECUTABLES:
        return None
    if lowered[-2] == "runtime":
        return parts[-3]
    if len(parts) >= 4 and lowered[-2] == "bin" and lowered[-3] == "runtime":
        return parts[-4]
    return None


def is_bundled_runtime_python_path(
    path: str | Path | None,
    *,
    project_root: str | Path | None = None,
    app_root: str | Path | None = None,
) -> bool:
    """Return True only when `path` proves provenance from a bundled Shinsekai runtime."""
    clean = str(path or "").strip().strip('"')
    if not clean:
        return False
    parts = [part for part in clean.replace("\\", "/").split("/") if part]
    if not parts or parts[-1].casefold() not in _PYTHON_EXECUTABLES:
        return False

    try:
        candidate = Path(clean).expanduser()
        for root in _candidate_runtime_roots(project_root=project_root, app_root=app_root):
            if _path_is_within(candidate, root / "runtime"):
                return True
    except (OSError, RuntimeError, ValueError):
        pass

    release_dir = _bundled_release_dir_from_runtime_path(parts)
    if not release_dir:
        return False

    bundled_exe = find_bundled_runtime_python(project_root=project_root, app_root=app_root)
    if bundled_exe is None:
        return False

    current_release_dir = _bundled_release_dir_from_runtime_path(list(bundled_exe.parts)) or ""
    release_key = release_dir.casefold()
    return release_key.startswith("shinsekai") or (
        bool(current_release_dir) and release_key == current_release_dir.casefold()
    )


def default_perception_python_path(
    current_path: str | None = "",
    project_root: str | Path | None = None,
    app_root: str | Path | None = None,
) -> str:
    """Return explicit `current_path` when set, falling back on relocated bundled paths."""
    clean_path = str(current_path or "").strip()
    if clean_path:
        try:
            if Path(clean_path).expanduser().is_file():
                return clean_path
        except OSError:
            pass
        if is_bundled_runtime_python_path(
            clean_path,
            project_root=project_root,
            app_root=app_root,
        ):
            fallback = find_bundled_runtime_python(project_root=project_root, app_root=app_root)
            if fallback is not None:
                return str(fallback)
        return clean_path
    return shinsekai_runtime_python_path(project_root=project_root, app_root=app_root)
