"""Alibaba Cloud Qwen / DashScope multimodal TTS adapter."""

from __future__ import annotations

import base64
from collections.abc import Mapping
import os
from typing import Any
from urllib.parse import urlparse

import requests

from ai.tts.adapters.bailian_http import synthesize_designed_voice
from config.specs.tts import QWEN_DESIGN_MODELS
from ai.tts.adapters.cloud_http import (
    download_tts_audio_bytes,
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

DEFAULT_QWEN_TTS_ENDPOINT = (
    "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation"
)
DEFAULT_QWEN_TTS_MODEL = "qwen3-tts-flash"
DEFAULT_QWEN_TTS_VOICE = "Cherry"

_DASHSCOPE_LANGUAGE_MAP = {
    "zh": "Chinese",
    "zh_cn": "Chinese",
    "zh-cn": "Chinese",
    "en": "English",
    "ja": "Japanese",
    "ko": "Korean",
    "yue": "Cantonese",
    "auto": "Auto",
}


def _resolve_dashscope_endpoint(base_url: str) -> str:
    clean = normalize_cloud_tts_base_url(base_url, DEFAULT_QWEN_TTS_ENDPOINT)
    low = clean.lower()
    if low.endswith("/services/aigc/multimodal-generation/generation"):
        return clean
    if low.endswith("/api/v1"):
        return f"{clean}/services/aigc/multimodal-generation/generation"
    parsed = urlparse(clean)
    host = (parsed.hostname or "").strip().lower()
    if (
        host == "dashscope.aliyuncs.com" or host.endswith(".dashscope.aliyuncs.com")
    ) and "/services/" not in parsed.path.lower():
        return f"{clean}/api/v1/services/aigc/multimodal-generation/generation"
    return clean


def _resolve_qwen_language_type(raw_lang: Any) -> str:
    clean = str(raw_lang or "").strip().lower()
    return _DASHSCOPE_LANGUAGE_MAP.get(clean, "Chinese")


@builtin_adapter("qwen-tts", label="Qwen TTS (DashScope)", order=130)
class QwenTtsAdapter(TTSAdapter):
    """Cloud TTS adapter for Alibaba Cloud DashScope ``qwen3-tts-flash`` / ``qwen-tts``."""

    SERVICE_NAME = "Qwen TTS"
    requires_ref_audio = False

    def __init__(
        self,
        api_key: str = "",
        base_url: str = DEFAULT_QWEN_TTS_ENDPOINT,
        model: str = DEFAULT_QWEN_TTS_MODEL,
        voice: str = DEFAULT_QWEN_TTS_VOICE,
        character_voices: str | Mapping[str, Any] = "",
        request_timeout: float = 60.0,
        **_ignored: Any,
    ) -> None:
        self.api_key = str(api_key or os.environ.get("DASHSCOPE_API_KEY", "")).strip()
        self.base_url = _resolve_dashscope_endpoint(base_url)
        self.model = str(model or DEFAULT_QWEN_TTS_MODEL).strip() or DEFAULT_QWEN_TTS_MODEL
        self.voice = str(voice or DEFAULT_QWEN_TTS_VOICE).strip() or DEFAULT_QWEN_TTS_VOICE
        self.character_voices = parse_character_reference_ids(character_voices)
        self._override_voice = ""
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
                "default": DEFAULT_QWEN_TTS_MODEL,
            },
            "voice": {
                "type": "str",
                "label": "Default Voice ID",
                "labelKey": "api.tts.cloud.extra.voice",
                "descriptionKey": "api.tts.cloud.extra.voiceDesc",
                "default": DEFAULT_QWEN_TTS_VOICE,
            },
            "base_url": {
                "type": "str",
                "label": "API Base URL",
                "labelKey": "api.tts.cloud.extra.baseUrl",
                "default": DEFAULT_QWEN_TTS_ENDPOINT,
            },
            "character_voices": {
                "type": "str",
                "label": "Per-character Voice IDs",
                "labelKey": "api.tts.cloud.extra.characterVoices",
                "descriptionKey": "api.tts.cloud.extra.characterVoicesDesc",
                "default": "",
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
        return ".wav"

    def stop_server(self) -> None:
        try:
            self._session.close()
        except Exception:
            pass

    def wait_until_ready(self, timeout_seconds: float | None = None) -> None:
        if not self.api_key:
            raise ValueError("Qwen TTS (DashScope) API key is required.")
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
            logger.warning("Qwen TTS API key is empty.")
            return None

        active_voice = resolve_character_voice_from_map(
            kwargs,
            override_voice=self._override_voice,
            character_voices=self.character_voices,
            default_voice=self.voice,
        )
        payload = {
            "model": str(kwargs.get("model") or self.model).strip() or self.model,
            "input": {
                "text": clean_text,
                "voice": active_voice,
                "language_type": _resolve_qwen_language_type(kwargs.get("text_lang")),
            },
        }
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self.api_key}",
        }

        try:
            if payload["model"] in QWEN_DESIGN_MODELS:
                audio = synthesize_designed_voice(
                    self.base_url, self.api_key, payload["model"], active_voice, clean_text, self.request_timeout,
                )
                return write_audio_bytes(audio, file_path, default_name="temp_qwen_tts.wav", require_riff=True)
            data = post_tts_json(
                self.base_url,
                provider=self.SERVICE_NAME,
                headers=headers,
                timeout=self.request_timeout,
                json_payload=payload,
                session=self._session,
            )
            audio_info = (data.get("output") or {}).get("audio") or {}
            audio_bytes: bytes | None = None
            raw_b64 = str(audio_info.get("data") or "").strip()
            raw_url = str(audio_info.get("url") or "").strip()
            if raw_b64:
                audio_bytes = base64.b64decode(raw_b64)
            elif raw_url:
                audio_bytes = download_tts_audio_bytes(
                    raw_url,
                    provider=self.SERVICE_NAME,
                    timeout=self.request_timeout,
                    session=self._session,
                )
            if not audio_bytes:
                logger.warning("Qwen TTS returned no audio payload.")
                return None
            return write_audio_bytes(
                audio_bytes,
                file_path,
                default_name="temp_qwen_tts.wav",
            )
        except AppError as exc:
            logger.warning(
                "Qwen TTS failed (%s)",
                safe_log_token(exc.error_code) or "error",
            )
            return None
        except Exception as exc:
            logger.warning("Qwen TTS failed (%s)", type(exc).__name__)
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
