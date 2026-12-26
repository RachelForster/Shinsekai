"""Discovery and environment readiness probe for the local perception server."""

from __future__ import annotations

from collections.abc import Callable
import logging
import os
from pathlib import Path
import sys
from typing import Any

from application.model_assets.download_model import (
    PERCEPTION_VLM_MODEL_ASSET,
    ModelAssetRequest,
    _PERCEPTION_ALLOW_PATTERNS,
    _PERCEPTION_REQUIRED_FILE_GROUPS,
    _is_huggingface_repo_id,
    _looks_like_local_model_reference,
    resolve_model_asset,
)
from application.runtime.dependencies import (
    perception_dependency_issues,
    perception_gguf_dependency_issues,
)
from config.providers.perception import (
    DEFAULT_PERCEPTION_MODEL,
    default_perception_python_path,
    find_bundled_runtime_python,
    is_bundled_runtime_python_path,
)
from core.model_assets.service import (
    ModelAssetSpec,
    _snapshot_is_complete,
    inspect_model_asset,
)
from core.paths import project_root as resolve_project_root
from core.perception.models import GGUF_MODEL_ID
from core.storage.layout import StorageLayout
from sdk.desktop_only import is_mobile

logger = logging.getLogger(__name__)


def is_local_perception_server_supported() -> bool:
    """Return True when the host platform supports launching a local perception subprocess."""
    return not is_mobile()


def _python_in_env_dir(env_dir: Path) -> Path | None:
    if os.name == "nt":
        candidate = env_dir / "python.exe"
        if candidate.is_file():
            return candidate
        scripts_candidate = env_dir / "Scripts" / "python.exe"
        if scripts_candidate.is_file():
            return scripts_candidate
    else:
        for rel in ("bin/python3", "bin/python"):
            candidate = env_dir / rel
            if candidate.is_file():
                return candidate
    return None


def _site_packages_dirs(python_exe: Path) -> list[Path]:
    env_root = python_exe.parent
    if env_root.name.lower() in {"scripts", "bin"}:
        env_root = env_root.parent

    found: list[Path] = []
    win_sp = env_root / "Lib" / "site-packages"
    if win_sp.is_dir():
        found.append(win_sp)
    lib_dir = env_root / "lib"
    if lib_dir.is_dir():
        for child in lib_dir.glob("python*"):
            posix_sp = child / "site-packages"
            if posix_sp.is_dir():
                found.append(posix_sp)
    return found


def _score_python_candidate(python_exe: Path) -> int:
    """Return >0 only when both `torch` and `transformers` exist in site-packages."""
    if not python_exe.is_file():
        return 0
    sp_dirs = _site_packages_dirs(python_exe)
    if not sp_dirs:
        return 0

    has_torch = False
    has_transformers = False
    has_cuda = False
    has_pil = False

    for sp in sp_dirs:
        torch_dir = sp / "torch"
        if torch_dir.is_dir():
            has_torch = True
            torch_lib = torch_dir / "lib"
            if (
                (torch_lib / "torch_cuda.dll").is_file()
                or (torch_lib / "libc10_cuda.so").is_file()
                or any(torch_lib.glob("*cuda*"))
            ):
                has_cuda = True
        if (sp / "transformers").is_dir():
            has_transformers = True
        if (sp / "PIL").is_dir():
            has_pil = True

    if not (has_torch and has_transformers):
        return 0

    score = 50
    if has_cuda:
        score += 100
    if has_pil:
        score += 10
    lower_str = str(python_exe).lower()
    if "eaiv" in lower_str or "qwen" in lower_str or "vlm" in lower_str:
        score += 5
    return score


