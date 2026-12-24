"""Runtime project-root validation, environment binding, and restart diagnostics (stdlib-safe)."""

from __future__ import annotations

import os
import secrets
import sys
import tempfile
import time
from pathlib import Path

from frontend_bridge_core.path_utils import resolve_regular_path


def repo_root() -> Path:
    return resolve_regular_path(Path(__file__).resolve().parents[1])


def restart_debug_log_path() -> Path:
    if raw_path := os.environ.get("SHINSEKAI_RESTART_LOG"):
        return Path(raw_path)
    return Path(tempfile.gettempdir()) / "shinsekai-restart-debug.log"


def restart_debug_log(message: str) -> None:
    line = f"ts={time.time():.3f} pid={os.getpid()} component=bridge {message}\n"
    print(f"[restart-debug] {line}", end="")
    try:
        with restart_debug_log_path().open("a", encoding="utf-8") as handle:
            handle.write(line)
    except OSError:
        pass


def prepare_project_root(raw_path: str, source: str) -> Path:
    """Create and validate an authoritative project-root override."""
    try:
        configured = Path(raw_path).expanduser()
        if source != "--project-root" and not configured.is_absolute():
            raise ValueError("environment project roots must be absolute")
        root = resolve_regular_path(configured)
        root.mkdir(parents=True, exist_ok=True)
        data_root = root / "data"
        data_root.mkdir(parents=True, exist_ok=True)
    except (OSError, RuntimeError, ValueError) as exc:
        raise RuntimeError(
            f"{source} project root cannot be created or accessed: {raw_path!r}: {exc}"
        ) from exc

    if not root.is_dir():
        raise RuntimeError(f"{source} project root is not a directory: {root}")
    if not data_root.is_dir():
        raise RuntimeError(f"{source} project data path is not a directory: {data_root}")

    # O_EXCL ensures cleanup can never remove somebody else's file if two
    # bridge processes probe the same directory concurrently.
    probe = data_root / (
        f".shinsekai-write-test-{os.getpid()}-{secrets.token_hex(8)}"
    )
    descriptor: int | None = None
    owned_probe = False
    probe_errors: list[str] = []
    try:
        descriptor = os.open(probe, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        owned_probe = True
        payload = memoryview(b"ok")
        while payload:
            written = os.write(descriptor, payload)
            if written <= 0:
                raise OSError("write probe made no progress")
            payload = payload[written:]
    except OSError as exc:
        probe_errors.append(f"write: {exc}")
    finally:
        if descriptor is not None:
            try:
                os.close(descriptor)
            except OSError as exc:
                probe_errors.append(f"close: {exc}")
        if owned_probe:
            for attempt in range(3):
                try:
                    probe.unlink()
                    break
                except FileNotFoundError:
                    break
                except PermissionError as exc:
                    if attempt < 2:
                        time.sleep(0.05)
                        continue
                    probe_errors.append(f"cleanup: {exc}")
                except OSError as exc:
                    probe_errors.append(f"cleanup: {exc}")
                    break
    if probe_errors:
        raise RuntimeError(
            f"{source} project root is not safely writable: {root}: {'; '.join(probe_errors)}"
        )

    try:
        return resolve_regular_path(root, strict=True)
    except (OSError, RuntimeError, ValueError) as exc:
        raise RuntimeError(
            f"{source} project root cannot be resolved after creation: {root}: {exc}"
        ) from exc


def configure_runtime_context(
    project_root: str | None = None,
    frontend_dist: str | None = "frontend/dist",
    app_root: str | None = None,
) -> tuple[Path, str, str]:
    root_dir = repo_root()
    os.environ["SHINSEKAI_SOURCE_ROOT"] = str(root_dir)
    resolved_frontend_dist = ""
    resolved_app_root = ""
    if frontend_dist:
        dist_path = Path(frontend_dist).expanduser()
        if not dist_path.is_absolute():
            dist_path = root_dir / dist_path
        resolved_frontend_dist = str(resolve_regular_path(dist_path))

    raw_app_root = app_root or os.environ.get("SHINSEKAI_APP_ROOT")
    if raw_app_root:
        app_root_path = resolve_regular_path(raw_app_root)
        if app_root_path.exists() and app_root_path.is_dir():
            resolved_app_root = str(app_root_path)
            os.environ["SHINSEKAI_APP_ROOT"] = resolved_app_root
    if not resolved_app_root:
        resolved_app_root = str(root_dir)
        os.environ.setdefault("SHINSEKAI_APP_ROOT", resolved_app_root)

    if project_root:
        root = prepare_project_root(project_root, "--project-root")
    else:
        root = None
        for env_name in ("SHINSEKAI_PROJECT_ROOT", "EASYAI_PROJECT_ROOT"):
            raw_project_root = os.environ.get(env_name, "").strip()
            if not raw_project_root:
                continue
            # An explicitly configured root is authoritative. In particular,
            # never fall through from a broken SHINSEKAI_PROJECT_ROOT to the
            # legacy variable or cwd: doing so could make the bridge write a
            # second, apparently empty project on another drive.
            root = prepare_project_root(raw_project_root, env_name)
            break
        if root is None:
            root = resolve_regular_path(Path.cwd())
    resolved_project_root = str(root)
    try:
        os.chdir(root)
    except OSError as exc:
        raise RuntimeError(
            f"project root is not accessible: {resolved_project_root}: {exc}"
        ) from exc
    os.environ["SHINSEKAI_PROJECT_ROOT"] = resolved_project_root
    os.environ["EASYAI_PROJECT_ROOT"] = resolved_project_root
    if str(root_dir) not in sys.path:
        sys.path.insert(0, str(root_dir))
    return root_dir, resolved_frontend_dist, resolved_app_root
