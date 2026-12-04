"""Unit tests for Windows perception stdin watchdog, slow VLM acceptance, and portability."""

from __future__ import annotations

import os
from pathlib import Path
import subprocess
import sys
import threading
import time
from types import SimpleNamespace

import pytest

from application.perception import server_launcher
from application.perception.coordinator import PerceptionCoordinator
from config.perception import default_perception_python_path
from core.perception.models import PerceptionDigestResult, ReflexDecision
from tools import perception_server_io


def test_windows_stdin_eof_watcher_uses_peek_named_pipe_without_blocking_read() -> None:
    calls: list[tuple[str, int]] = []
    peek_responses = [
        (1, 0, 0),
        (1, 3, 0),
        (0, 0, 109),  # ERROR_BROKEN_PIPE
    ]
    last_error = [0]

    class FakeKernel32:
        def GetFileType(self, handle: int) -> int:
            calls.append(("GetFileType", handle))
            return perception_server_io._WIN_FILE_TYPE_PIPE

        def PeekNamedPipe(
            self,
            handle: int,
            _buf: object,
            _buf_size: int,
            _bytes_read: object,
            total_avail_ptr: object,
            _bytes_left: object,
        ) -> int:
            calls.append(("PeekNamedPipe", handle))
            ok, avail, err = peek_responses.pop(0)
            last_error[0] = err
            total_avail_ptr[0] = avail  # type: ignore[index]
            return ok

    read_calls: list[tuple[int, int]] = []

    def fake_read(fd: int, size: int) -> bytes:
        read_calls.append((fd, size))
        return b"abc"[:size]

    eof = perception_server_io._wait_for_windows_stdin_eof(
        fd=7,
        poll_interval_sec=0.001,
        kernel32=FakeKernel32(),
        get_osfhandle=lambda fd: 700 + fd,
        read_fn=fake_read,
        get_last_error=lambda: last_error[0],
    )

    assert eof is True
    assert read_calls == [(7, 3)]
    assert calls == [
        ("GetFileType", 707),
        ("PeekNamedPipe", 707),
        ("PeekNamedPipe", 707),
        ("PeekNamedPipe", 707),
    ]


def test_windows_stdin_eof_watcher_respects_stop_event() -> None:
    class FakeKernel32:
        def GetFileType(self, _handle: int) -> int:
            return perception_server_io._WIN_FILE_TYPE_PIPE

        def PeekNamedPipe(
            self,
            _handle: int,
            _buf: object,
            _buf_size: int,
            _bytes_read: object,
            total_avail_ptr: object,
            _bytes_left: object,
        ) -> int:
            total_avail_ptr[0] = 0  # type: ignore[index]
            return 1

    stop_event = threading.Event()
    eof_triggered = threading.Event()
    watchdog_done = threading.Event()

    def _run() -> None:
        try:
            eof = perception_server_io._wait_for_windows_stdin_eof(
                fd=3,
                stop_event=stop_event,
                poll_interval_sec=0.01,
                kernel32=FakeKernel32(),
                get_osfhandle=lambda _fd: 300,
                get_last_error=lambda: 0,
            )
            if eof:
                eof_triggered.set()
        finally:
            watchdog_done.set()

    thread = threading.Thread(target=_run, daemon=True)
    thread.start()
    time.sleep(0.03)
    stop_event.set()
    assert watchdog_done.wait(timeout=2.0)
    thread.join(timeout=1.0)
    assert not eof_triggered.is_set()


def test_windows_stdin_eof_watcher_non_pipe_handles() -> None:
    read_calls: list[tuple[int, int]] = []

    class UnknownClosedKernel32:
        def GetFileType(self, _handle: int) -> int:
            return perception_server_io._WIN_FILE_TYPE_UNKNOWN

    assert (
        perception_server_io._wait_for_windows_stdin_eof(
            fd=4,
            kernel32=UnknownClosedKernel32(),
            get_osfhandle=lambda _fd: 400,
            read_fn=lambda fd, size: read_calls.append((fd, size)) or b"",
            get_last_error=lambda: 6,
        )
        is True
    )
    assert read_calls == []

    class ConsoleKernel32:
        def GetFileType(self, _handle: int) -> int:
            return 0x0002  # FILE_TYPE_CHAR

    stop_event = threading.Event()
    stop_event.set()
    assert (
        perception_server_io._wait_for_windows_stdin_eof(
            fd=4,
            stop_event=stop_event,
            kernel32=ConsoleKernel32(),
            get_osfhandle=lambda _fd: 400,
            read_fn=lambda fd, size: read_calls.append((fd, size)) or b"",
            get_last_error=lambda: 0,
        )
        is False
    )
    assert read_calls == []


