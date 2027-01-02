"""In-process chat session supervisor hooks for embedded mobile Python runtimes."""

from __future__ import annotations

from collections.abc import Mapping
import contextlib
from datetime import datetime
import itertools
import json
import os
from pathlib import Path
import threading
import traceback
from typing import Any

from application.agent.delegation.delegate_task import DELEGATION_BASE_URL_ENV, DELEGATION_TOKEN_ENV
from application.chat.composition import raise_child_wait_timeout
from application.chat.runtime.launch_args import CHAT_LAUNCH_CONFIG_ENV
from application.chat.runtime.session import (
    ChatBootstrapEndpoints,
    cancel_chat_initialization,
    create_chat_session,
    fail_chat_initialization,
    parse_launch_options,
)
from frontend_bridge_core.transport.chat_session import (
    create_initialization_transport,
    create_transport,
)
from sdk.logging import get_logger

logger = get_logger(__name__)

_SYNTHETIC_PID_COUNTER = itertools.count(100_000)
_active_session_lock = threading.Lock()
_active_session_handle: Any = None

# Safe per-session env keys copied into os.environ for in-process runs.
# Notice *_SERVICE_OWNER is deliberately excluded so the host bridge keeps ownership.
_SAFE_SESSION_ENV_KEYS = (
    "SHINSEKAI_CHAT_ATTACHMENTS_ROOT",
    "SHINSEKAI_KNOWLEDGE_SEARCH_LIMIT",
    "SHINSEKAI_KNOWLEDGE_SERVICE_URL",
    "SHINSEKAI_MEMORY_AUTO_ENABLED",
    "SHINSEKAI_MEMORY_EXTRACT_INTERVAL_TURNS",
    "SHINSEKAI_MEMORY_RECENT_BUFFER_MESSAGES",
    "SHINSEKAI_MEMORY_SEARCH_LIMIT",
    "SHINSEKAI_MEMORY_SERVICE_TOKEN",
    "SHINSEKAI_MEMORY_SERVICE_URL",
    DELEGATION_BASE_URL_ENV,
    DELEGATION_TOKEN_ENV,
)
# Keys that belong to one chat only: removed when the next launch does not carry them.
_CHAT_SCOPED_ENV_KEYS = frozenset({DELEGATION_BASE_URL_ENV, DELEGATION_TOKEN_ENV})


def _append_log_line(log_path: Path, line: str) -> None:
    try:
        with log_path.open("a", encoding="utf-8") as handle:
            handle.write(line)
            if not line.endswith("\n"):
                handle.write("\n")
    except OSError:
        pass


class InProcessChatHandle:
    """Thread-backed stand-in satisfying ``application.chat.host.ports.ChildProcess``."""

    def __init__(self, command: list[str] | str) -> None:
        self.pid: int = next(_SYNTHETIC_PID_COUNTER)
        self._command = command
        self._lock = threading.Lock()
        self._done = threading.Event()
        self._stop_requested = threading.Event()
        self._exit_code: int | None = None
        self._session: Any | None = None
        self._thread: threading.Thread | None = None

    def attach_thread(self, thread: threading.Thread) -> None:
        with self._lock:
            self._thread = thread

    def bind_session(self, session: Any) -> bool:
        """Bind created chat session; return False if stop was already requested."""
        with self._lock:
            self._session = session
            stop_requested = self._stop_requested.is_set()
        if stop_requested:
            shutdown_event = getattr(session, "_shutdown_requested", None)
            if shutdown_event is not None:
                shutdown_event.set()
            return False
        return True

    def finish(self, exit_code: int) -> None:
        with self._lock:
            if self._exit_code is None:
                self._exit_code = int(exit_code)
            self._session = None
            self._done.set()

    @property
    def stop_requested(self) -> bool:
        return self._stop_requested.is_set()

    def poll(self) -> int | None:
        if not self._done.is_set():
            return None
        with self._lock:
            return self._exit_code

    def wait(self, timeout: float | None = None) -> int:
        if timeout is None:
            self._done.wait()
        elif not self._done.wait(timeout=max(0.0, float(timeout))):
            raise_child_wait_timeout(self._command, float(timeout))
        with self._lock:
            return 0 if self._exit_code is None else self._exit_code

    def send_signal(self, signum: int) -> None:
        del signum
        self._request_stop()

    def terminate(self) -> None:
        self._request_stop()

    def kill(self) -> None:
        self._request_stop()

    def _request_stop(self) -> None:
        self._stop_requested.set()
        with self._lock:
            session = self._session
        if session is not None:
            shutdown_event = getattr(session, "_shutdown_requested", None)
            if shutdown_event is not None:
                shutdown_event.set()
        else:
            with contextlib.suppress(Exception):
                cancel_chat_initialization()