def _iter_candidate_env_dirs() -> list[Path]:
    dirs: list[Path] = []
    seen: set[str] = set()

    def _add(p: Path) -> None:
        try:
            norm = os.path.normcase(str(p.expanduser()))
        except Exception:
            return
        if norm in seen:
            return
        seen.add(norm)
        dirs.append(Path(p).expanduser())

    if conda_prefix := os.environ.get("CONDA_PREFIX", "").strip():
        _add(Path(conda_prefix))

    home = Path.home()
    envs_txt = home / ".conda" / "environments.txt"
    if envs_txt.is_file():
        try:
            for line in envs_txt.read_text(encoding="utf-8", errors="ignore").splitlines():
                clean = line.strip()
                if clean:
                    _add(Path(clean))
        except OSError:
            pass

    env_roots = [
        home / ".conda" / "envs",
        home / "miniconda3" / "envs",
        home / "anaconda3" / "envs",
        home / "miniforge3" / "envs",
        home / "AppData" / "Local" / "miniconda3" / "envs",
        home / "AppData" / "Local" / "anaconda3" / "envs",
    ]
    if os.name == "nt":
        env_roots.extend(
            [
                Path("C:/ProgramData/miniconda3/envs"),
                Path("C:/ProgramData/anaconda3/envs"),
            ]
        )

    for root in env_roots:
        if root.is_dir():
            try:
                for child in sorted(root.iterdir()):
                    if child.is_dir():
                        _add(child)
            except OSError:
                continue

    return dirs


def discover_perception_python(
    explicit_path: str = "",
    *,
    project_root: str | Path | None = None,
    app_root: str | Path | None = None,
) -> str:
    """Resolve explicit Python path or default to Shinsekai's own Python runtime."""
    raw = str(explicit_path or os.environ.get("SHINSEKAI_PERCEPTION_PYTHON") or "").strip().strip('"')
    if raw:
        p = Path(raw).expanduser()
        if p.is_dir():
            exe = _python_in_env_dir(p)
            if exe is not None:
                return str(exe)
            raise ValueError(f"指定的环境目录中未找到 Python 可执行文件：{p}")
        if p.is_file():
            return str(p)
        if is_bundled_runtime_python_path(
            raw,
            project_root=project_root,
            app_root=app_root,
        ):
            fallback = find_bundled_runtime_python(
                project_root=project_root,
                app_root=app_root,
            )
            if fallback is not None and fallback.is_file():
                logger.warning(
                    "Configured bundled perception Python path %s is missing; falling back to %s",
                    p,
                    fallback,
                )
                return str(fallback)
        raise ValueError(f"指定的 Python 路径不存在：{p}")

    shinsekai_py = default_perception_python_path(
        "",
        project_root=project_root,
        app_root=app_root,
    )
    if shinsekai_py and Path(shinsekai_py).is_file():
        return shinsekai_py

    best_path = ""
    best_score = 0

    for env_dir in _iter_candidate_env_dirs():
        exe = _python_in_env_dir(env_dir)
        if exe is None:
            continue
        score = _score_python_candidate(exe)
        if score > best_score:
            best_score = score
            best_path = str(exe)

    current_exe = Path(sys.executable)
    cur_score = _score_python_candidate(current_exe)
    if cur_score > best_score:
        best_score = cur_score
        best_path = str(current_exe)

    return best_path


def has_complete_hf_snapshot_in_hub_dir(
    hub_dir: Path,
    repo_id: str,
    required_file_groups: tuple[tuple[str, ...], ...] = _PERCEPTION_REQUIRED_FILE_GROUPS,
) -> bool:
    if not hub_dir.is_dir() or "/" not in repo_id:
        return False
    repo_dir = hub_dir / ("models--" + repo_id.replace("/", "--"))
    snapshots_dir = repo_dir / "snapshots"
    if not snapshots_dir.is_dir():
        return False
    main_ref = repo_dir / "refs" / "main"
    if main_ref.is_file():
        try:
            revision = main_ref.read_text(encoding="utf-8").strip()
        except OSError:
            revision = ""
        if revision and revision not in {".", ".."} and "/" not in revision and "\\" not in revision:
            if _snapshot_is_complete(snapshots_dir / revision, required_file_groups):
                return True
    try:
        for snap in snapshots_dir.iterdir():
            if snap.is_dir() and _snapshot_is_complete(snap, required_file_groups):
                return True
    except OSError:
        return False
    return False


