"""Single host worker thread serializing synchronous PCM ASR decoders."""

from __future__ import annotations

import collections
from dataclasses import dataclass, field
import logging
import threading
from typing import Any, Callable

from sdk.adapters.asr import ASRAdapter

_log = logging.getLogger(__name__)


@dataclass(slots=True)
class _WorkerCommand:
    name: str
    arg: Any = None
    drain_audio: bool = False
    clear_audio: bool = False
    done: threading.Event = field(default_factory=threading.Event)
    result: Any = None
    error: BaseException | None = None


class PcmDecodeWorker:
    """Serialize lifecycle + bounded PCM chunk decoding onto one daemon thread."""

    def __init__(
        self,
        adapter: ASRAdapter,
        *,
        max_queue_chunks: int = 64,
        on_error: Callable[[str, BaseException], None] | None = None,
    ) -> None:
        self._adapter = adapter
        self._on_error = on_error
        self._cond = threading.Condition()
        self._audio: collections.deque[bytes] = collections.deque(
            maxlen=max(1, int(max_queue_chunks))
        )
        self._commands: collections.deque[_WorkerCommand] = collections.deque()
        self._thread: threading.Thread | None = None
        self._accepting_audio = False
        self._closed = False

    @property
    def language(self) -> str:
        return str(getattr(self._adapter, "language", "") or "")

    def accepts_audio_stream(self) -> bool:
        return True

    def get_status(self) -> str:
        return self._adapter.get_status()

    def feed_audio(self, pcm_int16_16k: bytes) -> None:
        if not pcm_int16_16k:
            return
        payload = bytes(pcm_int16_16k)
        with self._cond:
            if self._closed or not self._accepting_audio:
                return
            self._audio.append(payload)
            self._cond.notify()

    def start(self) -> None:
        self._dispatch(
            "start",
            clear_audio=True,
            start_thread=True,
        )

    def resume(self) -> None:
        self._dispatch(
            "resume",
            clear_audio=True,
            start_thread=True,
        )

    def pause(self) -> None:
        self._dispatch("pause", clear_audio=True)

    def finish(self) -> None:
        self._dispatch("finish", drain_audio=True)

    def finish_hold(self, *, cancel: bool = False) -> bool:
        return bool(
            self._dispatch(
                "finish_hold",
                arg=cancel,
                drain_audio=not cancel,
                clear_audio=cancel,
            )
        )

    def stop(self) -> None:
        self._dispatch("stop", clear_audio=True)

    def close(self) -> None:
        with self._cond:
            if self._closed:
                return
            self._accepting_audio = False
            self._audio.clear()
            thread = self._thread
            if thread is None or not thread.is_alive():
                self._closed = True
                self._thread = None
                self._cond.notify_all()
                return
            shutdown_cmd = _WorkerCommand("shutdown", clear_audio=True)
            self._commands.append(shutdown_cmd)
            self._closed = True
            self._cond.notify_all()
        if thread is not threading.current_thread():
            thread.join(timeout=5.0)
        with self._cond:
            if self._thread is thread:
                self._thread = None

    def _ensure_thread_locked(self) -> threading.Thread | None:
        if self._closed:
            return None
        if self._thread is not None and self._thread.is_alive():
            return self._thread
        thread = threading.Thread(
            target=self._run_loop,
            name="shinsekai-asr-decode",
            daemon=True,
        )
        self._thread = thread
        thread.start()
        return thread

    def _dispatch(
        self,
        name: str,
        *,
        arg: Any = None,
        drain_audio: bool = False,
        clear_audio: bool = False,
        start_thread: bool = False,
    ) -> Any:
        is_stop_like = name in {"pause", "stop", "finish", "finish_hold"}
        with self._cond:
            if is_stop_like:
                self._accepting_audio = False
            if clear_audio:
                self._audio.clear()
            on_worker_thread = threading.current_thread() is self._thread
            if on_worker_thread:
                pending_audio = list(self._audio) if drain_audio else []
                if drain_audio:
                    self._audio.clear()
            else:
                if self._closed:
                    if start_thread:
                        raise RuntimeError("PcmDecodeWorker is closed")
                    return False if name == "finish_hold" else None
                thread = (
                    self._ensure_thread_locked()
                    if start_thread
                    else (self._thread if self._thread and self._thread.is_alive() else None)
                )
                if thread is None:
                    if not start_thread:
                        return False if name == "finish_hold" else None
                    raise RuntimeError("PcmDecodeWorker is closed")
                cmd = _WorkerCommand(
                    name=name,
                    arg=arg,
                    drain_audio=drain_audio,
                    clear_audio=clear_audio,
                )
                self._commands.append(cmd)
                self._cond.notify_all()

        if on_worker_thread:
            for chunk in pending_audio:
                self._adapter.feed_audio(chunk)
            return self._execute_command(name, arg)

        cmd.done.wait()
        if cmd.error is not None:
            raise cmd.error
        return cmd.result

    def _execute_command(self, name: str, arg: Any) -> Any:
        if name == "start":
            self._adapter.start()
            with self._cond:
                if not self._closed:
                    self._accepting_audio = True
            return None
        if name == "resume":
            self._adapter.resume()
            with self._cond:
                if not self._closed:
                    self._accepting_audio = True
            return None
        if name == "pause":
            with self._cond:
                self._accepting_audio = False
                self._audio.clear()
            self._adapter.pause()
            return None
        if name == "finish":
            with self._cond:
                self._accepting_audio = False
            self._adapter.finish()
            return None
        if name == "finish_hold":
            with self._cond:
                self._accepting_audio = False
            return self._adapter.finish_hold(cancel=bool(arg))
        if name == "stop":
            with self._cond:
                self._accepting_audio = False
                self._audio.clear()
            self._adapter.stop()
            return None
        return None

    def _report(self, operation: str, exc: BaseException) -> None:
        _log.error("PCM decode worker %s failed: %s", operation, exc, exc_info=exc)
        if self._on_error is not None:
            try:
                self._on_error(operation, exc)
            except Exception:
                _log.debug("PCM decode worker error callback failed", exc_info=True)

    def _run_loop(self) -> None:
        try:
            while True:
                cmd: _WorkerCommand | None = None
                chunk: bytes | None = None
                with self._cond:
                    while (
                        not self._commands
                        and not (self._accepting_audio and self._audio)
                        and not self._closed
                    ):
                        self._cond.wait()

                    if self._commands:
                        head = self._commands[0]
                        if head.drain_audio and self._audio:
                            chunk = self._audio.popleft()
                        else:
                            cmd = self._commands.popleft()
                            if cmd.clear_audio:
                                self._audio.clear()
                    elif self._accepting_audio and self._audio:
                        chunk = self._audio.popleft()
                    elif self._closed:
                        break

                if chunk is not None:
                    try:
                        self._adapter.feed_audio(chunk)
                    except BaseException as exc:
                        if self._commands and self._commands[0].drain_audio:
                            failed_cmd = self._commands.popleft()
                            with self._cond:
                                self._audio.clear()
                            failed_cmd.error = exc
                            failed_cmd.done.set()
                        else:
                            self._report("decode", exc)
                    continue

                if cmd is not None:
                    if cmd.name == "shutdown":
                        try:
                            if str(self._adapter.get_status() or "").strip().lower() not in {
                                "stopped",
                                "idle",
                            }:
                                self._adapter.stop()
                        except BaseException as exc:
                            cmd.error = exc
                        finally:
                            cmd.done.set()
                        break
                    try:
                        cmd.result = self._execute_command(cmd.name, cmd.arg)
                    except BaseException as exc:
                        cmd.error = exc
                    finally:
                        cmd.done.set()
        finally:
            with self._cond:
                self._accepting_audio = False
                self._audio.clear()
                while self._commands:
                    leftover = self._commands.popleft()
                    if leftover.error is None:
                        leftover.error = RuntimeError("PcmDecodeWorker stopped unexpectedly")
                    leftover.done.set()
