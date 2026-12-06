"""Model identifiers and shared defaults used by perception settings and runtime."""

from __future__ import annotations

import os
from pathlib import Path, PureWindowsPath
import sys

DEFAULT_PERCEPTION_MODEL = "Qwen/Qwen3-VL-2B-Instruct"
GGUF_MODEL_ID = "Qwen/Qwen3-VL-2B-Instruct-GGUF:Q4_K_M"
DEFAULT_SALIENCE_THRESHOLD = 0.85

_PYTHON_EXECUTABLES = frozenset({"python", "python3", "python.exe", "python3.exe"})
_POSIX_PYTHON_EXECUTABLES = frozenset({"python", "python3"})


def _dedupe_resolved_roots(raw_roots: list[str | Path]) -> list[Path]:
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


def _trusted_bundled_runtime_roots(app_root: str | Path | None = None) -> list[Path]:
    """Return only trusted application installation roots (excluding cwd / project roots)."""
    raw_roots: list[str | Path] = []
    if app_root:
        raw_roots.append(app_root)
    env_app_root = os.environ.get("SHINSEKAI_APP_ROOT", "").strip()
    if env_app_root:
        raw_roots.append(env_app_root)
    if getattr(sys, "frozen", False):
        try:
            raw_roots.append(Path(sys.executable).resolve().parent.parent)
        except OSError:
            pass
    raw_roots.append(Path(__file__).resolve().parents[1])
    return _dedupe_resolved_roots(raw_roots)


def _runtime_python_in_root(root: Path, *, include_scripts: bool = True) -> Path | None:
    runtime_dir = root / "runtime"
    if os.name == "nt":
        rel_candidates: tuple[str, ...] = (
            ("python.exe", "python3.exe", "Scripts/python.exe")
            if include_scripts
            else ("python.exe", "python3.exe")
        )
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
    raw_roots.append(Path(__file__).resolve().parents[1])
    raw_roots.append(Path.cwd())
    return _dedupe_resolved_roots(raw_roots)


def find_trusted_bundled_runtime_python(
    app_root: str | Path | None = None,
) -> Path | None:
    """Return Shinsekai's bundled runtime Python from a trusted app/release root."""
    for root in _trusted_bundled_runtime_roots(app_root=app_root):
        found = _runtime_python_in_root(root, include_scripts=False)
        if found is not None:
            return found
    return None


def shinsekai_runtime_python_path(
    project_root: str | Path | None = None,
    app_root: str | Path | None = None,
) -> str:
    """Resolve Shinsekai's bundled Python interpreter (`runtime/python.exe`) or active Python."""
    for root in _candidate_runtime_roots(project_root=project_root, app_root=app_root):
        found = _runtime_python_in_root(root)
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


def _is_windows_only_path(path_text: str) -> bool:
    return "\\" in path_text or (
        len(path_text) >= 2 and path_text[1] == ":" and path_text[0].isalpha()
    )


def _parse_canonical_bundled_runtime(path_text: str) -> tuple[Path | None, str] | None:
    """Parse canonical `<release_root>/runtime/python*` or POSIX `runtime/bin/python*` layouts."""
    clean = str(path_text or "").strip().strip('"')
    if not clean:
        return None
    normalized = clean.replace("\\", "/")
    parts = [part for part in normalized.split("/") if part]
    if len(parts) < 3:
        return None
    lowered = [part.casefold() for part in parts]
    foreign_win_path = os.name != "nt" and _is_windows_only_path(clean)
    candidate = PureWindowsPath(clean) if foreign_win_path else Path(clean).expanduser()
    if lowered[-2] == "runtime" and lowered[-1] in _PYTHON_EXECUTABLES:
        root = None if foreign_win_path else Path(candidate.parent.parent)
        return root, parts[-3]
    if (
        len(parts) >= 4
        and lowered[-2] == "bin"
        and lowered[-3] == "runtime"
        and lowered[-1] in _POSIX_PYTHON_EXECUTABLES
    ):
        root = None if foreign_win_path else Path(candidate.parent.parent.parent)
        return root, parts[-4]
    return None


def is_bundled_runtime_python_path(
    path: str | Path | None,
    *,
    app_root: str | Path | None = None,
) -> bool:
    """Return True only when `path` proves provenance from a trusted bundled Shinsekai runtime."""
    clean = str(path or "").strip().strip('"')
    parsed = _parse_canonical_bundled_runtime(clean)
    if parsed is None:
        return False

    release_root, release_dir = parsed
    bundled_exe = find_trusted_bundled_runtime_python(app_root=app_root)
    if bundled_exe is None:
        return False

    if release_root is not None:
        try:
            release_root_norm = os.path.normcase(str(release_root.resolve(strict=False)))
        except (OSError, RuntimeError, ValueError):
            release_root_norm = ""

        for trusted_root in _trusted_bundled_runtime_roots(app_root=app_root):
            if release_root_norm and release_root_norm == os.path.normcase(str(trusted_root)):
                return True

    current_parsed = _parse_canonical_bundled_runtime(str(bundled_exe))
    current_release_dir = current_parsed[1] if current_parsed is not None else ""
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
        if is_bundled_runtime_python_path(clean_path, app_root=app_root):
            fallback = find_trusted_bundled_runtime_python(app_root=app_root)
            if fallback is not None:
                return str(fallback)
        return clean_path
    return shinsekai_runtime_python_path(project_root=project_root, app_root=app_root)
