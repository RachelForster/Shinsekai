"""Pure Cloud Fish Audio S2 Pro TTS adapter (no local server or GGUF dependencies)."""

from __future__ import annotations

from collections.abc import Mapping
import os
from pathlib import Path
from typing import Any

import requests

from ai.tts.adapters.cloud_http import (
    MAX_REF_AUDIO_BYTES,
    post_tts_audio,
    safe_log_token,
    write_audio_bytes,
)
from ai.tts.adapters.fish_audio_wire import (
    DEFAULT_FISH_AUDIO_MODEL,
    DEFAULT_FISH_AUDIO_URL,
    normalize_prosody_speed,
    pack_msgpack,
    parse_character_reference_ids,
    resolve_fish_audio_endpoints,
)
from core.adapters import builtin_adapter
from sdk.adapters import TTSAdapter
from sdk.exception.types import AppError
from sdk.logging import get_logger

logger = get_logger(__name__)


@builtin_adapter("fish-audio-cloud", label="Fish Audio Cloud", order=150)
class FishAudioCloudAdapter(TTSAdapter):
    """Cloud TTS adapter for ``https://api.fish.audio`` and hosted Fish Audio HTTP APIs."""

    SERVICE_NAME = "Fish Audio Cloud"
    requires_ref_audio = False

    def __init__(
        self,
        api_key: str = "",
        base_url: str = DEFAULT_FISH_AUDIO_URL,
        model: str = DEFAULT_FISH_AUDIO_MODEL,
        reference_id: str = "",
        character_reference_ids: str | Mapping[str, Any] = "",
        enable_inline_tags: bool = True,
        latency: str = "normal",
        chunk_length: int = 200,
        temperature: float = 0.7,
        top_p: float = 0.7,
        repetition_penalty: float | None = None,
        normalize: bool = True,
        request_timeout: float = 120.0,
        **_ignored: Any,
    ) -> None:
        self.api_key = str(api_key or os.environ.get("FISH_API_KEY", "")).strip()
        effective_url = str(base_url or DEFAULT_FISH_AUDIO_URL).strip() or DEFAULT_FISH_AUDIO_URL
        self.base_url, self._tts_endpoint, _health = resolve_fish_audio_endpoints(effective_url)
        self.model = str(model or DEFAULT_FISH_AUDIO_MODEL).strip() or DEFAULT_FISH_AUDIO_MODEL
        self.reference_id = str(reference_id or "").strip()
        self.character_reference_ids = parse_character_reference_ids(character_reference_ids)
        self._override_reference_id = ""
        self.enable_inline_tags = bool(enable_inline_tags)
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
        self.request_timeout = max(5.0, float(request_timeout))
        self._ref_audio_cache: dict[tuple[str, int, int], bytes] = {}
        self._session = requests.Session()

    @classmethod
    def get_config_schema(cls) -> dict[str, dict[str, Any]]:
        p = "ops.api.tts.fishAudio.extra"
        return {
            "api_key": {
                "type": "str",
                "label": "Fish Audio API Key",
                "labelKey": f"{p}.apiKey",
                "secret": True,
                "default": "",
            },
            "model": {
                "type": "str",
                "label": "Fish Audio Model",
                "labelKey": f"{p}.model",
                "descriptionKey": f"{p}.modelDesc",
                "default": DEFAULT_FISH_AUDIO_MODEL,
            },
            "reference_id": {
                "type": "str",
                "label": "Default Reference Voice ID",
                "labelKey": f"{p}.referenceId",
                "descriptionKey": f"{p}.referenceIdDesc",
                "default": "",
            },
            "base_url": {
                "type": "str",
                "label": "API Base URL",
                "labelKey": "api.tts.cloud.extra.baseUrl",
                "default": DEFAULT_FISH_AUDIO_URL,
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
        }

    @property
    def output_audio_extension(self) -> str:
        return ".wav"

    @property
    def supports_inline_voice_tags(self) -> bool:
        return self.enable_inline_tags

    def stop_server(self) -> None:
        try:
            self._session.close()
        except Exception:
            pass

    def wait_until_ready(self, timeout_seconds: float | None = None) -> None:
        if not self.api_key:
            raise ValueError("Fish Audio API key is required.")
        return None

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

    def _read_ref_audio(self, path: Path) -> bytes | None:
        resolved = path.expanduser().resolve()
        stat = resolved.stat()
        if stat.st_size <= 0 or stat.st_size > MAX_REF_AUDIO_BYTES:
            return None
        key = (resolved.as_posix(), int(stat.st_mtime_ns), int(stat.st_size))
        cached = self._ref_audio_cache.get(key)
        if cached is not None:
            return cached
        data = resolved.read_bytes()
        if len(self._ref_audio_cache) >= 16:
            self._ref_audio_cache.pop(next(iter(self._ref_audio_cache)), None)
        self._ref_audio_cache[key] = data
        return data

    def _resolve_ref_audio_bytes(self, ref_audio_path: Any) -> tuple[bool, bytes | None]:
        raw = str(ref_audio_path or "").strip()
        if not raw:
            return True, None
        ref_file = Path(raw).expanduser()
        if not ref_file.is_file():
            logger.error("Fish Audio reference audio not found: %s", raw)
            return False, None
        return True, self._read_ref_audio(ref_file)

    def generate_speech(
        self,
        text: str,
        file_path: str | None = None,
        **kwargs: Any,
    ) -> str | None:
        clean_text = str(text or "").strip()
        if not clean_text:
            return None
        if not self.api_key:
            logger.warning("Fish Audio Cloud API key is empty.")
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

        headers = {"Authorization": f"Bearer {self.api_key}"}
        if self.model:
            headers["model"] = self.model

        try:
            if "references" in payload:
                headers["Content-Type"] = "application/msgpack"
                audio_bytes = post_tts_audio(
                    self._tts_endpoint,
                    provider=self.SERVICE_NAME,
                    headers=headers,
                    timeout=self.request_timeout,
                    data=pack_msgpack(payload),
                    session=self._session,
                )
            else:
                headers["Content-Type"] = "application/json"
                audio_bytes = post_tts_audio(
                    self._tts_endpoint,
                    provider=self.SERVICE_NAME,
                    headers=headers,
                    timeout=self.request_timeout,
                    json_payload=payload,
                    session=self._session,
                )
            return write_audio_bytes(
                audio_bytes,
                file_path,
                default_name="temp_fish_audio_cloud.wav",
                require_riff=True,
            )
        except AppError as exc:
            logger.warning(
                "Fish Audio Cloud TTS failed (%s)",
                safe_log_token(exc.error_code) or "error",
            )
            return None
        except Exception as exc:
            logger.warning("Fish Audio Cloud TTS failed (%s)", type(exc).__name__)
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
