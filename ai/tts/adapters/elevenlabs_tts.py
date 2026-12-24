"""ElevenLabs Cloud TTS adapter."""

from __future__ import annotations

from collections.abc import Mapping
import os
from typing import Any
from urllib.parse import quote

import requests

from ai.tts.adapters.cloud_http import (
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

DEFAULT_ELEVENLABS_BASE_URL = "https://api.elevenlabs.io/v1"
DEFAULT_ELEVENLABS_MODEL = "eleven_multilingual_v2"
DEFAULT_ELEVENLABS_VOICE = "21m00Tcm4TlvDq8ikWAM"


@builtin_adapter("elevenlabs-tts", label="ElevenLabs", order=160)
class ElevenLabsTtsAdapter(TTSAdapter):
    """Cloud TTS adapter for ElevenLabs ``/v1/text-to-speech/{voice_id}``."""

    SERVICE_NAME = "ElevenLabs"
    requires_ref_audio = False

    def __init__(
        self,
        api_key: str = "",
        base_url: str = DEFAULT_ELEVENLABS_BASE_URL,
        model: str = DEFAULT_ELEVENLABS_MODEL,
        voice: str = DEFAULT_ELEVENLABS_VOICE,
        character_voices: str | Mapping[str, Any] = "",
        stability: float = 0.5,
        similarity_boost: float = 0.75,
        request_timeout: float = 60.0,
        **_ignored: Any,
    ) -> None:
        self.api_key = str(api_key or os.environ.get("ELEVENLABS_API_KEY", "")).strip()
        self.base_url = normalize_cloud_tts_base_url(
            base_url,
            DEFAULT_ELEVENLABS_BASE_URL,
            strip_suffixes=("/text-to-speech",),
        )
        self.model = str(model or DEFAULT_ELEVENLABS_MODEL).strip() or DEFAULT_ELEVENLABS_MODEL
        self.voice = str(voice or DEFAULT_ELEVENLABS_VOICE).strip() or DEFAULT_ELEVENLABS_VOICE
        self.character_voices = parse_character_reference_ids(character_voices)
        self._override_voice = ""
        self.stability = max(0.0, min(1.0, float(stability)))
        self.similarity_boost = max(0.0, min(1.0, float(similarity_boost)))
        self.request_timeout = max(5.0, float(request_timeout))
        self._session = requests.Session()

    @classmethod
    def get_config_schema(cls) -> dict[str, dict[str, Any]]:
        return {
            "api_key": {
                "type": "str",
                "label": "ElevenLabs API Key",
                "labelKey": "api.tts.cloud.extra.apiKey",
                "secret": True,
                "default": "",
            },
            "model": {
                "type": "str",
                "label": "Model ID",
                "labelKey": "api.tts.cloud.extra.model",
                "default": DEFAULT_ELEVENLABS_MODEL,
            },
            "voice": {
                "type": "str",
                "label": "Default Voice ID",
                "labelKey": "api.tts.cloud.extra.voice",
                "descriptionKey": "api.tts.cloud.extra.voiceDesc",
                "default": DEFAULT_ELEVENLABS_VOICE,
            },
            "base_url": {
                "type": "str",
                "label": "API Base URL",
                "labelKey": "api.tts.cloud.extra.baseUrl",
                "default": DEFAULT_ELEVENLABS_BASE_URL,
            },
            "character_voices": {
                "type": "str",
                "label": "Per-character Voice IDs",
                "labelKey": "api.tts.cloud.extra.characterVoices",
                "descriptionKey": "api.tts.cloud.extra.characterVoicesDesc",
                "default": "",
            },
            "stability": {
                "type": "float",
                "label": "Stability",
                "labelKey": "api.tts.cloud.extra.stability",
                "descriptionKey": "api.tts.cloud.extra.stabilityDesc",
                "default": 0.5,
                "min": 0.0,
                "max": 1.0,
                "step": 0.05,
            },
            "similarity_boost": {
                "type": "float",
                "label": "Similarity Boost",
                "labelKey": "api.tts.cloud.extra.similarityBoost",
                "descriptionKey": "api.tts.cloud.extra.similarityBoostDesc",
                "default": 0.75,
                "min": 0.0,
                "max": 1.0,
                "step": 0.05,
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
        return ".mp3"

    def stop_server(self) -> None:
        try:
            self._session.close()
        except Exception:
            pass

    def wait_until_ready(self, timeout_seconds: float | None = None) -> None:
        if not self.api_key:
            raise ValueError("ElevenLabs API key is required.")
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
        if not self.api_key:
            logger.warning("ElevenLabs API key is empty.")
            return None

        active_voice = resolve_character_voice_from_map(
            kwargs,
            override_voice=self._override_voice,
            character_voices=self.character_voices,
            default_voice=self.voice,
        )
        voice_settings: dict[str, Any] = {
            "stability": self.stability,
            "similarity_boost": self.similarity_boost,
        }
        raw_speed = kwargs.get("speed_factor")
        if raw_speed is not None and raw_speed != "":
            try:
                speed = max(0.7, min(1.2, float(raw_speed)))
                if abs(speed - 1.0) > 1e-3:
                    voice_settings["speed"] = round(speed, 3)
            except (TypeError, ValueError):
                pass

        endpoint = f"{self.base_url}/text-to-speech/{quote(active_voice, safe='')}"
        payload = {
            "text": clean_text,
            "model_id": str(kwargs.get("model") or self.model).strip() or self.model,
            "output_format": "mp3_44100_128",
            "voice_settings": voice_settings,
        }
        headers = {
            "Accept": "audio/mpeg",
            "Content-Type": "application/json",
            "xi-api-key": self.api_key,
        }

        try:
            audio_bytes = post_tts_audio(
                endpoint,
                provider=self.SERVICE_NAME,
                headers=headers,
                timeout=self.request_timeout,
                json_payload=payload,
                session=self._session,
            )
            return write_audio_bytes(
                audio_bytes,
                file_path,
                default_name="temp_elevenlabs_tts.mp3",
            )
        except AppError as exc:
            logger.warning(
                "ElevenLabs TTS failed (%s)",
                safe_log_token(exc.error_code) or "error",
            )
            return None
        except Exception as exc:
            logger.warning("ElevenLabs TTS failed (%s)", type(exc).__name__)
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
