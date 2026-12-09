"""Subprocess manager for one-click launch of `tools/perception_local_server.py`."""

from __future__ import annotations

import atexit
from collections import deque
from collections.abc import Callable, Mapping
from dataclasses import replace
import os
from pathlib import Path
import subprocess
import sys
import threading
import time
from typing import Any
from urllib.parse import urlparse

from ai.perception.decision_client import PerceptionDecisionClient
from application.model_assets.download_model import (
    _PERCEPTION_REQUIRED_FILE_GROUPS,
    _is_huggingface_repo_id,
    resolve_model_asset,
)
from application.perception.setup_probe import (
    discover_perception_python,
    _gguf_candidate_dirs,
    gguf_arguments as _gguf_arguments,
    has_complete_hf_snapshot_in_hub_dir as _has_complete_hf_snapshot_in_hub_dir,
    is_local_perception_server_supported,
    resolve_local_server_script,
    run_perception_setup_probe,
)
from application.runtime.dependencies import (
    perception_dependency_issues,
    perception_gguf_dependency_issues,
)
from config.providers.perception import DEFAULT_PERCEPTION_MODEL
from core.model_assets.service import (
    ModelAssetSpec,
    find_cached_huggingface_snapshot,
    inspect_model_asset,
)
from core.paths import project_root as resolve_project_root
from core.perception.models import GGUF_MODEL_ID, PerceptionConfig
from sdk.exception.types import AppError
from sdk.host.process_guard import get_process_registry, subprocess_isolation_kwargs

_LOCAL_HOSTS = {"127.0.0.1", "localhost", "0.0.0.0", "::1"}


def inspect_perception_setup(
    *,
    model: str = DEFAULT_PERCEPTION_MODEL,
    python_path: str = "",
    configured_model: str = DEFAULT_PERCEPTION_MODEL,
    project_root: str | Path | None = None,
    app_root: str | Path | None = None,
) -> dict[str, Any]:
    """Check perception Python dependencies and VLM model cache status (Memory-compatible schema)."""
    return run_perception_setup_probe(
        model=model,
        python_path=python_path,
        configured_model=configured_model,
        project_root=project_root,
        app_root=app_root,
        discover_python_fn=discover_perception_python,
        resolve_script_fn=resolve_local_server_script,
        gguf_args_fn=_gguf_arguments,
        hf_snapshot_fn=_has_complete_hf_snapshot_in_hub_dir,
        dep_issues_fn=perception_dependency_issues,
        gguf_dep_issues_fn=perception_gguf_dependency_issues,
        resolve_asset_fn=resolve_model_asset,
        inspect_asset_fn=inspect_model_asset,
    )


def parse_local_server_endpoint(base_url: str) -> tuple[str, int]:
    """Validate that `base_url` targets localhost and return `(bind_host, port)`."""
    clean = str(base_url or "http://127.0.0.1:8091/v1").strip() or "http://127.0.0.1:8091/v1"
    parsed = urlparse(clean)
    if parsed.scheme.lower() != "http":
        raise ValueError("一键启动本地推理服务仅支持本机 http:// 地址。")
    hostname = (parsed.hostname or "").strip().lower()
    if hostname not in _LOCAL_HOSTS:
        raise ValueError(
            f"当前感知地址（{hostname or clean}）不是本机地址，仅 127.0.0.1 / localhost 支持一键启动。"
        )
    port = int(parsed.port or 8091)
    if port < 1 or port > 65535:
        raise ValueError(f"端口号无效：{port}")
    bind_host = "0.0.0.0" if hostname == "0.0.0.0" else "127.0.0.1"
    return bind_host, port


