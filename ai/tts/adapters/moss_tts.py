"""MOSS (platform.moss.cn) cloud speech synthesis adapter."""

from __future__ import annotations

from collections.abc import Mapping
import os
from typing import Any

import requests

from ai.tts.adapters.cloud_http import (
    audio_format_extension,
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

DEFAULT_MOSS_TTS_BASE_URL = "https://api.moss.cn/v1"
DEFAULT_MOSS_TTS_MODEL = "moss-tts-2.0-pro-preview"
# "暖暖", the public voice the MOSS documentation introduces; a request without a voice is refused.
DEFAULT_MOSS_TTS_VOICE = "6c3152b1-1d4f-4e49-ade3-09f447712fec"
_RESPONSE_FORMATS = ("mp3", "wav", "flac")

# MOSS takes the English name of a language, never its code.
_LANGUAGE_NAMES = {
    "zh": "Chinese",
    "ja": "Japanese",
    "en": "English",
    "ko": "Korean",
}
_NO_LANGUAGE_MODEL_PREFIX = "moss-tts-1.0"
_CANTONESE_MODEL_PREFIX = "moss-tts-1.5"


def moss_language(model: str, text_lang: Any) -> str:
    """The ``language`` value for this model, or an empty string to let MOSS tell by itself.

    The 1.0 model refuses the field, and only the 1.5 model knows Cantonese.
    """
    clean_model = model.strip().lower()
    if clean_model.startswith(_NO_LANGUAGE_MODEL_PREFIX):
        return ""
    code = str(text_lang or "").strip().lower().replace("_", "-").split("-")[0]
    if code == "yue":
        return "Cantonese" if clean_model.startswith(_CANTONESE_MODEL_PREFIX) else ""
    return _LANGUAGE_NAMES.get(code, "")


@builtin_adapter("moss-tts", label="MOSS-TTS", order=145)
class MossTtsAdapter(TTSAdapter):
    """Cloud TTS adapter for MOSS ``/v1/audio/speech``.

    A voice is always a voice ID: the service takes no reference audio with a request, so a cloned
    voice has to be registered on the MOSS site first.
    """

    SERVICE_NAME = "MOSS-TTS"
    requires_ref_audio = False

    def __init__(
        self,
        api_key: str = "",
        base_url: str = DEFAULT_MOSS_TTS_BASE_URL,
        model: str = DEFAULT_MOSS_TTS_MODEL,
        voice: str = DEFAULT_MOSS_TTS_VOICE,
        character_voices: str | Mapping[str, Any] = "",
        response_format: str = "mp3",
        request_timeout: float = 60.0,
        **_ignored: Any,
    ) -> None:
        self.api_key = str(api_key or os.environ.get("MOSS_API_KEY", "")).strip()
        self.base_url = normalize_cloud_tts_base_url(
            base_url,
            DEFAULT_MOSS_TTS_BASE_URL,
            strip_suffixes=("/audio/speech",),
        )
        self.model = str(model or "").strip() or DEFAULT_MOSS_TTS_MODEL
        self.voice = str(voice or "").strip() or DEFAULT_MOSS_TTS_VOICE
        self.character_voices = parse_character_reference_ids(character_voices)
        self._override_voice = ""
        clean_fmt = str(response_format or "mp3").strip().lower()
        self.response_format = clean_fmt if clean_fmt in _RESPONSE_FORMATS else "mp3"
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
                "label": "Model",
                "labelKey": "api.tts.cloud.extra.model",
                "descriptionKey": "api.tts.cloud.extra.mossModelDesc",
                "default": DEFAULT_MOSS_TTS_MODEL,
            },
            "voice": {
                "type": "str",
                "label": "Default Voice ID",
                "labelKey": "api.tts.cloud.extra.voice",
                "descriptionKey": "api.tts.cloud.extra.mossVoiceDesc",
                "default": DEFAULT_MOSS_TTS_VOICE,
            },
            "base_url": {
                "type": "str",
                "label": "API Base URL",
                "labelKey": "api.tts.cloud.extra.baseUrl",
                "default": DEFAULT_MOSS_TTS_BASE_URL,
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

    def stop_server(self) -> None:
        try:
            self._session.close()
        except Exception:
            pass

    def wait_until_ready(self, timeout_seconds: float | None = None) -> None:
        if not self.api_key:
            raise ValueError("MOSS-TTS API key is required.")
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
            logger.warning("MOSS-TTS API key is empty.")
            return None

        model = str(kwargs.get("model") or "").strip() or self.model
        payload: dict[str, Any] = {
            "model": model,
            "input": clean_text,
            "voice_id": resolve_character_voice_from_map(
                kwargs,
                override_voice=self._override_voice,
                character_voices=self.character_voices,
                default_voice=self.voice,
            ),
            "response_format": self.response_format,
        }
        language = moss_language(model, kwargs.get("text_lang"))
        if language:
            payload["language"] = language

        try:
            audio_bytes = post_tts_audio(
                f"{self.base_url}/audio/speech",
                provider=self.SERVICE_NAME,
                headers={
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {self.api_key}",
                },
                timeout=self.request_timeout,
                json_payload=payload,
                session=self._session,
            )
            return write_audio_bytes(
                audio_bytes,
                file_path,
                default_name=f"temp_moss_tts{self.output_audio_extension}",
                require_riff=(self.response_format == "wav"),
            )
        except AppError as exc:
            logger.warning("MOSS-TTS failed (%s)", safe_log_token(exc.error_code) or "error")
            return None
        except Exception as exc:
            logger.warning("MOSS-TTS failed (%s)", type(exc).__name__)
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
