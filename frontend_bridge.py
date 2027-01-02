"""Lightweight HTTP bridge entrypoint for the React frontend."""

from __future__ import annotations

import argparse
import contextlib
import json
import os
import platform
import sys
import time

from application.runtime.requirements_check import (
    RuntimeDistributionError,
    iter_requirement_names,
)
from frontend_bridge_core.lifecycle import (
    forward_plugin_user_input,
    set_bridge_state,
    shutdown_bridge_runtime,
)
from frontend_bridge_core.runtime_check import check_runtime, runtime_check_report
from frontend_bridge_core.runtime_context import (
    configure_runtime_context,
    prepare_project_root,
)
from frontend_bridge_core.watchdog import exit_bridge_after_parent_loss

_configure_runtime_context = configure_runtime_context
_prepare_project_root = prepare_project_root
_iter_requirement_names = iter_requirement_names
_set_bridge_state = set_bridge_state
_shutdown_bridge_runtime = shutdown_bridge_runtime
_forward_plugin_user_input = forward_plugin_user_input


def _exit_bridge_after_parent_loss(detail: str) -> None:
    exit_bridge_after_parent_loss(detail, shutdown=_shutdown_bridge_runtime)


def _configure_stdio_encoding() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")


def run(
    host: str,
    port: int,
    project_root: str | None = None,
    frontend_dist: str | None = "frontend/dist",
    open_browser: bool = False,
    parent_pid: int | None = None,
    app_root: str | None = None,
    auth_token: str | None = None,
) -> None:
    from frontend_bridge_core.server import run as _run_server

    _run_server(
        host,
        port,
        project_root=project_root,
        frontend_dist=frontend_dist,
        open_browser=open_browser,
        parent_pid=parent_pid,
        app_root=app_root,
        auth_token=auth_token,
    )


def main() -> None:
    _configure_stdio_encoding()
    parser = argparse.ArgumentParser(description="Run the Shinsekai React frontend HTTP bridge.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", default=8787, type=int)
    parser.add_argument(
        "--project-root", default="",
        help="Project/data root to use for relative data/config paths. Defaults to the current directory.",
    )
    parser.add_argument(
        "--app-root", default="",
        help="Application install directory used by the file browser Shinsekai location.",
    )
    parser.add_argument(
        "--frontend-dist", default="frontend/dist",
        help="Built frontend directory to serve. Relative paths resolve from the repository root.",
    )
    parser.add_argument(
        "--open-browser", action="store_true",
        help="Open the built React settings UI in the default browser after startup.",
    )
    parser.add_argument(
        "--parent-pid", default=0, type=int,
        help="Desktop shell process PID. The bridge exits automatically when this parent exits.",
    )
    parser.add_argument(
        "--auth-token", default="",
        help="Shared token required by frontend HTTP write requests and chat WebSocket connections.",
    )
    parser.add_argument(
        "--check-runtime", action="store_true",
        help="Validate the Python runtime and exit without starting the HTTP bridge.",
    )
    parser.add_argument(
        "--requirements-file", default="",
        help="Requirements file used by --check-runtime. Relative paths resolve from the repository root.",
    )
    parser.add_argument("--profile", default="desktop-core", help="Runtime requirements profile used by --check-runtime.")
    parser.add_argument(
        "--requirements-only", action="store_true",
        help="Validate requirement presence and versions without initializing application state.",
    )
    parser.add_argument("--json", action="store_true", help="Emit a structured runtime check report as JSON.")
    args = parser.parse_args()
    if args.check_runtime:
        if args.json:
            with contextlib.redirect_stdout(sys.stderr):
                report = runtime_check_report(
                    args.project_root or None, args.frontend_dist or None,
                    args.requirements_file or None, args.app_root or None,
                    args.profile, args.requirements_only,
                )
            print(json.dumps(report, ensure_ascii=True))
            if not report["ok"]:
                raise SystemExit(1)
        else:
            check_runtime(
                args.project_root or None, args.frontend_dist or None,
                args.requirements_file or None, args.app_root or None,
                args.profile, args.requirements_only,
            )
            print("Shinsekai Python runtime check completed.")
        return

    run(
        host=args.host,
        port=args.port,
        project_root=args.project_root or None,
        frontend_dist=args.frontend_dist or None,
        open_browser=args.open_browser,
        parent_pid=args.parent_pid or None,
        app_root=args.app_root or None,
        auth_token=args.auth_token or None,
    )


if __name__ == "__main__":
    main()
