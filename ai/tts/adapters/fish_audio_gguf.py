"""Local llama.cpp GGUF TTS adapter for Fish Audio S2 Pro."""

from __future__ import annotations

from collections import deque
import os
from pathlib import Path
import subprocess
import threading
import time
from typing import Any

import requests

from ai.tts.adapters.fish_audio_llama import (
    DEFAULT_FISH_AUDIO_LLAMA_URL,
    FishAudioLlamaPoisonedError,
    prepare_fish_audio_llama_launch,
    request_fish_audio_llama_speech,
    resolve_fish_audio_llama_endpoints,
    sanitize_fish_audio_llama_ref_wav,
)
from ai.tts.adapters.local_http import LocalHttpTTSAdapter, is_local_server_url
from ai.tts.server_process import stop_server_process
from core.adapters import builtin_adapter
from sdk.logging import get_logger

logger = get_logger(__name__)


@builtin_adapter("fish-audio-gguf", label="Fish Audio S2 Pro (Local GGUF)", order=45)
class FishAudioGgufAdapter(LocalHttpTTSAdapter):
    """Local llama.cpp GGUF TTS adapter for Fish Audio S2 Pro."""

    SERVICE_NAME = "Fish Audio S2 Pro (GGUF)"
    STARTUP_TIMEOUT_SECONDS = 300.0
    STARTUP_POLL_INTERVAL_SECONDS = 0.5
    requires_ref_audio = False

    def __init__(
        self,
        tts_server_url: str = DEFAULT_FISH_AUDIO_LLAMA_URL,
        gpt_sovits_work_path: str | None = None,
        tts_work_path: str | None = None,
        *,
        base_url: str = "",
        enable_inline_tags: bool = True,
        model_path: str = "",
        mmproj_path: str = "",
        llama_server_path: str = "",
        n_gpu_layers: int = 99,
        ctx_size: int = 4096,
        threads: int = 0,
        request_timeout: float = 180.0,
        extra_args: str = "",
        project_root: str | os.PathLike[str] | None = None,
        **_ignored: Any,
    ) -> None:
        raw_url = str(base_url or tts_server_url or DEFAULT_FISH_AUDIO_LLAMA_URL).strip()
        base_root, self._tts_endpoint, self._health_endpoint = resolve_fish_audio_llama_endpoints(
            raw_url or DEFAULT_FISH_AUDIO_LLAMA_URL
        )
        self.tts_server_url = self._init_http_runtime(base_root)
        self.work_path = str(tts_work_path or gpt_sovits_work_path or "").strip() or None
        self.enable_inline_tags = bool(enable_inline_tags)
        self.model_path = str(model_path or "").strip()
        self.mmproj_path = str(mmproj_path or "").strip()
        self.llama_server_path = str(llama_server_path or "").strip()
        self.n_gpu_layers = int(n_gpu_layers)
        self.ctx_size = max(512, int(ctx_size))
        self.threads = max(0, int(threads))
        self.request_timeout = max(5.0, float(request_timeout))
        self.extra_args = str(extra_args or "").strip()
        self.project_root = project_root
        self._logs: deque[str] = deque(maxlen=40)
        self._ref_audio_cache: dict[tuple[str, int, int], bytes] = {}
        self._start_server_process()

    @classmethod
    def get_config_schema(cls) -> dict[str, dict[str, Any]]:
        p = "ops.api.tts.fishAudio.extra"
        return {
            "enable_inline_tags": {
                "type": "bool",
                "label": "Enable Inline Voice Tags",
                "labelKey": f"{p}.enableInlineTags",
                "descriptionKey": f"{p}.enableInlineTagsDesc",
                "default": True,
            },
            "model_path": {
                "type": "str",
                "label": "Backbone GGUF Model Path (optional)",
                "labelKey": f"{p}.modelPath",
                "default": "",
            },
            "mmproj_path": {
                "type": "str",
                "label": "Multimodal mmproj GGUF Path (optional)",
                "labelKey": f"{p}.mmprojPath",
                "default": "",
            },
            "llama_server_path": {
                "type": "str",
                "label": "llama-server Executable Path (optional)",
                "labelKey": f"{p}.llamaServerPath",
                "default": "",
            },
            "n_gpu_layers": {
                "type": "int",
                "label": "GPU Offload Layers (-ngl)",
                "labelKey": f"{p}.nGpuLayers",
                "default": 99,
                "min": 0,
                "max": 200,
            },
            "ctx_size": {
                "type": "int",
                "label": "Context Window Size (--ctx-size)",
                "labelKey": f"{p}.ctxSize",
                "default": 4096,
                "min": 512,
                "max": 32768,
            },
            "threads": {
                "type": "int",
                "label": "CPU Threads (0 = auto)",
                "labelKey": f"{p}.threads",
                "default": 0,
                "min": 0,
                "max": 128,
            },
            "request_timeout": {
                "type": "float",
                "label": "Request Timeout",
                "labelKey": f"{p}.requestTimeout",
                "descriptionKey": f"{p}.requestTimeoutDesc",
                "default": 180.0,
                "min": 5.0,
                "max": 600.0,
                "step": 5.0,
            },
            "extra_args": {
                "type": "str",
                "label": "Extra Local Server Arguments",
                "labelKey": f"{p}.extraArgs",
                "default": "",
            },
        }

    @property
    def supports_inline_voice_tags(self) -> bool:
        return self.enable_inline_tags

    @property
    def owns_server_process(self) -> bool:
        return self._server_process is not None

    def _is_local_server_url(self) -> bool:
        return is_local_server_url(self.tts_server_url)

    def _server_is_reachable(self) -> bool:
        try:
            response = self._session.get(self._health_endpoint, timeout=2.0)
            return response.status_code == 200
        except requests.RequestException:
            return False

    def _drain_logs(self, proc: subprocess.Popen[str]) -> None:
        stream = proc.stdout
        if stream is None:
            return
        try:
            for raw in stream:
                line = raw.rstrip("\r\n")
                if line:
                    self._logs.append(line)
        except Exception:
            pass

    def _spawn_llama_server(self) -> None:
        cmd, cwd = prepare_fish_audio_llama_launch(
            work_path=self.work_path,
            model_path=self.model_path,
            mmproj_path=self.mmproj_path,
            llama_server_path=self.llama_server_path,
            server_url=self.tts_server_url,
            n_gpu_layers=self.n_gpu_layers,
            ctx_size=self.ctx_size,
            threads=self.threads,
            extra_args=self.extra_args,
            project_root=self.project_root,
        )
        popen_kwargs: dict[str, Any] = {
            "stdin": subprocess.DEVNULL,
            "stdout": subprocess.PIPE,
            "stderr": subprocess.STDOUT,
            "text": True,
            "encoding": "utf-8",
            "errors": "replace",
            "bufsize": 1,
            "cwd": str(cwd),
        }
        if os.name == "nt":
            popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        proc = subprocess.Popen(cmd, **popen_kwargs)
        self._server_process = proc
        threading.Thread(
            target=self._drain_logs,
            args=(proc,),
            name="fish-audio-gguf-logs",
            daemon=True,
        ).start()

    def _start_server_process(self) -> None:
        if not self._is_local_server_url() or self._server_is_reachable():
            return
        self._spawn_llama_server()

    def _read_sanitized_ref_audio(self, ref_audio_path: Any) -> tuple[bool, bytes | None]:
        raw = str(ref_audio_path or "").strip()
        if not raw:
            return True, None
        ref_file = Path(raw).expanduser()
        if not ref_file.is_file():
            logger.error("Fish Audio GGUF reference audio not found: %s", raw)
            return False, None
        resolved = ref_file.resolve()
        stat = resolved.stat()
        key = (resolved.as_posix(), int(stat.st_mtime_ns), int(stat.st_size))
        cached = self._ref_audio_cache.get(key)
        if cached is not None:
            return True, cached
        data = sanitize_fish_audio_llama_ref_wav(resolved.read_bytes())
        if len(self._ref_audio_cache) >= 16:
            self._ref_audio_cache.pop(next(iter(self._ref_audio_cache)), None)
        self._ref_audio_cache[key] = data
        return True, data

    def generate_speech(
        self,
        text: str,
        file_path: str | None = None,
        **kwargs: Any,
    ) -> str | None:
        clean_text = str(text or "").strip()
        if not clean_text:
            return None
        voice_instruct = str(kwargs.get("voice_instruct") or "").strip().strip("[]").strip()
        if voice_instruct and not clean_text.startswith("["):
            clean_text = f"[{voice_instruct}] {clean_text}"

        ref_ok, ref_bytes = self._read_sanitized_ref_audio(kwargs.get("ref_audio_path"))
        if not ref_ok:
            return None

        headers = {"Content-Type": "application/json"}
        try:
            return request_fish_audio_llama_speech(
                self._session,
                self._tts_endpoint,
                headers,
                text=clean_text,
                ref_audio_bytes=ref_bytes,
                prompt_text=str(kwargs.get("prompt_text") or ""),
                file_path=file_path,
                timeout=self.request_timeout,
            )
        except FishAudioLlamaPoisonedError as exc:
            logger.warning(
                "Fish Audio GGUF llama-server returned poisoned audio (%s); %s",
                exc,
                "restarting managed server" if self.owns_server_process else "external server needs restart",
            )
            if self.owns_server_process:
                proc, self._server_process = self._server_process, None
                stop_server_process(proc)
                try:
                    self._spawn_llama_server()
                    self.wait_until_ready()
                except Exception as restart_exc:
                    logger.error("Failed to restart Fish Audio GGUF server: %s", restart_exc)
            return None
        except Exception as exc:
            logger.error("Fish Audio GGUF TTS generation failed: %s", exc)
            return None

    def switch_model(self, model_info: dict[str, Any] | None) -> None:
        return None