class PerceptionLocalServerManager:
    """Manage lifecycle, log capture, and readiness probing of `perception_local_server.py`."""

    def __init__(
        self,
        *,
        probe_fn: Callable[[PerceptionConfig], dict[str, Any]] | None = None,
        popen_fn: Callable[..., subprocess.Popen[str]] = subprocess.Popen,
    ) -> None:
        self._lock = threading.RLock()
        self._proc: subprocess.Popen[str] | None = None
        self._state: str = "stopped"
        self._python_path: str = ""
        self._base_url: str = "http://127.0.0.1:8091/v1"
        self._port: int = 8091
        self._model: str = "Qwen/Qwen3-VL-2B-Instruct"
        self._error: str = ""
        self._logs: deque[str] = deque(maxlen=60)
        self._generation: int = 0
        self._probe_fn = probe_fn or (
            lambda cfg: PerceptionDecisionClient().probe_health(cfg, timeout=1.2)
        )
        self._popen_fn = popen_fn

    def _refresh_locked(self) -> None:
        proc = self._proc
        if proc is None:
            return
        rc = proc.poll()
        if rc is None:
            return
        self._proc = None
        if self._state in {"starting", "running"}:
            self._state = "failed" if rc != 0 else "stopped"
            if rc != 0 and not self._error:
                tail = list(self._logs)[-3:]
                self._error = " | ".join(tail) if tail else f"进程异常退出（exit code {rc}）"

    def status(self, *, explicit_python_path: str = "") -> dict[str, Any]:
        if not is_local_perception_server_supported():
            with self._lock:
                return {
                    "state": "unsupported",
                    "localServerSupported": False,
                    "running": False,
                    "starting": False,
                    "managed": False,
                    "pid": None,
                    "pythonPath": "",
                    "detectedPythonPath": "",
                    "baseUrl": self._base_url,
                    "model": self._model,
                    "error": "",
                    "logs": [],
                }
        detected = ""
        try:
            detected = discover_perception_python(explicit_python_path)
        except ValueError:
            detected = ""
        with self._lock:
            self._refresh_locked()
            proc = self._proc
            state = self._state
            return {
                "state": state,
                "localServerSupported": True,
                "running": state in {"running", "external_running"},
                "starting": state == "starting",
                "managed": proc is not None and proc.poll() is None,
                "pid": proc.pid if (proc is not None and proc.poll() is None) else None,
                "pythonPath": self._python_path or detected,
                "detectedPythonPath": detected,
                "baseUrl": self._base_url,
                "model": self._model,
                "error": self._error,
                "logs": list(self._logs)[-20:],
            }

    def start(
        self,
        *,
        base_url: str = "http://127.0.0.1:8091/v1",
        model: str = "Qwen/Qwen3-VL-2B-Instruct",
        python_path: str = "",
        device: str = "cuda:0",
    ) -> dict[str, Any]:
        if not is_local_perception_server_supported():
            raise AppError(
                "perception_local_server_unsupported",
                fallback_message=(
                    "Local perception server is not supported on mobile devices. "
                    "Please configure a remote perception API."
                ),
                http_status=400,
            )
        clean_base_url = str(base_url or "http://127.0.0.1:8091/v1").strip() or "http://127.0.0.1:8091/v1"
        clean_model = str(model or "Qwen/Qwen3-VL-2B-Instruct").strip() or "Qwen/Qwen3-VL-2B-Instruct"
        bind_host, port = parse_local_server_endpoint(clean_base_url)
        script_path = resolve_local_server_script() if clean_model == GGUF_MODEL_ID else None
        gguf_arguments = (
            _gguf_arguments(resolve_project_root(), script_path.parent.parent)
            if script_path is not None
            else []
        )

        with self._lock:
            self._refresh_locked()
            if (
                self._proc is not None
                and self._proc.poll() is None
                and self._port == port
                and self._model == clean_model
            ):
                return self.status(explicit_python_path=python_path)

        if self._proc is not None:
            self.stop()

        probe_cfg = PerceptionConfig(base_url=clean_base_url, model=clean_model)
        existing = self._probe_fn(probe_cfg)
        if existing.get("ok"):
            if existing.get("modelPresent") is False:
                active_models = "、".join(existing.get("models") or ())
                raise ValueError(f"端口 {port} 上正在运行 {active_models or '其他感知模型'}。请先停止该感知服务。")
            with self._lock:
                self._state = "external_running"
                self._base_url = clean_base_url
                self._port = port
                self._model = clean_model
                self._error = ""
            return self.status(explicit_python_path=python_path)

        resolved_python = discover_perception_python(python_path)
        if not resolved_python and clean_model == GGUF_MODEL_ID:
            if not getattr(sys, "frozen", False) and sys.executable and Path(sys.executable).is_file():
                resolved_python = str(sys.executable)
        if not resolved_python:
            raise ValueError(
                "未自动检测到包含 PyTorch 与 Transformers 的本地 Python 环境，请在下方填写 Python 解释器路径（如 Conda 环境下的 python.exe）。"
            )
        script_path = script_path or resolve_local_server_script()

        cmd = [
            resolved_python,
            "-u",
            str(script_path),
            "--host",
            bind_host,
            "--port",
            str(port),
            "--model",
            clean_model,
            "--device",
            str(device or "cuda:0").strip() or "cuda:0",
            "--stop-on-stdin-eof",
            *gguf_arguments,
        ]
        env = os.environ.copy()
        env["PYTHONUNBUFFERED"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"
        if _is_huggingface_repo_id(clean_model):
            active_spec = ModelAssetSpec(
                asset_id="perception.vlm",
                title=f"Perception VLM ({clean_model})",
                variant=clean_model,
                repo_id=clean_model,
                required_file_groups=_PERCEPTION_REQUIRED_FILE_GROUPS,
            )
            user_hf_hub = Path.home() / ".cache" / "huggingface" / "hub"
            if (
                find_cached_huggingface_snapshot(active_spec) is None
                and _has_complete_hf_snapshot_in_hub_dir(user_hf_hub, clean_model)
            ):
                for key in ("HF_HOME", "TRANSFORMERS_CACHE"):
                    env.pop(key, None)
                env["HF_HUB_CACHE"] = str(user_hf_hub)
                env["HUGGINGFACE_HUB_CACHE"] = str(user_hf_hub)

        popen_kwargs: dict[str, Any] = {
            "stdin": subprocess.PIPE,
            "stdout": subprocess.PIPE,
            "stderr": subprocess.STDOUT,
            "text": True,
            "encoding": "utf-8",
            "errors": "replace",
            "bufsize": 1,
            "env": env,
            "cwd": str(script_path.parent.parent),
            **subprocess_isolation_kwargs(hide_window=True),
        }

        proc = self._popen_fn(cmd, **popen_kwargs)
        get_process_registry().register(
            proc,
            name="perception-server",
            kind="perception",
            scope="process",
            name_hint="python",
        )

        with self._lock:
            self._generation += 1
            gen = self._generation
            self._proc = proc
            self._state = "starting"
            self._python_path = resolved_python
            self._base_url = clean_base_url
            self._port = port
            self._model = clean_model
            self._error = ""
            self._logs.clear()
            self._logs.append(
                f"[launcher] Starting {clean_model} on {bind_host}:{port} via {resolved_python}"
            )

        threading.Thread(
            target=self._read_stdout_loop,
            args=(proc, gen),
            name="perception-server-log-reader",
            daemon=True,
        ).start()
        threading.Thread(
            target=self._poll_readiness_loop,
            args=(proc, gen, probe_cfg),
            name="perception-server-readiness",
            daemon=True,
        ).start()

        return self.status(explicit_python_path=python_path)

    def _read_stdout_loop(self, proc: subprocess.Popen[str], gen: int) -> None:
        stream = proc.stdout
        if stream is None:
            return
        try:
            for raw_line in stream:
                line = raw_line.rstrip("\r\n")
                if not line:
                    continue
                with self._lock:
                    if self._generation == gen:
                        self._logs.append(line)
        except Exception:
            pass
        finally:
            with self._lock:
                if self._generation == gen:
                    self._refresh_locked()

    def _poll_readiness_loop(
        self,
        proc: subprocess.Popen[str],
        gen: int,
        probe_cfg: PerceptionConfig,
    ) -> None:
        deadline = time.monotonic() + 120.0
        while time.monotonic() < deadline:
            time.sleep(0.5)
            with self._lock:
                if self._generation != gen or self._proc is not proc:
                    return
                if proc.poll() is not None:
                    self._refresh_locked()
                    return
            health = self._probe_fn(probe_cfg)
            if health.get("ok") and health.get("modelPresent") is not False:
                with self._lock:
                    if self._generation == gen and self._proc is proc:
                        self._state = "running"
                        self._error = ""
                return

        with self._lock:
            if self._generation == gen and self._proc is proc and self._state == "starting":
                self._error = "等待本地模型加载超时（120s），请检查日志或模型权重缓存。"

    def stop(self, *, timeout: float = 3.0) -> dict[str, Any]:
        with self._lock:
            self._generation += 1
            proc = self._proc
            self._proc = None
            self._state = "stopped"
            self._error = ""
        if proc is not None and proc.poll() is None and proc.stdin is not None:
            try:
                proc.stdin.close()
                proc.wait(timeout=max(0.2, timeout))
            except (OSError, subprocess.TimeoutExpired):
                pass
        if proc is not None:
            get_process_registry().stop_process(proc, timeout=max(0.2, timeout))
        with self._lock:
            self._logs.append("[launcher] Local perception server stopped.")
        return self.status()


_manager_lock = threading.Lock()
_default_manager: PerceptionLocalServerManager | None = None


def get_perception_server_manager() -> PerceptionLocalServerManager:
    global _default_manager
    with _manager_lock:
        if _default_manager is None:
            _default_manager = PerceptionLocalServerManager()
        return _default_manager


def resolve_perception_config(api_config: Any) -> PerceptionConfig:
    return PerceptionConfig.from_api_config(api_config)


def probe_perception(
    config: PerceptionConfig, options: Mapping[str, Any], *, image: bool = False,
) -> dict[str, Any]:
    config = replace(
        config,
        base_url=str(options.get("baseUrl") or "").strip() or config.base_url,
        api_key=str(options.get("apiKey") or "").strip() or config.api_key,
        model=str(options.get("model") or "").strip() or config.model,
    )
    client = PerceptionDecisionClient()
    return client.probe_image(config) if image else client.probe_health(config)


def switch_running_perception_model(previous: Any, updated: Any) -> None:
    if not is_local_perception_server_supported():
        return
    if previous.perception_use_gguf == updated.perception_use_gguf:
        return
    old_endpoint = PerceptionConfig.from_api_config(previous)
    new_endpoint = PerceptionConfig.from_api_config(updated)
    if old_endpoint.base_url != new_endpoint.base_url or old_endpoint.model == new_endpoint.model:
        return
    manager = get_perception_server_manager()
    status = manager.status(explicit_python_path=updated.perception_python_path)
    if status["managed"] and status["baseUrl"] == new_endpoint.base_url and status["model"] != new_endpoint.model:
        manager.start(base_url=new_endpoint.base_url, model=new_endpoint.model, python_path=updated.perception_python_path)


def shutdown_perception_local_server() -> None:
    with _manager_lock:
        mgr = _default_manager
    if mgr is not None:
        mgr.stop(timeout=2.0)


atexit.register(shutdown_perception_local_server)
