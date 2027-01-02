"""Choose only an explicitly authorized project and detect replacement or revocation."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Iterable

from core.agent.ipc import fault
from core.agent.permissions.file_identity import canonical_path, file_identity
from sdk.agent import AgentSessionConfig


def _key(path: str) -> str:
    # Compare the supplied name before touching the filesystem. A model cannot
    # use the selector to inspect arbitrary paths, links or network shares.
    return os.path.normcase(os.path.normpath(path))


def bind_project(requested: str, roots: Iterable[str]) -> tuple[str, str]:
    """Allow an exact configured root, never a guessed parent or a nested path."""
    request = Path(requested)
    if request.is_absolute() and ".." not in request.parts and request.parent != request:
        for value in roots:
            directory = str(value)
            if _key(directory) != _key(requested):
                continue
            resolved = canonical_path(directory)
            if not resolved or _key(resolved) != _key(directory):
                break
            identity = file_identity(resolved)
            if identity and os.path.isdir(resolved):
                return resolved, identity
    raise fault(
        "AUTH_REQUIRED", "Choose an existing project directory explicitly authorized in settings",
        details={"reason": "project_unavailable"},
    )


def verify_project(session: AgentSessionConfig, roots: Iterable[str] | None = None) -> None:
    """The host checks authorization. Both host and worker check directory identity."""
    directory = session.project_dir
    if directory is None and session.project_identity is None:
        return
    if directory and session.project_identity:
        if roots is not None:
            _, identity = bind_project(directory, roots)
            if identity == session.project_identity:
                return
        else:
            resolved = canonical_path(directory)
            if (resolved and _key(resolved) == _key(directory) and os.path.isdir(resolved)
                    and file_identity(resolved) == session.project_identity):
                return
    raise fault(
        "SESSION_BACKEND_MISMATCH", "The original project directory is no longer available",
        details={"reason": "project_unavailable"},
    )


def task_workspace(session: AgentSessionConfig, root: Path) -> Path:
    """Policy, conversation data and tool manifests always remain under the private root."""
    verify_project(session)
    if session.project_dir:
        return Path(session.project_dir)
    workspace = root / "workspace"
    workspace.mkdir(parents=True, exist_ok=True)
    return workspace