def resolve_local_server_script() -> Path:
    """Locate `tools/perception_local_server.py` across dev and packaged layouts."""
    candidates: list[Path] = []
    for env_key in ("SHINSEKAI_SOURCE_ROOT", "SHINSEKAI_APP_ROOT", "SHINSEKAI_PROJECT_ROOT"):
        val = os.environ.get(env_key, "").strip()
        if val:
            candidates.append(Path(val) / "tools" / "perception_local_server.py")
    candidates.append(Path(__file__).resolve().parents[2] / "tools" / "perception_local_server.py")
    candidates.append(Path.cwd() / "tools" / "perception_local_server.py")

    for candidate in candidates:
        if candidate.is_file():
            return candidate
    raise FileNotFoundError("未找到本地感知服务脚本 tools/perception_local_server.py")


def _gguf_candidate_dirs(*roots: Path) -> list[Path]:
    """Return candidate GGUF directories prioritizing unified ``data/models`` then legacy ``data/cache``."""
    dirs: list[Path] = []
    seen: set[str] = set()
    for root in roots:
        layout = StorageLayout(root)
        for candidate in (
            layout.model_dir("perception-gguf"),
            layout.cache_dir / "perception-gguf",
        ):
            norm = os.path.normcase(str(candidate))
            if norm not in seen:
                seen.add(norm)
                dirs.append(candidate)
    return dirs


def gguf_arguments(*roots: Path) -> list[str]:
    executable = "llama-server.exe" if os.name == "nt" else "llama-server"
    candidates = _gguf_candidate_dirs(*roots)
    best_dir = candidates[0] if candidates else (Path.cwd() / "data" / "models" / "perception-gguf")
    best_missing: list[str] = []
    for directory in candidates:
        files = (
            directory / "llama.cpp" / executable,
            directory / "Qwen3VL-2B-Instruct-Q4_K_M.gguf",
            directory / "mmproj-Qwen3VL-2B-Instruct-F16.gguf",
        )
        missing = [file.name for file in files if not file.is_file()]
        if not missing:
            return ["--gguf", *(str(file) for file in files)]
        if not best_missing or len(missing) < len(best_missing):
            best_dir = directory
            best_missing = missing
    raise ValueError(f"Q4 感知服务缺少 {', '.join(best_missing)}。资源目录：{best_dir}")


