"""Volcengine Doubao TTS adapter (V3 unidirectional HTTP, single API key)."""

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
    log_cloud_tts_error,
    normalize_cloud_tts_base_url,
    post_tts_audio,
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
_ICL_RESOURCE_ID = "seed-icl-2.0"
_RESPONSE_FORMATS = ("mp3", "wav", "ogg_opus")
_SAMPLE_RATES = (24000, 32000, 16000, 48000)
_PROVIDER_LABEL = "Doubao"
_STREAM_DONE_CODE = 20000000
# Base64 inflates audio by 4/3 and each V3 packet adds JSON framing, so the raw stream may exceed the audio cap.
_MAX_RAW_STREAM_BYTES = MAX_CLOUD_AUDIO_BYTES * 2


def _audio_too_large() -> AppError:
    max_mb = max(1, MAX_CLOUD_AUDIO_BYTES // (1024 * 1024))
    return AppError(
        "tts_audio_too_large",
        params={"provider": _PROVIDER_LABEL, "maxMb": max_mb},
        fallback_message=f"{_PROVIDER_LABEL} TTS audio exceeded the {max_mb} MB size limit.",
        http_status=502,
    )


def _decode_v3_body(raw: bytes) -> tuple[bytes, Any]:
    """Return ``(audio, last_error_code)`` from a V3 body: JSON-lines of base64 chunks, or plain audio."""
    if not raw.lstrip().startswith((b"{", b"data:")):
        if len(raw) > MAX_CLOUD_AUDIO_BYTES:
            raise _audio_too_large()
        return raw, None
    chunks: list[bytes] = []
    decoded_bytes = 0
    last_error_code: Any = None
    for raw_line in raw.split(b"\n"):
        line = raw_line.decode("utf-8", errors="replace").strip()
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
            except (ValueError, TypeError):
                decoded = b""
            decoded_bytes += len(decoded)
            if decoded_bytes > MAX_CLOUD_AUDIO_BYTES:
                raise _audio_too_large()
            if decoded:
                chunks.append(decoded)
        code = packet.get("code")
        if code == _STREAM_DONE_CODE:
            break
        if code not in (None, 0) and not data_b64:
            last_error_code = code
    return b"".join(chunks), last_error_code


@builtin_adapter("doubao-tts", label="Doubao TTS", order=115)
class DoubaoTtsAdapter(TTSAdapter):
    """Cloud TTS adapter for Volcengine Doubao speech synthesis (Seed-TTS / Seed-ICL, V3 HTTP)."""

    SERVICE_NAME = "Doubao TTS"
    requires_ref_audio = False

    def __init__(
        self,
        api_key: str = "",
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
        self.api_key = str(api_key or os.environ.get("DOUBAO_TTS_API_KEY", "")).strip()
        self.base_url = normalize_cloud_tts_base_url(base_url, DEFAULT_DOUBAO_TTS_BASE_URL)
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
        if self.response_format == "ogg_opus":
            return ".ogg"
        return audio_format_extension(self.response_format)

    @property
    def supports_voice_instruction(self) -> bool:
        return self.enable_voice_instruction

    def stop_server(self) -> None:
        try:
            self._session.close()
        except Exception:
            pass

    def wait_until_ready(self, timeout_seconds: float | None = None) -> None:
        if not self.api_key:
            raise ValueError("Doubao TTS API Key is required.")
        return None

    def _build_payload(self, text: str, voice: str, speed_factor: float, instruct: str) -> dict[str, Any]:
        speech_rate = max(-50, min(100, int(round((speed_factor - 1.0) * 100))))
        additions: dict[str, Any] = {"disable_markdown_filter": True}
        if instruct:
            additions["context_texts"] = [instruct]
        return {
            "user": {"uid": "shinsekai"},
            "req_params": {
                "text": text,
                "speaker": voice,
                "audio_params": {
                    "format": self.response_format,
                    "sample_rate": self.sample_rate,
                    "speech_rate": speech_rate,
                },
                "additions": json.dumps(additions, ensure_ascii=False),
            },
        }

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
            resource_id = _ICL_RESOURCE_ID

        speed_factor = 1.0
        raw_speed = kwargs.get("speed_factor")
        if raw_speed is not None and raw_speed != "":
            try:
                speed_factor = max(0.5, min(2.0, float(raw_speed)))
            except (TypeError, ValueError):
                speed_factor = 1.0
        instruct = str(kwargs.get("voice_instruct") or "").strip() if self.supports_voice_instruction else ""

        headers = {
            "Content-Type": "application/json",
            "X-Api-Key": self.api_key,
            "X-Api-Resource-Id": resource_id,
            "X-Api-Request-Id": str(uuid.uuid4()),
        }
        try:
            raw = post_tts_audio(
                self.base_url,
                provider=_PROVIDER_LABEL,
                headers=headers,
                timeout=self.request_timeout,
                json_payload=self._build_payload(clean_text, active_voice, speed_factor, instruct),
                session=self._session,
                max_bytes=_MAX_RAW_STREAM_BYTES,
            )
            audio_bytes, error_code = _decode_v3_body(raw)
        except AppError as exc:
            logger.warning("Doubao TTS failed (%s)", exc.error_code)
            return None

        if not audio_bytes:
            if error_code is not None:
                # Only the numeric code is logged: provider messages can echo the requested dialogue.
                log_cloud_tts_error(
                    _PROVIDER_LABEL,
                    event="tts.cloud.stream_error",
                    provider_code=safe_log_token(error_code),
                )
            logger.warning("Doubao TTS returned empty audio payload.")
            return None
        try:
            return write_audio_bytes(
                audio_bytes,
                file_path,
                default_name=f"temp_doubao_tts{self.output_audio_extension}",
                require_riff=(self.response_format == "wav"),
            )
        except Exception as exc:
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
