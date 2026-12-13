"""Volcengine Doubao TTS (V3 Unidirectional / Seed-TTS / Seed-ICL / OpenAI-compatible) Cloud TTS adapter."""

from __future__ import annotations

import base64
from collections.abc import Mapping
import json
import os
from typing import Any
import uuid

import requests

from ai.tts.adapters.cloud_http import (
    MAX_CLOUD_AUDIO_BYTES,
    audio_format_extension,
    is_loopback_http_url,
    log_cloud_tts_error,
    normalize_cloud_tts_base_url,
    resolve_character_voice_from_map,
    safe_log_token,
    write_audio_bytes,
)
from ai.tts.adapters.fish_audio_wire import parse_character_reference_ids
from core.adapters import builtin_adapter
from sdk.adapters import TTSAdapter
from sdk.exception.types import AppError
from sdk.logging import get_logger

logger = get_logger(__name__)

DEFAULT_DOUBAO_TTS_BASE_URL = "https://openspeech.bytedance.com/api/v3/tts/unidirectional"
DEFAULT_DOUBAO_TTS_MODEL = "seed-tts-2.0"
DEFAULT_DOUBAO_TTS_VOICE = "zh_female_vv_uranus_bigtts"
_RESPONSE_FORMATS = ("mp3", "wav", "ogg_opus")
_SAMPLE_RATES = (24000, 32000, 16000, 48000)
_PROVIDER_LABEL = "Doubao"
_READ_CHUNK_BYTES = 65536
# Base64 inflates audio by 4/3 and each V3 packet adds JSON framing, so the raw stream may exceed the audio cap.
_MAX_RAW_STREAM_BYTES = MAX_CLOUD_AUDIO_BYTES * 2