def run_perception_setup_probe(
    *,
    model: str = DEFAULT_PERCEPTION_MODEL,
    python_path: str = "",
    configured_model: str = DEFAULT_PERCEPTION_MODEL,
    project_root: str | Path | None = None,
    app_root: str | Path | None = None,
    discover_python_fn: Callable[..., str] = discover_perception_python,
    resolve_script_fn: Callable[[], Path] = resolve_local_server_script,
    gguf_args_fn: Callable[..., list[str]] = gguf_arguments,
    hf_snapshot_fn: Callable[..., bool] = has_complete_hf_snapshot_in_hub_dir,
    dep_issues_fn: Callable[[str], Any] = perception_dependency_issues,
    gguf_dep_issues_fn: Callable[[str], Any] = perception_gguf_dependency_issues,
    resolve_asset_fn: Callable[..., ModelAssetSpec] = resolve_model_asset,
    inspect_asset_fn: Callable[[ModelAssetSpec], dict[str, Any]] = inspect_model_asset,
) -> dict[str, Any]:
    """Check perception Python dependencies and VLM model cache status."""
    if not is_local_perception_server_supported():
        return {
            "status": "remote_only",
            "localServerSupported": False,
            "modelCached": False,
            "downloadable": False,
            "pythonPath": "",
        }

    clean_model = str(model or DEFAULT_PERCEPTION_MODEL).strip() or DEFAULT_PERCEPTION_MODEL
    clean_configured = (
        str(configured_model or DEFAULT_PERCEPTION_MODEL).strip() or DEFAULT_PERCEPTION_MODEL
    )
    try:
        target_python = discover_python_fn(
            python_path,
            project_root=project_root,
            app_root=app_root,
        )
    except ValueError as exc:
        return {
            "status": "error",
            "localServerSupported": True,
            "message": str(exc),
            "modelCached": False,
            "downloadable": False,
            "pythonPath": str(python_path or "").strip(),
        }

    if not target_python and clean_model == GGUF_MODEL_ID:
        if not getattr(sys, "frozen", False) and sys.executable and Path(sys.executable).is_file():
            target_python = str(sys.executable)

    if not target_python:
        return {
            "status": "error",
            "localServerSupported": True,
            "message": "未找到可用的 Python 解释器路径。",
            "modelCached": False,
            "downloadable": False,
            "pythonPath": "",
        }

    model_cached = False
    downloadable = False
    model_error = ""
    if clean_model == GGUF_MODEL_ID:
        downloadable = False
        try:
            script_path = resolve_script_fn()
            gguf_roots = [
                *(Path(root) for root in (project_root, app_root) if root),
                resolve_project_root(),
                script_path.parent.parent,
            ]
            gguf_args_fn(*gguf_roots)
            model_cached = True
        except Exception as exc:
            model_cached = False
            model_error = str(exc)
    else:
        spec: ModelAssetSpec | None = None
        try:
            if clean_model == DEFAULT_PERCEPTION_MODEL:
                spec = PERCEPTION_VLM_MODEL_ASSET
            elif clean_model == clean_configured:
                spec = resolve_asset_fn(
                    ModelAssetRequest(asset_id="perception.vlm", configured=True),
                    configured_perception_model=clean_configured,
                )
            elif _is_huggingface_repo_id(clean_model):
                spec = ModelAssetSpec(
                    asset_id="perception.vlm",
                    title=f"Perception VLM ({clean_model})",
                    variant=clean_model,
                    repo_id=clean_model,
                    allow_patterns=_PERCEPTION_ALLOW_PATTERNS,
                    required_file_groups=_PERCEPTION_REQUIRED_FILE_GROUPS,
                    enforce_allow_patterns=False,
                )
            elif _looks_like_local_model_reference(clean_model):
                downloadable = False
                model_cached = False
            else:
                model_error = f"不支持的感知模型标识：{clean_model}"
        except Exception as exc:
            model_error = str(exc)

        if spec is not None:
            info = inspect_asset_fn(spec)
            downloadable = bool(info.get("downloadable"))
            model_cached = bool(info.get("cached"))
            if not model_cached and spec.source == "huggingface":
                user_hf_hub = Path.home() / ".cache" / "huggingface" / "hub"
                if hf_snapshot_fn(user_hf_hub, spec.repo_id):
                    model_cached = True

    is_gguf = clean_model == GGUF_MODEL_ID
    issues = gguf_dep_issues_fn(target_python) if is_gguf else dep_issues_fn(target_python)
    if issues:
        return {
            "status": "missing_dependency",
            "localServerSupported": True,
            "moduleName": "perception_gguf" if is_gguf else "perception",
            "packageName": issues[0].name,
            "modelCached": model_cached,
            "downloadable": downloadable,
            "pythonPath": target_python,
            "message": "; ".join(issue.issue for issue in issues),
        }

    if model_error and not model_cached and clean_model != GGUF_MODEL_ID:
        return {
            "status": "error",
            "localServerSupported": True,
            "message": model_error,
            "modelCached": False,
            "downloadable": False,
            "pythonPath": target_python,
        }

    return {
        "status": "ready" if model_cached else "not_started",
        "localServerSupported": True,
        "modelCached": model_cached,
        "downloadable": downloadable,
        "pythonPath": target_python,
        **({"message": model_error} if model_error else {}),
    }
