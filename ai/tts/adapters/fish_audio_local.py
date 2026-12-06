"""Local self-hosted ``fish-speech`` HTTP server adapter for Fish Audio S2 Pro."""

from __future__ import annotations

from collections import deque
from collections.abc import Mapping
import os
from pathlib import Path
import subprocess
import threading
import time
from typing import Any
from urllib.parse import urlparse

import requests

from ai.tts.adapters.fish_audio_llama import write_fish_audio_wav_response
from ai.tts.adapters.fish_audio_protocol import (
    DEFAULT_FISH_AUDIO_DECODER_CONFIG,
    build_fish_speech_server_cmd,
    find_fish_speech_server_script,
    resolve_local_fish_speech_launch,
)
from ai.tts.adapters.fish_audio_wire import (
    DEFAULT_FISH_AUDIO_MODEL,
    normalize_prosody_speed,
    pack_msgpack,
    parse_character_reference_ids,
    resolve_fish_audio_endpoints,
)
from ai.tts.adapters.local_http import LocalHttpTTSAdapter, is_local_server_url
from core.adapters import builtin_adapter
from core.storage.layout import StorageLayout
from sdk.logging import get_logger

logger = get_logger(__name__)

DEFAULT_FISH_AUDIO_LOCAL_URL = "http://127.0.0.1:8080"