def _apply_safe_session_env(env: Mapping[str, str]) -> None:
    for key in _SAFE_SESSION_ENV_KEYS:
        value = env.get(key)
        if isinstance(value, str) and value.strip():
            os.environ[key] = value
        elif key in _CHAT_SCOPED_ENV_KEYS:
            os.environ.pop(key, None)  # never hand this chat the previous chat's credential


def _parse_launch_config(env: Mapping[str, str]) -> dict[str, Any]:
    raw = str(env.get(CHAT_LAUNCH_CONFIG_ENV) or "").strip()
    if not raw:
        return {}
    loaded = json.loads(raw)
    if not isinstance(loaded, dict):
        raise ValueError("In-process chat launch config must decode to a JSON object.")
    return loaded


def spawn_in_process_chat(
    command: list[str],
    *,
    cwd: Path,
    env: dict[str, str],
) -> tuple[InProcessChatHandle, Path]:
    """Run ``StreamingChatSession`` in a daemon thread instead of spawning a subprocess."""
    global _active_session_handle

    with _active_session_lock:
        if _active_session_handle is not None and _active_session_handle.poll() is None:
            raise RuntimeError("An in-process mobile chat session is already running.")

        log_dir = Path(cwd) / "logs"
        log_dir.mkdir(parents=True, exist_ok=True)
        log_path = log_dir / "main.log"
        _append_log_line(
            log_path,
            "\n"
            + "=" * 60
            + f"\n{datetime.now().isoformat(sep=' ', timespec='seconds')}  in-process mobile launch\n"
            + f"cwd: {cwd}\n"
            + f"cmd: {' '.join(command)}",
        )

        launch_config = _parse_launch_config(env)
        _apply_safe_session_env(env)
        handle = InProcessChatHandle(command)
        _active_session_handle = handle

    def _run_session() -> None:
        global _active_session_handle
        exit_code = 0
        transport = None
        options = None
        session = None
        session_started = False
        try:
            endpoints = ChatBootstrapEndpoints(
                stream_endpoint=str(launch_config.get("stream_endpoint") or "").strip(),
                init_stream_endpoint=str(
                    launch_config.get("init_stream_endpoint") or ""
                ).strip(),
            )
            transport = create_initialization_transport(endpoints)
            if handle.stop_requested:
                cancel_chat_initialization()
                return
            options = parse_launch_options(
                transport,
                launch_config=launch_config,
                argv=[],
            )
            if handle.stop_requested:
                cancel_chat_initialization()
                return
            transport = create_transport(options, transport)
            session = create_chat_session(options, transport)
            if not handle.bind_session(session):
                cancel_chat_initialization()
                return
            session_started = True
            session.run()
        except SystemExit as exc:
            code = exc.code if isinstance(exc.code, int) else (0 if exc.code is None else 1)
            if code != 0:
                exit_code = code
                fail_chat_initialization(exc)
                _append_log_line(log_path, traceback.format_exc())
        except Exception as exc:
            exit_code = 1
            logger.exception(
                "In-process mobile chat session failed",
                extra={"event": "chat.mobile.in_process.failed"},
            )
            with contextlib.suppress(Exception):
                fail_chat_initialization(exc)
            _append_log_line(log_path, traceback.format_exc())
        finally:
            if options is not None:
                with contextlib.suppress(Exception):
                    options.close()
            if session is not None and not session_started:
                with contextlib.suppress(Exception):
                    close_fn = getattr(session, "close", None)
                    if callable(close_fn):
                        close_fn()
                    else:
                        shutdown_fn = getattr(session, "_shutdown", None)
                        if callable(shutdown_fn) and session.runtime is not None:
                            shutdown_fn()
            if exit_code != 0 and transport is not None:
                with contextlib.suppress(Exception):
                    transport.close_initialization()
                with contextlib.suppress(Exception):
                    transport.close()
            handle.finish(exit_code)
            with _active_session_lock:
                if _active_session_handle is handle:
                    _active_session_handle = None

    thread = threading.Thread(
        target=_run_session,
        name="shinsekai-mobile-chat",
        daemon=True,
    )
    handle.attach_thread(thread)
    try:
        thread.start()
    except BaseException:
        handle.finish(1)
        with _active_session_lock:
            if _active_session_handle is handle:
                _active_session_handle = None
        raise
    return handle, log_path


def stop_in_process_chat(child: Any, *, wait_timeout: float = 1.5) -> None:
    """Stop an in-process chat session cleanly without signalling the host OS PID."""
    if child is None or child.poll() is not None:
        return
    terminate = getattr(child, "terminate", None)
    if callable(terminate):
        terminate()
    wait_fn = getattr(child, "wait", None)
    if callable(wait_fn):
        wait_fn(timeout=max(0.05, float(wait_timeout)))