def test_posix_stdin_eof_watcher_detects_eof_and_respects_stop_event() -> None:
    chunks = [b"hi", b""]
    assert (
        perception_server_io._wait_for_posix_stdin_eof(
            fd=9,
            poll_interval_sec=0.001,
            select_fn=lambda rfds, _w, _x, _timeout: (rfds, [], []),
            read_fn=lambda _fd, _size: chunks.pop(0),
        )
        is True
    )

    stop_event = threading.Event()

    def _select_idle(_rfds: list[int], _w: list[int], _x: list[int], _timeout: float):
        stop_event.set()
        return ([], [], [])

    assert (
        perception_server_io._wait_for_posix_stdin_eof(
            fd=9,
            stop_event=stop_event,
            poll_interval_sec=0.01,
            select_fn=_select_idle,
        )
        is False
    )


def test_live_subprocess_stdin_watchdog_imports_numpy_and_exits_on_eof() -> None:
    repo_root = Path(__file__).resolve().parents[4]
    script = (
        "import sys, threading\n"
        f"sys.path.insert(0, {str(repo_root)!r})\n"
        "from tools.perception_server_io import start_stdin_eof_watchdog\n"
        "done = threading.Event()\n"
        "start_stdin_eof_watchdog(done.set, poll_interval_sec=0.05)\n"
        "try:\n"
        "    import numpy  # noqa: F401\n"
        "except ImportError:\n"
        "    pass\n"
        "print('READY', flush=True)\n"
        "assert done.wait(timeout=5.0), 'watchdog missed stdin EOF'\n"
    )
    proc = subprocess.Popen(
        [sys.executable, "-c", script],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        assert proc.stdout is not None
        ready = proc.stdout.readline().strip()
        assert ready == "READY"
        assert proc.stdin is not None
        proc.stdin.close()
        rc = proc.wait(timeout=5.0)
        assert rc == 0, proc.stderr.read() if proc.stderr is not None else ""
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait(timeout=2.0)


def test_perception_http_server_sets_backlog_and_daemon_threads() -> None:
    assert perception_server_io.PerceptionThreadingHTTPServer.request_queue_size >= 64
    assert perception_server_io.PerceptionThreadingHTTPServer.daemon_threads is True


def _make_test_coordinator(
    *,
    decision_client: object,
    applied: list[tuple[str, int | None, str]],
    notified: list[str],
    state_events: list[dict[str, object]],
) -> PerceptionCoordinator:
    return PerceptionCoordinator(
        get_api_config=lambda: SimpleNamespace(
            perception_enabled=True,
            perception_interval_sec=2.0,
            perception_reflex_enabled=True,
            perception_proactive_enabled=False,
            perception_ocr_enabled=False,
        ),
        resolve_character=lambda: SimpleNamespace(
            name="Alice",
            character_brief="helpful companion",
            sprites=["neutral.png"],
            emotion_tags="joyful",
        ),
        is_chat_busy=lambda: False,
        apply_reflex=lambda name, sprite, bark: applied.append((name, sprite, bark)),
        enqueue_proactive_turn=lambda _prompt: False,
        publish_state=lambda snapshot: state_events.append(snapshot),
        notify_once=lambda message: notified.append(message),
        decision_client=decision_client,  # type: ignore[arg-type]
    )


def _wait_for_processed_revision(coordinator: PerceptionCoordinator, target: int, timeout: float = 3.0) -> bool:
    deadline = time.monotonic() + timeout
    with coordinator._analysis_progress:
        while coordinator._processed_revision < target:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return False
            coordinator._analysis_progress.wait(timeout=remaining)
        return True


def test_coordinator_accepts_slow_live_screen_decision_beyond_frame_max_age(monkeypatch: pytest.MonkeyPatch) -> None:
    clock = [1000.0]
    monkeypatch.setattr("application.perception.coordinator.time.time", lambda: clock[0])

    applied: list[tuple[str, int | None, str]] = []
    notified: list[str] = []
    state_events: list[dict[str, object]] = []

    class SlowDecisionClient:
        def decide(self, _snapshot, _config, **_kwargs):
            clock[0] = 1012.0  # > frame_max_age (5.0s)
            return PerceptionDigestResult(
                reflex=ReflexDecision(act=True, sprite=0, bark="终于看清屏幕了"),
                salience=0.9,
                mood="joyful",
                digest="浏览器打开了文档页面",
            )

    coordinator = _make_test_coordinator(
        decision_client=SlowDecisionClient(),
        applied=applied,
        notified=notified,
        state_events=state_events,
    )
    coordinator.start()
    try:
        coordinator.ingest({"source": "screen_share", "imageBase64": "YQ==", "capturedAtMs": int(1000.0 * 1000)})
        assert _wait_for_processed_revision(coordinator, 1)
        assert coordinator._server_verified is True
        assert coordinator._screen_digest == "浏览器打开了文档页面"
        assert applied == [("Alice", 0, "终于看清屏幕了")]
        assert coordinator.status_snapshot()["lastError"] == ""
    finally:
        coordinator.stop()


def test_coordinator_surfaces_slow_live_screen_error_beyond_frame_max_age(monkeypatch: pytest.MonkeyPatch) -> None:
    clock = [2000.0]
    monkeypatch.setattr("application.perception.coordinator.time.time", lambda: clock[0])

    applied: list[tuple[str, int | None, str]] = []
    notified: list[str] = []
    state_events: list[dict[str, object]] = []

    class SlowTimeoutClient:
        def decide(self, _snapshot, _config, **_kwargs):
            clock[0] = 2012.0  # > frame_max_age (5.0s)
            raise TimeoutError("timed out waiting for VLM")

    coordinator = _make_test_coordinator(
        decision_client=SlowTimeoutClient(),
        applied=applied,
        notified=notified,
        state_events=state_events,
    )
    coordinator.start()
    try:
        coordinator.ingest({"source": "screen_share", "imageBase64": "YQ==", "capturedAtMs": int(2000.0 * 1000)})
        assert _wait_for_processed_revision(coordinator, 1)
        assert "timed out" in coordinator.status_snapshot()["lastError"]
        assert notified
        assert applied == []
    finally:
        coordinator.stop()


def test_coordinator_discards_result_if_screen_share_restarts_mid_inference(monkeypatch: pytest.MonkeyPatch) -> None:
    clock = [3000.0]
    monkeypatch.setattr("application.perception.coordinator.time.time", lambda: clock[0])

    applied: list[tuple[str, int | None, str]] = []
    notified: list[str] = []
    state_events: list[dict[str, object]] = []
    coordinator_holder: list[PerceptionCoordinator] = []

    class RestartingClient:
        def decide(self, _snapshot, _config, **_kwargs):
            coord = coordinator_holder[0]
            coord.set_screen_share_active(False)
            coord.set_screen_share_active(True)
            return PerceptionDigestResult(
                reflex=ReflexDecision(act=True, sprite=0, bark="旧共享帧"),
                salience=0.9,
                mood="joyful",
                digest="旧会话画面",
            )

    coordinator = _make_test_coordinator(
        decision_client=RestartingClient(),
        applied=applied,
        notified=notified,
        state_events=state_events,
    )
    coordinator_holder.append(coordinator)
    coordinator.start()
    try:
        coordinator.ingest({"source": "screen_share", "imageBase64": "YQ==", "capturedAtMs": int(3000.0 * 1000)})
        assert _wait_for_processed_revision(coordinator, 1)
        assert coordinator._server_verified is False
        assert coordinator._screen_digest == ""
        assert applied == []
    finally:
        coordinator.stop()


def test_coordinator_skips_pre_inference_stale_frame(monkeypatch: pytest.MonkeyPatch) -> None:
    clock = [4000.0]
    monkeypatch.setattr("application.perception.coordinator.time.time", lambda: clock[0])

    called = threading.Event()

    class GuardClient:
        def decide(self, _snapshot, _config, **_kwargs):
            called.set()
            return PerceptionDigestResult(digest="unexpected")

    coordinator = _make_test_coordinator(
        decision_client=GuardClient(),
        applied=[],
        notified=[],
        state_events=[],
    )
    coordinator.start()
    try:
        coordinator.ingest({"source": "screen_share", "imageBase64": "YQ==", "capturedAtMs": int(3980.0 * 1000)})
        assert _wait_for_processed_revision(coordinator, 1)
        assert not called.is_set()
    finally:
        coordinator.stop()


def test_portable_relocated_bundled_runtime_falls_back_while_custom_venv_preserved(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    rel_py = Path("runtime/python.exe") if os.name == "nt" else Path("runtime/bin/python3")
    new_root = tmp_path / "NewPortable"
    new_py = new_root / rel_py
    new_py.parent.mkdir(parents=True, exist_ok=True)
    new_py.write_bytes(b"fake-python")

    monkeypatch.setenv("SHINSEKAI_PERCEPTION_PYTHON", "")

    stale_bundled = str(tmp_path / "OldPortable" / rel_py)
    assert Path(default_perception_python_path(stale_bundled, app_root=new_root)).resolve() == new_py.resolve()
    assert (
        Path(server_launcher.discover_perception_python(stale_bundled, app_root=new_root)).resolve()
        == new_py.resolve()
    )

    # Also verify cross-separator portable Windows path recorded in a migrated api.yaml
    win_stale = r"D:\Downloads\OldPortable\runtime\python.exe"
    assert Path(default_perception_python_path(win_stale, app_root=new_root)).resolve() == new_py.resolve()

    custom_venv = str(tmp_path / "custom-venv" / ("python.exe" if os.name == "nt" else "python"))
    assert default_perception_python_path(custom_venv, app_root=new_root) == custom_venv
    with pytest.raises(ValueError, match="指定的 Python 路径不存在"):
        server_launcher.discover_perception_python(custom_venv, app_root=new_root)
