"""MiniMax Cloud T2A v2 speech synthesis adapter."""

from __future__ import annotations

from collections.abc import Mapping
import os
from typing import Any
from urllib.parse import quote

import requests

from ai.tts.adapters.cloud_http import (
    audio_format_extension,
    log_cloud_tts_error,
    normalize_cloud_tts_base_url,
    post_tts_json,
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

DEFAULT_MINIMAX_TTS_BASE_URL = "https://api.minimaxi.com/v1"
DEFAULT_MINIMAX_TTS_MODEL = "speech-02-hd"
DEFAULT_MINIMAX_TTS_VOICE = "female-shaonv"
_RESPONSE_FORMATS = ("mp3", "wav", "flac")


@builtin_adapter("minimax-tts", label="MiniMax Speech", order=140)
class MiniMaxTtsAdapter(TTSAdapter):
    """Cloud TTS adapter for MiniMax ``/v1/t2a_v2``."""

    SERVICE_NAME = "MiniMax Speech"
    requires_ref_audio = False

    def __init__(
        self,
        api_key: str = "",
        group_id: str = "",
        base_url: str = DEFAULT_MINIMAX_TTS_BASE_URL,
        model: str = DEFAULT_MINIMAX_TTS_MODEL,
        voice: str = DEFAULT_MINIMAX_TTS_VOICE,
        character_voices: str | Mapping[str, Any] = "",
        response_format: str = "mp3",
        request_timeout: float = 60.0,
        **_ignored: Any,
    ) -> None:
        self.api_key = str(api_key or os.environ.get("MINIMAX_API_KEY", "")).strip()
        self.group_id = str(group_id or os.environ.get("MINIMAX_GROUP_ID", "")).strip()
        self.base_url = normalize_cloud_tts_base_url(
            base_url,
            DEFAULT_MINIMAX_TTS_BASE_URL,
            strip_suffixes=("/t2a_v2",),
        )
        self.model = str(model or DEFAULT_MINIMAX_TTS_MODEL).strip() or DEFAULT_MINIMAX_TTS_MODEL
        self.voice = str(voice or DEFAULT_MINIMAX_TTS_VOICE).strip() or DEFAULT_MINIMAX_TTS_VOICE
        self.character_voices = parse_character_reference_ids(character_voices)
        self._override_voice = ""
        clean_fmt = str(response_format or "mp3").strip().lower()
        self.response_format = clean_fmt if clean_fmt in _RESPONSE_FORMATS else "mp3"
        self.request_timeout = max(5.0, float(request_timeout))
        self._session = requests.Session()

    @classmethod
    def get_config_schema(cls) -> dict[str, dict[str, Any]]:
        return {
            "reuse_llm_key": {
                "type": "bool",
                "label": "Reuse matching LLM API key",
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
                "default": DEFAULT_MINIMAX_TTS_MODEL,
            },
            "voice": {
                "type": "str",
                "label": "Default Voice ID",
                "labelKey": "api.tts.cloud.extra.voice",
                "descriptionKey": "api.tts.cloud.extra.voiceDesc",
                "default": DEFAULT_MINIMAX_TTS_VOICE,
            },
            "group_id": {
                "type": "str",
                "label": "Group ID",
                "labelKey": "api.tts.cloud.extra.groupId",
                "descriptionKey": "api.tts.cloud.extra.groupIdDesc",
                "default": "",
            },
            "base_url": {
                "type": "str",
                "label": "API Base URL",
                "labelKey": "api.tts.cloud.extra.baseUrl",
                "default": DEFAULT_MINIMAX_TTS_BASE_URL,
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
            raise ValueError("MiniMax Speech API key is required.")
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
            logger.warning("MiniMax Speech API key is empty.")
            return None

        active_voice = resolve_character_voice_from_map(
            kwargs,
            override_voice=self._override_voice,
            character_voices=self.character_voices,
            default_voice=self.voice,
        )
        speed = 1.0
        raw_speed = kwargs.get("speed_factor")
        if raw_speed is not None and raw_speed != "":
            try:
                speed = max(0.5, min(2.0, float(raw_speed)))
            except (TypeError, ValueError):
                speed = 1.0

        query = f"?GroupId={quote(self.group_id, safe='')}" if self.group_id else ""
        endpoint = f"{self.base_url}/t2a_v2{query}"
        payload = {
            "model": str(kwargs.get("model") or self.model).strip() or self.model,
            "text": clean_text,
            "stream": False,
            "voice_setting": {
                "voice_id": active_voice,
                "speed": speed,
                "vol": 1.0,
                "pitch": 0,
            },
            "audio_setting": {
                "sample_rate": 32000,
                "bitrate": 128000,
                "format": self.response_format,
                "channel": 1,
            },
        }
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self.api_key}",
        }

        try:
            data = post_tts_json(
                endpoint,
                provider=self.SERVICE_NAME,
                headers=headers,
                timeout=self.request_timeout,
                json_payload=payload,
                session=self._session,
            )
            base_resp = data.get("base_resp")
            if isinstance(base_resp, Mapping):
                status_code = base_resp.get("status_code")
                if status_code not in (None, 0):
                    log_cloud_tts_error(
                        self.SERVICE_NAME,
                        provider_code=str(status_code),
                        status_code=200,
                    )
                    return None
            audio_hex = str((data.get("data") or {}).get("audio") or "").strip()
            if not audio_hex:
                logger.warning("MiniMax Speech returned empty audio payload.")
                return None
            audio_bytes = bytes.fromhex(audio_hex)
            return write_audio_bytes(
                audio_bytes,
                file_path,
                default_name=f"temp_minimax_tts{self.output_audio_extension}",
                require_riff=(self.response_format == "wav"),
            )
        except AppError as exc:
            logger.warning(
                "MiniMax Speech TTS failed (%s)",
                safe_log_token(exc.error_code) or "error",
            )
            return None
        except Exception as exc:
            logger.warning("MiniMax Speech TTS failed (%s)", type(exc).__name__)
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