def _audio_too_large(max_bytes: int) -> AppError:
    max_mb = max(1, max_bytes // (1024 * 1024))
    return AppError(
        "tts_audio_too_large",
        params={"provider": _PROVIDER_LABEL, "maxMb": max_mb},
        fallback_message=f"{_PROVIDER_LABEL} TTS audio exceeded the {max_mb} MB size limit.",
        http_status=502,
    )


def _iter_bounded_chunks(response: requests.Response, max_bytes: int):
    consumed = 0
    for chunk in response.iter_content(chunk_size=_READ_CHUNK_BYTES):
        if not chunk:
            continue
        consumed += len(chunk)
        if consumed > max_bytes:
            raise _audio_too_large(max_bytes)
        yield chunk


def _iter_bounded_lines(response: requests.Response, max_bytes: int):
    pending = b""
    for chunk in _iter_bounded_chunks(response, max_bytes):
        pending += chunk
        *lines, pending = pending.split(b"\n")
        yield from lines
    if pending:
        yield pending


def _format_to_extension(fmt: str) -> str:
    low = str(fmt or "mp3").strip().lower()
    if low == "ogg_opus":
        return ".ogg"
    return audio_format_extension(low)


@builtin_adapter("doubao-tts", label="Doubao TTS", order=115)
class DoubaoTtsAdapter(TTSAdapter):
    """Cloud TTS adapter for Volcengine Doubao TTS (Seed-TTS / Seed-ICL / V3 HTTP)."""

    SERVICE_NAME = "Doubao TTS"
    requires_ref_audio = False

    def __init__(
        self,
        api_key: str = "",
        app_id: str = "",
        access_key: str = "",
        base_url: str = DEFAULT_DOUBAO_TTS_BASE_URL,
        model: str = DEFAULT_DOUBAO_TTS_MODEL,
        voice: str = DEFAULT_DOUBAO_TTS_VOICE,
        character_voices: str | Mapping[str, Any] = "",
        response_format: str = "mp3",
        sample_rate: int = 24000,
        enable_voice_instruction: bool = True,
        request_timeout: float = 60.0,
        **_ignored: Any,
    ) -> None:
        self.api_key = str(
            api_key or os.environ.get("DOUBAO_TTS_API_KEY", "") or os.environ.get("VOLCENGINE_TTS_API_KEY", "")
        ).strip()
        self.app_id = str(app_id or os.environ.get("DOUBAO_TTS_APP_ID", "")).strip()
        self.access_key = str(access_key or os.environ.get("DOUBAO_TTS_ACCESS_KEY", "")).strip()
        self.base_url = normalize_cloud_tts_base_url(
            base_url,
            DEFAULT_DOUBAO_TTS_BASE_URL,
        )
        self.model = str(model or DEFAULT_DOUBAO_TTS_MODEL).strip() or DEFAULT_DOUBAO_TTS_MODEL
        self.voice = str(voice or DEFAULT_DOUBAO_TTS_VOICE).strip() or DEFAULT_DOUBAO_TTS_VOICE
        self.character_voices = parse_character_reference_ids(character_voices)
        self._override_voice = ""
        clean_fmt = str(response_format or "mp3").strip().lower()
        self.response_format = clean_fmt if clean_fmt in _RESPONSE_FORMATS else "mp3"
        try:
            sr = int(sample_rate)
        except (TypeError, ValueError):
            sr = 24000
        self.sample_rate = sr if sr in _SAMPLE_RATES else 24000
        self.enable_voice_instruction = bool(enable_voice_instruction)
        self.request_timeout = max(5.0, float(request_timeout))
        self._session = requests.Session()
        if is_loopback_http_url(self.base_url):
            self._session.trust_env = False

    @classmethod
    def get_config_schema(cls) -> dict[str, dict[str, Any]]:
        return {
            "api_key": {
                "type": "str",
                "label": "API Key",
                "labelKey": "api.tts.cloud.extra.apiKey",
                "secret": True,
                "default": "",
            },
            "model": {
                "type": "str",
                "label": "Resource ID / Model",
                "labelKey": "api.tts.cloud.extra.model",
                "default": DEFAULT_DOUBAO_TTS_MODEL,
            },
            "voice": {
                "type": "str",
                "label": "Default Speaker / Voice ID",
                "labelKey": "api.tts.cloud.extra.voice",
                "descriptionKey": "api.tts.cloud.extra.voiceDesc",
                "default": DEFAULT_DOUBAO_TTS_VOICE,
            },
            "base_url": {
                "type": "str",
                "label": "API Endpoint URL",
                "labelKey": "api.tts.cloud.extra.baseUrl",
                "default": DEFAULT_DOUBAO_TTS_BASE_URL,
            },
            "app_id": {
                "type": "str",
                "label": "App ID",
                "labelKey": "api.tts.cloud.extra.appId",
                "default": "",
            },
            "access_key": {
                "type": "str",
                "label": "Access Key",
                "labelKey": "api.tts.cloud.extra.accessKey",
                "secret": True,
                "default": "",
            },
            "reuse_llm_key": {
                "type": "bool",
                "label": "Reuse Doubao LLM API key",
                "labelKey": "api.tts.cloud.extra.reuseLlmKey",
                "default": False,
            },
            "character_voices": {
                "type": "str",
                "label": "Per-character Speaker IDs",
                "labelKey": "api.tts.cloud.extra.characterVoices",
                "descriptionKey": "api.tts.cloud.extra.characterVoicesDesc",
                "default": "",
            },
            "response_format": {
                "type": "str",
                "label": "Audio Format",
                "labelKey": "api.tts.cloud.extra.responseFormat",
                "choices": list(_RESPONSE_FORMATS),
                "default": "mp3",
            },
            "sample_rate": {
                "type": "str",
                "label": "Sample Rate",
                "labelKey": "api.tts.cloud.extra.sampleRate",
                "choices": [str(rate) for rate in _SAMPLE_RATES],
                "default": "24000",
            },
            "enable_voice_instruction": {
                "type": "bool",
                "label": "Enable Voice Style Instructions",
                "labelKey": "api.tts.cloud.extra.enableVoiceInstruction",
                "default": True,
            },
            "request_timeout": {
                "type": "float",
                "label": "Request Timeout",
                "labelKey": "api.tts.cloud.extra.requestTimeout",
                "descriptionKey": "api.tts.cloud.extra.requestTimeoutDesc",
                "default": 60.0,
                "min": 5.0,
                "max": 300.0,
                "step": 5.0,
            },
        }

    @property
    def output_audio_extension(self) -> str:
        return _format_to_extension(self.response_format)

    @property
    def supports_voice_instruction(self) -> bool:
        return self.enable_voice_instruction

    def _has_credentials(self) -> bool:
        return bool(self.api_key or (self.app_id and self.access_key))

    def stop_server(self) -> None:
        try:
            self._session.close()
        except Exception:
            pass

    def wait_until_ready(self, timeout_seconds: float | None = None) -> None:
        if not self._has_credentials() and not is_loopback_http_url(self.base_url):
            raise ValueError(
                "Doubao TTS API Key (or App ID + Access Key) is required."
            )
        return None

    def _is_openai_compat_endpoint(self) -> bool:
        low = self.base_url.rstrip("/").lower()
        return low.endswith("/v1") or low.endswith("/audio/speech")

    def _build_headers(self, resource_id: str) -> dict[str, str]:
        headers: dict[str, str] = {
            "Content-Type": "application/json",
            "X-Api-Resource-Id": resource_id,
            "X-Api-Request-Id": str(uuid.uuid4()),
        }
        if self.api_key:
            headers["X-Api-Key"] = self.api_key
            if self._is_openai_compat_endpoint():
                headers["Authorization"] = f"Bearer {self.api_key}"
        if self.app_id:
            headers["X-Api-App-Id"] = self.app_id
        if self.access_key and not self.api_key:
            headers["X-Api-Access-Key"] = self.access_key
        return headers

    def _extract_audio_bytes(self, response: requests.Response) -> bytes:
        """Read the audio body, capping both raw and decoded bytes at the shared cloud-TTS limit."""
        content_type = str(response.headers.get("Content-Type") or "").lower()
        if content_type.startswith("audio/") or "octet-stream" in content_type:
            return b"".join(_iter_bounded_chunks(response, MAX_CLOUD_AUDIO_BYTES))

        chunks: list[bytes] = []
        decoded_bytes = 0
        last_error_code: Any = None
        for raw_line in _iter_bounded_lines(response, _MAX_RAW_STREAM_BYTES):
            line = raw_line.decode("utf-8", errors="replace").strip()
            if not line:
                continue
            if line.startswith("data:"):
                line = line[5:].strip()
            if not line or line == "[DONE]":
                continue
            try:
                packet = json.loads(line)
            except json.JSONDecodeError:
                continue
            if not isinstance(packet, dict):
                continue
            data_b64 = packet.get("data")
            if isinstance(data_b64, str) and data_b64:
                try:
                    decoded = base64.b64decode(data_b64)
                except Exception:
                    decoded = b""
                decoded_bytes += len(decoded)
                if decoded_bytes > MAX_CLOUD_AUDIO_BYTES:
                    raise _audio_too_large(MAX_CLOUD_AUDIO_BYTES)
                if decoded:
                    chunks.append(decoded)
            code = packet.get("code")
            if code == 20000000:
                break
            if code not in (None, 0, 3000) and not data_b64:
                last_error_code = code

        if chunks:
            return b"".join(chunks)
        if last_error_code is not None:
            # Only the numeric code is logged: provider messages can echo the requested dialogue.
            log_cloud_tts_error(
                _PROVIDER_LABEL,
                event="tts.cloud.stream_error",
                provider_code=safe_log_token(last_error_code),
                status_code=response.status_code,
            )
        return b""

    def generate_speech(
        self,
        text: str,
        file_path: str | None = None,
        **kwargs: Any,
    ) -> str | None:
        clean_text = str(text or "").strip()
        if not clean_text:
            return None
        if not self._has_credentials() and not is_loopback_http_url(self.base_url):
            logger.warning("Doubao TTS API key is empty.")
            return None

        active_voice = resolve_character_voice_from_map(
            kwargs,
            override_voice=self._override_voice,
            character_voices=self.character_voices,
            default_voice=self.voice,
        )
        resource_id = str(kwargs.get("model") or self.model).strip() or self.model
        if active_voice.startswith("S_") and resource_id.lower().startswith("seed-tts"):
            resource_id = "seed-icl-2.0"
        headers = self._build_headers(resource_id)

        speed_factor = 1.0
        raw_speed = kwargs.get("speed_factor")
        if raw_speed is not None and raw_speed != "":
            try:
                speed_factor = max(0.5, min(2.0, float(raw_speed)))
            except (TypeError, ValueError):
                speed_factor = 1.0

        instruct = (
            str(kwargs.get("voice_instruct") or "").strip()
            if self.supports_voice_instruction
            else ""
        )

        if self._is_openai_compat_endpoint():
            endpoint = (
                self.base_url
                if self.base_url.rstrip("/").lower().endswith("/audio/speech")
                else f"{self.base_url.rstrip('/')}/audio/speech"
            )
            payload: dict[str, Any] = {
                "model": resource_id,
                "input": clean_text,
                "voice": active_voice,
                "response_format": "opus" if self.response_format == "ogg_opus" else self.response_format,
                "speed": speed_factor,
            }
            if instruct:
                payload["instructions"] = instruct
        else:
            endpoint = self.base_url
            speech_rate = max(-50, min(100, int(round((speed_factor - 1.0) * 100))))
            additions: dict[str, Any] = {"disable_markdown_filter": True}
            if instruct:
                additions["context_texts"] = [instruct]
            payload = {
                "user": {"uid": "shinsekai"},
                "req_params": {
                    "text": clean_text,
                    "speaker": active_voice,
                    "audio_params": {
                        "format": self.response_format,
                        "sample_rate": self.sample_rate,
                        "speech_rate": speech_rate,
                    },
                    "additions": json.dumps(additions, ensure_ascii=False),
                },
            }

        try:
            with self._session.post(
                endpoint,
                headers=headers,
                json=payload,
                timeout=self.request_timeout,
                stream=True,
            ) as response:
                if response.status_code != 200:
                    log_cloud_tts_error(_PROVIDER_LABEL, response)
                    return None
                audio_bytes = self._extract_audio_bytes(response)

            if not audio_bytes:
                logger.warning("Doubao TTS returned empty audio payload.")
                return None

            return write_audio_bytes(
                audio_bytes,
                file_path,
                default_name=f"temp_doubao_tts{self.output_audio_extension}",
                require_riff=(self.response_format == "wav"),
            )
        except AppError as exc:
            logger.warning("Doubao TTS failed (%s)", exc.error_code)
            return None
        except Exception as exc:
            # The exception type is enough to diagnose; its text may carry provider-echoed content.
            logger.warning("Doubao TTS failed (%s)", type(exc).__name__)
            return None

    def switch_model(self, model_info: dict[str, Any] | None) -> None:
        if not isinstance(model_info, dict):
            return
        if "model" in model_info:
            next_model = str(model_info.get("model") or "").strip()
            if next_model:
                self.model = next_model
        if "voice" in model_info:
            self._override_voice = str(model_info.get("voice") or "").strip()
        elif "character_name" in model_info:
            char_name = str(model_info.get("character_name") or "").strip()
            self._override_voice = self.character_voices.get(char_name, "")


DoubaoSeedTtsAdapter = DoubaoTtsAdapter
