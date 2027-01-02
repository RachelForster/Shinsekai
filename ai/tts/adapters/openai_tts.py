"""OpenAI and OpenAI-compatible Cloud TTS adapter."""

from __future__ import annotations

from collections.abc import Mapping
import os
from typing import Any

import requests

from ai.tts.adapters.cloud_http import (
    audio_format_extension,
    is_loopback_http_url,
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

DEFAULT_OPENAI_TTS_BASE_URL = "https://api.openai.com/v1"
DEFAULT_OPENAI_TTS_MODEL = "gpt-4o-mini-tts"
DEFAULT_OPENAI_TTS_VOICE = "alloy"
_RESPONSE_FORMATS = ("mp3", "wav", "opus", "flac")


@builtin_adapter("openai-tts", label="OpenAI Speech (Compatible)", order=110)
class OpenAITtsAdapter(TTSAdapter):
    """Cloud TTS adapter for OpenAI ``/v1/audio/speech`` and compatible servers."""

    SERVICE_NAME = "OpenAI Speech"
    requires_ref_audio = False

    def __init__(
        self,
        api_key: str = "",
        base_url: str = DEFAULT_OPENAI_TTS_BASE_URL,
        model: str = DEFAULT_OPENAI_TTS_MODEL,
        voice: str = DEFAULT_OPENAI_TTS_VOICE,
        character_voices: str | Mapping[str, Any] = "",
        response_format: str = "mp3",
        enable_voice_instruction: bool = True,
        request_timeout: float = 60.0,
        **_ignored: Any,
    ) -> None:
        self.api_key = str(api_key or os.environ.get("OPENAI_API_KEY", "")).strip()
        self.base_url = normalize_cloud_tts_base_url(
            base_url,
            DEFAULT_OPENAI_TTS_BASE_URL,
            strip_suffixes=("/audio/speech",),
        )
        self.model = str(model or DEFAULT_OPENAI_TTS_MODEL).strip() or DEFAULT_OPENAI_TTS_MODEL
        self.voice = str(voice or DEFAULT_OPENAI_TTS_VOICE).strip() or DEFAULT_OPENAI_TTS_VOICE
        self.character_voices = parse_character_reference_ids(character_voices)
        self._override_voice = ""
        clean_fmt = str(response_format or "mp3").strip().lower()
        self.response_format = clean_fmt if clean_fmt in _RESPONSE_FORMATS else "mp3"
        self.enable_voice_instruction = bool(enable_voice_instruction)
        self.request_timeout = max(5.0, float(request_timeout))
        self._session = requests.Session()
        if is_loopback_http_url(self.base_url):
            self._session.trust_env = False

    @classmethod
    def get_config_schema(cls) -> dict[str, dict[str, Any]]:
        return {
            "reuse_llm_key": {
                "type": "bool",
                "label": "Reuse matching LLM API key & URL",
                "labelKey": "api.tts.cloud.extra.reuseLlmKey",
                "default": True,
            },
            "api_key": {
                "type": "str",
                "label": "API Key",
                "labelKey": "api.tts.cloud.extra.apiKey",
                "secret": True,
                "default": "",
            },
            "model": {
                "type": "str",
                "label": "Model",
                "labelKey": "api.tts.cloud.extra.model",
                "default": DEFAULT_OPENAI_TTS_MODEL,
            },
            "voice": {
                "type": "str",
                "label": "Default Voice ID",
                "labelKey": "api.tts.cloud.extra.voice",
                "descriptionKey": "api.tts.cloud.extra.voiceDesc",
                "default": DEFAULT_OPENAI_TTS_VOICE,
            },
            "base_url": {
                "type": "str",
                "label": "API Base URL",
                "labelKey": "api.tts.cloud.extra.baseUrl",
                "default": DEFAULT_OPENAI_TTS_BASE_URL,
            },
            "character_voices": {
                "type": "str",
                "label": "Per-character Voice IDs",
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
        return audio_format_extension(self.response_format)

    @property
    def supports_voice_instruction(self) -> bool:
        return self.enable_voice_instruction and "tts-1" not in self.model.lower()

    def stop_server(self) -> None:
        try:
            self._session.close()
        except Exception:
            pass

    def wait_until_ready(self, timeout_seconds: float | None = None) -> None:
        if not self.api_key and not is_loopback_http_url(self.base_url):
            raise ValueError("OpenAI Speech API key is required.")
        return None

    def generate_speech(
        self,
        text: str,
        file_path: str | None = None,
        **kwargs: Any,
    ) -> str | None:
        clean_text = str(text or "").strip()
        if not clean_text:
            return None
        if not self.api_key and not is_loopback_http_url(self.base_url):
            logger.warning("OpenAI Speech API key is empty.")
            return None

        active_voice = resolve_character_voice_from_map(
            kwargs,
            override_voice=self._override_voice,
            character_voices=self.character_voices,
            default_voice=self.voice,
        )
        payload: dict[str, Any] = {
            "model": str(kwargs.get("model") or self.model).strip() or self.model,
            "input": clean_text,
            "voice": active_voice,
            "response_format": self.response_format,
        }
        speed = kwargs.get("speed_factor")
        if speed is not None and speed != "":
            try:
                payload["speed"] = max(0.25, min(4.0, float(speed)))
            except (TypeError, ValueError):
                pass
        if self.supports_voice_instruction:
            instruct = str(kwargs.get("voice_instruct") or "").strip()
            if instruct:
                payload["instructions"] = instruct

        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"

        try:
            audio_bytes = post_tts_audio(
                f"{self.base_url}/audio/speech",
                provider=self.SERVICE_NAME,
                headers=headers,
                timeout=self.request_timeout,
                json_payload=payload,
                session=self._session,
            )
            return write_audio_bytes(
                audio_bytes,
                file_path,
                default_name=f"temp_openai_tts{self.output_audio_extension}",
                require_riff=(self.response_format == "wav"),
            )
        except AppError as exc:
            logger.warning(
                "OpenAI Speech TTS failed (%s)",
                safe_log_token(exc.error_code) or "error",
            )
            return None
        except Exception as exc:
            logger.warning(
                "OpenAI Speech TTS failed (%s)",
                type(exc).__name__,
            )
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
