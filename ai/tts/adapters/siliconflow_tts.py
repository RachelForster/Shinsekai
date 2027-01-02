"""SiliconFlow Cloud TTS adapter (CosyVoice2 / Fish Speech) with optional zero-shot cloning."""

from __future__ import annotations

from collections.abc import Mapping
import os
from typing import Any

import requests

from ai.tts.adapters.cloud_http import (
    audio_format_extension,
    encode_ref_audio_data_uri,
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

DEFAULT_SILICONFLOW_TTS_BASE_URL = "https://api.siliconflow.cn/v1"
DEFAULT_SILICONFLOW_TTS_MODEL = "FunAudioLLM/CosyVoice2-0.5B"
DEFAULT_SILICONFLOW_TTS_VOICE = "FunAudioLLM/CosyVoice2-0.5B:claire"
_RESPONSE_FORMATS = ("mp3", "wav", "opus")


@builtin_adapter("siliconflow-tts", label="SiliconFlow Speech", order=120)
class SiliconFlowTtsAdapter(TTSAdapter):
    """Cloud TTS adapter for SiliconFlow ``/v1/audio/speech`` (supports LLM key reuse)."""

    SERVICE_NAME = "SiliconFlow Speech"
    requires_ref_audio = False

    def __init__(
        self,
        api_key: str = "",
        base_url: str = DEFAULT_SILICONFLOW_TTS_BASE_URL,
        model: str = DEFAULT_SILICONFLOW_TTS_MODEL,
        voice: str = DEFAULT_SILICONFLOW_TTS_VOICE,
        character_voices: str | Mapping[str, Any] = "",
        enable_zero_shot: bool = True,
        response_format: str = "mp3",
        request_timeout: float = 60.0,
        **_ignored: Any,
    ) -> None:
        self.api_key = str(api_key or os.environ.get("SILICONFLOW_API_KEY", "")).strip()
        self.base_url = normalize_cloud_tts_base_url(
            base_url,
            DEFAULT_SILICONFLOW_TTS_BASE_URL,
            strip_suffixes=("/audio/speech",),
        )
        self.model = str(model or DEFAULT_SILICONFLOW_TTS_MODEL).strip() or DEFAULT_SILICONFLOW_TTS_MODEL
        self.voice = str(voice or DEFAULT_SILICONFLOW_TTS_VOICE).strip() or DEFAULT_SILICONFLOW_TTS_VOICE
        self.character_voices = parse_character_reference_ids(character_voices)
        self._override_voice = ""
        self.enable_zero_shot = bool(enable_zero_shot)
        clean_fmt = str(response_format or "mp3").strip().lower()
        self.response_format = clean_fmt if clean_fmt in _RESPONSE_FORMATS else "mp3"
        self.request_timeout = max(5.0, float(request_timeout))
        self._ref_uri_cache: dict[tuple[str, int, int], str] = {}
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
                "default": DEFAULT_SILICONFLOW_TTS_MODEL,
            },
            "voice": {
                "type": "str",
                "label": "Default Voice ID",
                "labelKey": "api.tts.cloud.extra.voice",
                "descriptionKey": "api.tts.cloud.extra.voiceDesc",
                "default": DEFAULT_SILICONFLOW_TTS_VOICE,
            },
            "base_url": {
                "type": "str",
                "label": "API Base URL",
                "labelKey": "api.tts.cloud.extra.baseUrl",
                "default": DEFAULT_SILICONFLOW_TTS_BASE_URL,
            },
            "character_voices": {
                "type": "str",
                "label": "Per-character Voice IDs",
                "labelKey": "api.tts.cloud.extra.characterVoices",
                "descriptionKey": "api.tts.cloud.extra.characterVoicesDesc",
                "default": "",
            },
            "enable_zero_shot": {
                "type": "bool",
                "label": "Zero-Shot Cloning from Character Reference Audio",
                "labelKey": "api.tts.cloud.extra.enableZeroShot",
                "default": True,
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
            raise ValueError("SiliconFlow Speech API key is required.")
        return None

    def _build_payload(
        self,
        *,
        clean_text: str,
        active_model: str,
        active_voice: str,
        speed: float | None,
        zero_shot_ref: dict[str, str] | None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "model": active_model,
            "input": clean_text,
            "response_format": self.response_format,
        }
        if speed is not None:
            payload["speed"] = speed
        if zero_shot_ref is not None:
            payload["references"] = [zero_shot_ref]
        else:
            payload["voice"] = active_voice
        return payload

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
            logger.warning("SiliconFlow Speech API key is empty.")
            return None

        active_model = str(kwargs.get("model") or self.model).strip() or self.model
        active_voice = resolve_character_voice_from_map(
            kwargs,
            override_voice=self._override_voice,
            character_voices=self.character_voices,
            default_voice=self.voice,
        )
        speed: float | None = None
        raw_speed = kwargs.get("speed_factor")
        if raw_speed is not None and raw_speed != "":
            try:
                speed = max(0.25, min(4.0, float(raw_speed)))
            except (TypeError, ValueError):
                speed = None

        zero_shot_ref: dict[str, str] | None = None
        has_explicit_char_voice = bool(
            str(kwargs.get("voice") or "").strip()
            or self.character_voices.get(str(kwargs.get("character_name") or "").strip())
        )
        prompt_text = str(kwargs.get("prompt_text") or "").strip()
        if self.enable_zero_shot and not has_explicit_char_voice and prompt_text:
            data_uri = encode_ref_audio_data_uri(
                kwargs.get("ref_audio_path"),
                self._ref_uri_cache,
            )
            if data_uri:
                zero_shot_ref = {"audio": data_uri, "text": prompt_text}

        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self.api_key}",
        }
        endpoint = f"{self.base_url}/audio/speech"

        try:
            payload = self._build_payload(
                clean_text=clean_text,
                active_model=active_model,
                active_voice=active_voice,
                speed=speed,
                zero_shot_ref=zero_shot_ref,
            )
            try:
                audio_bytes = post_tts_audio(
                    endpoint,
                    provider=self.SERVICE_NAME,
                    headers=headers,
                    timeout=self.request_timeout,
                    json_payload=payload,
                    session=self._session,
                )
            except AppError:
                if zero_shot_ref is None:
                    raise
                fallback_payload = self._build_payload(
                    clean_text=clean_text,
                    active_model=active_model,
                    active_voice=active_voice,
                    speed=speed,
                    zero_shot_ref=None,
                )
                audio_bytes = post_tts_audio(
                    endpoint,
                    provider=self.SERVICE_NAME,
                    headers=headers,
                    timeout=self.request_timeout,
                    json_payload=fallback_payload,
                    session=self._session,
                )
            return write_audio_bytes(
                audio_bytes,
                file_path,
                default_name=f"temp_siliconflow_tts{self.output_audio_extension}",
                require_riff=(self.response_format == "wav"),
            )
        except AppError as exc:
            logger.warning(
                "SiliconFlow Speech TTS failed (%s)",
                safe_log_token(exc.error_code) or "error",
            )
            return None
        except Exception as exc:
            logger.warning("SiliconFlow Speech TTS failed (%s)", type(exc).__name__)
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