@builtin_adapter("fish-audio-local", label="Fish Audio S2 Pro (Local Server)", order=48)
class FishAudioLocalAdapter(LocalHttpTTSAdapter):
    """Adapter for a locally hosted ``fish-speech`` ``tools/api_server.py`` instance."""

    SERVICE_NAME = "Fish Audio S2 Pro (Local)"
    STARTUP_TIMEOUT_SECONDS = 300.0
    STARTUP_POLL_INTERVAL_SECONDS = 0.5
    requires_ref_audio = False

    def __init__(
        self,
        tts_server_url: str = DEFAULT_FISH_AUDIO_LOCAL_URL,
        gpt_sovits_work_path: str | None = None,
        fish_speech_dir: str = "",
        *,
        base_url: str = "",
        api_key: str = "",
        model: str = DEFAULT_FISH_AUDIO_MODEL,
        reference_id: str = "",
        character_reference_ids: str | Mapping[str, Any] = "",
        latency: str = "normal",
        chunk_length: int = 200,
        temperature: float = 0.7,
        top_p: float = 0.7,
        repetition_penalty: float | None = None,
        normalize: bool = True,
        enable_inline_tags: bool = True,
        request_timeout: float = 120.0,
        llama_checkpoint_path: str = "",
        decoder_checkpoint_path: str = "",
        decoder_config_name: str = DEFAULT_FISH_AUDIO_DECODER_CONFIG,
        python_path: str = "",
        compile_model: bool = False,
        half_precision: bool = False,
        extra_args: str = "",
        project_root: str | os.PathLike[str] | None = None,
        **_ignored: Any,
    ) -> None:
        raw_url = str(base_url or tts_server_url or DEFAULT_FISH_AUDIO_LOCAL_URL).strip()
        host = (urlparse(raw_url).hostname or "").strip().lower()
        if host == "api.fish.audio" or host.endswith(".fish.audio"):
            raw_url = DEFAULT_FISH_AUDIO_LOCAL_URL
        base_root, self._tts_endpoint, self._health_endpoint = resolve_fish_audio_endpoints(
            raw_url or DEFAULT_FISH_AUDIO_LOCAL_URL
        )
        self.tts_server_url = self._init_http_runtime(base_root)
        self.api_key = str(api_key or "").strip()
        self.model = str(model or DEFAULT_FISH_AUDIO_MODEL).strip() or DEFAULT_FISH_AUDIO_MODEL
        self.reference_id = str(reference_id or "").strip()
        self.character_reference_ids = parse_character_reference_ids(character_reference_ids)
        self._override_reference_id = ""
        clean_latency = str(latency or "normal").strip().lower()
        self.latency = "balanced" if clean_latency == "balanced" else "normal"
        self.chunk_length = max(100, min(300, int(chunk_length)))
        self.temperature = max(0.1, min(1.0, float(temperature)))
        self.top_p = max(0.1, min(1.0, float(top_p)))
        self.repetition_penalty = (
            None
            if repetition_penalty is None or repetition_penalty == ""
            else max(0.9, min(2.0, float(repetition_penalty)))
        )
        self.normalize = bool(normalize)
        self.enable_inline_tags = bool(enable_inline_tags)
        self.request_timeout = max(5.0, float(request_timeout))
        self.work_path = str(fish_speech_dir or gpt_sovits_work_path or "").strip() or None
        self.llama_checkpoint_path = str(llama_checkpoint_path or "").strip()
        self.decoder_checkpoint_path = str(decoder_checkpoint_path or "").strip()
        self.decoder_config_name = (
            str(decoder_config_name or DEFAULT_FISH_AUDIO_DECODER_CONFIG).strip()
            or DEFAULT_FISH_AUDIO_DECODER_CONFIG
        )
        self.python_path = str(python_path or "").strip()
        self.compile_model = bool(compile_model)
        self.half_precision = bool(half_precision)
        self.extra_args = str(extra_args or "").strip()
        self.project_root = project_root
        self._logs: deque[str] = deque(maxlen=40)
        self._ref_audio_cache: dict[tuple[str, int, int], bytes] = {}
        self._start_server_process()

    @classmethod
    def get_config_schema(cls) -> dict[str, dict[str, Any]]:
        p = "ops.api.tts.fishAudio.extra"
        lp = "ops.api.tts.fishAudioLocal.extra"
        return {
            "reference_id": {
                "type": "str",
                "label": "Default Reference Voice ID",
                "labelKey": f"{p}.referenceId",
                "descriptionKey": f"{p}.referenceIdDesc",
                "default": "",
            },
            "character_reference_ids": {
                "type": "str",
                "label": "Per-character Reference IDs",
                "labelKey": f"{p}.characterReferenceIds",
                "descriptionKey": f"{p}.characterReferenceIdsDesc",
                "default": "",
            },
            "enable_inline_tags": {
                "type": "bool",
                "label": "Enable Inline Voice Tags",
                "labelKey": f"{p}.enableInlineTags",
                "descriptionKey": f"{p}.enableInlineTagsDesc",
                "default": True,
            },
            "llama_checkpoint_path": {
                "type": "str",
                "label": "Local S2 Pro Checkpoint Dir (optional)",
                "labelKey": f"{p}.llamaCheckpointPath",
                "default": "",
            },
            "decoder_checkpoint_path": {
                "type": "str",
                "label": "Local Codec Checkpoint (optional)",
                "labelKey": f"{p}.decoderCheckpointPath",
                "default": "",
            },
            "python_path": {
                "type": "str",
                "label": "Local Python Executable (optional)",
                "labelKey": f"{p}.pythonPath",
                "default": "",
            },
            "compile_model": {
                "type": "bool",
                "label": "Enable torch.compile (--compile)",
                "labelKey": f"{lp}.compileModel",
                "default": False,
            },
            "half_precision": {
                "type": "bool",
                "label": "Use Half Precision (--half)",
                "labelKey": f"{lp}.halfPrecision",
                "default": False,
            },
            "latency": {
                "type": "str",
                "label": "Latency Mode",
                "labelKey": f"{p}.latency",
                "descriptionKey": f"{p}.latencyDesc",
                "choices": ["normal", "balanced"],
                "default": "normal",
            },
            "chunk_length": {
                "type": "int",
                "label": "Chunk Length",
                "labelKey": f"{p}.chunkLength",
                "descriptionKey": f"{p}.chunkLengthDesc",
                "default": 200,
                "min": 100,
                "max": 300,
                "step": 10,
            },
            "temperature": {
                "type": "float",
                "label": "Temperature",
                "labelKey": f"{p}.temperature",
                "descriptionKey": f"{p}.temperatureDesc",
                "default": 0.7,
                "min": 0.1,
                "max": 1.0,
                "step": 0.05,
            },
            "top_p": {
                "type": "float",
                "label": "Top-P",
                "labelKey": f"{p}.topP",
                "descriptionKey": f"{p}.topPDesc",
                "default": 0.7,
                "min": 0.1,
                "max": 1.0,
                "step": 0.05,
            },
            "normalize": {
                "type": "bool",
                "label": "Normalize Text",
                "labelKey": f"{p}.normalize",
                "descriptionKey": f"{p}.normalizeDesc",
                "default": True,
            },
            "request_timeout": {
                "type": "float",
                "label": "Request Timeout",
                "labelKey": f"{p}.requestTimeout",
                "descriptionKey": f"{p}.requestTimeoutDesc",
                "default": 120.0,
                "min": 5.0,
                "max": 600.0,
                "step": 5.0,
            },
            "extra_args": {
                "type": "str",
                "label": "Extra Local api_server.py Arguments",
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

    def _auth_headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.api_key}"} if self.api_key else {}

    def _server_is_reachable(self) -> bool:
        try:
            response = self._session.get(
                self._health_endpoint,
                headers=self._auth_headers(),
                timeout=2.0,
            )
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

    def _start_server_process(self) -> None:
        if not self._is_local_server_url() or self._server_is_reachable():
            return
        if not self.work_path:
            default_dir = StorageLayout.from_env(self.project_root).model_dir("fish-audio-s2-pro")
            if find_fish_speech_server_script(default_dir) is None:
                raise RuntimeError(
                    f"Local Fish Audio S2 Pro server is not reachable at {self.tts_server_url}; "
                    "start tools/api_server.py manually or configure the fish-speech directory."
                )

        python_exe, api_script, llama_ckpt, decoder_ckpt, work_dir = (
            resolve_local_fish_speech_launch(
                work_path=self.work_path,
                llama_checkpoint_path=self.llama_checkpoint_path,
                decoder_checkpoint_path=self.decoder_checkpoint_path,
                python_path=self.python_path,
                project_root=self.project_root,
            )
        )
        cmd = build_fish_speech_server_cmd(
            python_exe=python_exe,
            api_script=api_script,
            server_url=self.tts_server_url,
            llama_ckpt=llama_ckpt,
            decoder_ckpt=decoder_ckpt,
            decoder_config_name=self.decoder_config_name,
            compile_model=self.compile_model,
            half_precision=self.half_precision,
            api_key=self.api_key,
            extra_args=self.extra_args,
        )
        popen_kwargs: dict[str, Any] = {
            "stdin": subprocess.DEVNULL,
            "stdout": subprocess.PIPE,
            "stderr": subprocess.STDOUT,
            "text": True,
            "encoding": "utf-8",
            "errors": "replace",
            "bufsize": 1,
            "cwd": str(work_dir),
        }
        if os.name == "nt":
            popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        proc = subprocess.Popen(cmd, **popen_kwargs)
        self._server_process = proc
        threading.Thread(
            target=self._drain_logs,
            args=(proc,),
            name="fish-audio-local-logs",
            daemon=True,
        ).start()

    def _resolve_reference_id(self, kwargs: Mapping[str, Any]) -> str:
        explicit = str(kwargs.get("reference_id") or kwargs.get("voice") or "").strip()
        if explicit:
            return explicit
        if self._override_reference_id:
            return self._override_reference_id
        char_name = str(kwargs.get("character_name") or "").strip()
        if char_name and char_name in self.character_reference_ids:
            return self.character_reference_ids[char_name]
        return self.reference_id

    def _resolve_ref_audio_bytes(self, ref_audio_path: Any) -> tuple[bool, bytes | None]:
        raw = str(ref_audio_path or "").strip()
        if not raw:
            return True, None
        ref_file = Path(raw).expanduser()
        if not ref_file.is_file():
            logger.error("Fish Audio local reference audio not found: %s", raw)
            return False, None
        resolved = ref_file.resolve()
        stat = resolved.stat()
        key = (resolved.as_posix(), int(stat.st_mtime_ns), int(stat.st_size))
        cached = self._ref_audio_cache.get(key)
        if cached is not None:
            return True, cached
        data = resolved.read_bytes()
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

        active_ref_id = self._resolve_reference_id(kwargs)
        references: list[dict[str, Any]] | None = None
        if not active_ref_id:
            ref_ok, ref_bytes = self._resolve_ref_audio_bytes(kwargs.get("ref_audio_path"))
            if not ref_ok:
                return None
            if ref_bytes is not None:
                references = [
                    {"audio": ref_bytes, "text": str(kwargs.get("prompt_text") or "").strip()}
                ]

        payload: dict[str, Any] = {
            "text": clean_text,
            "format": "wav",
            "chunk_length": self.chunk_length,
            "normalize": self.normalize,
            "latency": self.latency,
            "temperature": self.temperature,
            "top_p": self.top_p,
        }
        if self.repetition_penalty is not None:
            payload["repetition_penalty"] = self.repetition_penalty

        speed = normalize_prosody_speed(kwargs.get("speed_factor"))
        if speed is not None:
            payload["prosody"] = {"speed": speed}

        if active_ref_id:
            payload["reference_id"] = active_ref_id
        elif references is not None:
            payload["references"] = references

        headers = self._auth_headers()
        if self.model:
            headers["model"] = self.model

        try:
            if "references" in payload:
                headers["Content-Type"] = "application/msgpack"
                post_kwargs: dict[str, Any] = {"data": pack_msgpack(payload)}
            else:
                headers["Content-Type"] = "application/json"
                post_kwargs = {"json": payload}
            response = self._session.post(
                self._tts_endpoint,
                headers=headers,
                timeout=self.request_timeout,
                **post_kwargs,
            )
            return write_fish_audio_wav_response(response, file_path)
        except Exception as exc:
            logger.error("Fish Audio local TTS generation failed: %s", exc)
            return None

    def switch_model(self, model_info: dict[str, Any] | None) -> None:
        if not isinstance(model_info, dict):
            return
        if "model" in model_info:
            next_model = str(model_info.get("model") or "").strip()
            if next_model:
                self.model = next_model
        if "reference_id" in model_info:
            self._override_reference_id = str(model_info.get("reference_id") or "").strip()
        elif "voice" in model_info:
            self._override_reference_id = str(model_info.get("voice") or "").strip()
        elif "character_name" in model_info:
            char_name = str(model_info.get("character_name") or "").strip()
            self._override_reference_id = self.character_reference_ids.get(char_name, "")
