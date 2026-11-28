"""Runtime environment and Python dependency pre-flight validation."""

from __future__ import annotations

import os
from pathlib import Path

from application.runtime.requirements_check import (
    RuntimeDistributionError,
    check_runtime_requirements,
    missing_distributions_from_message,
)

from .runtime_context import configure_runtime_context, repo_root


def check_runtime(
    project_root: str | None = None,
    frontend_dist: str | None = "frontend/dist",
    requirements_file: str | None = None,
    app_root: str | None = None,
    profile: str = "desktop-core",
    requirements_only: bool = False,
) -> None:
    if requirements_only:
        check_runtime_requirements(repo_root(), requirements_file, profile)
        return

    resolved_repo_root, _resolved_frontend_dist, _resolved_app_root = (
        configure_runtime_context(
            project_root,
            frontend_dist,
            app_root,
        )
    )
    resolved_project_root = os.environ["EASYAI_PROJECT_ROOT"]
    from sdk.logging import configure_logging

    configure_logging("frontend-bridge", project_root=Path(resolved_project_root))
    from config.mirror_env import apply_mirror_environment_from_system_config
    from config.network_proxy import apply_network_proxy_environment_from_system_config

    apply_network_proxy_environment_from_system_config()
    apply_mirror_environment_from_system_config()
    check_runtime_requirements(resolved_repo_root, requirements_file, profile)

    from application.runtime.bridge_bootstrap import verify_bridge_application_state
    from frontend_bridge_core.routes.api import FrontendBridgeHandler  # noqa: F401
    from frontend_bridge_core.static import _frontend_dist_root  # noqa: F401

    verify_bridge_application_state(resolved_project_root)


def runtime_check_report(
    project_root: str | None = None,
    frontend_dist: str | None = "frontend/dist",
    requirements_file: str | None = None,
    app_root: str | None = None,
    profile: str = "desktop-core",
    requirements_only: bool = False,
) -> dict[str, object]:
    try:
        check_runtime(
            project_root,
            frontend_dist,
            requirements_file,
            app_root,
            profile,
            requirements_only,
        )
    except Exception as exc:
        message = str(exc)
        return {
            "ok": False,
            "profile": profile,
            "message": message,
            "missingDistributions": (
                exc.distributions
                if isinstance(exc, RuntimeDistributionError)
                else missing_distributions_from_message(message)
            ),
        }
    return {
        "ok": True,
        "profile": profile,
        "message": "Shinsekai Python runtime check completed.",
        "missingDistributions": [],
    }
