"""Alibaba Cloud CosyVoice TTS adapter."""

from __future__ import annotations

import os
from typing import Any

import requests

from ai.tts.adapters.bailian_http import synthesize_designed_voice
from ai.tts.adapters.cloud_http import resolve_character_voice_from_map, write_audio_bytes
from ai.tts.adapters.fish_audio_wire import parse_character_reference_ids
from config.specs.tts import COSY_DESIGN_MODELS, get_tts_provider_spec
from core.adapters import builtin_adapter
from sdk.adapters import TTSAdapter
from sdk.logging import get_logger

logger = get_logger(__name__)


@builtin_adapter("cosyvoice", label="CosyVoice (Legacy)", order=170)
class CosyVoiceAdapter(TTSAdapter):
    """Legacy adapter for the CosyVoice (Alibaba Cloud) TTS service."""

    requires_ref_audio = False

    def __init__(
        self,
        api_key: str = "",
        model: str = "cosyvoice-v2",
        voice: str = "longxiaochun_v2",
        base_url: str = "",
        character_voices: str | dict = "",
        **_ignored: Any,
    ) -> None:
        self.api_key = str(api_key or "").strip()
        self.base_url = base_url or get_tts_provider_spec("cosyvoice").default_cloud_base_url
        self.character_voices = parse_character_reference_ids(character_voices)
        self._override_voice = ""
        self.current_model = str(model or "cosyvoice-v2").strip() or "cosyvoice-v2"
        self.current_voice = str(voice or "longxiaochun_v2").strip() or "longxiaochun_v2"

    @classmethod
    def get_config_schema(cls) -> dict[str, dict[str, Any]]:
        return {
            "api_key": {
                "label": "CosyVoice API Key",
                "labelKey": "api.tts.cloud.extra.apiKey",
                "default": "",
                "secret": True,
                "type": "str",
            },
            "base_url": {
                "labelKey": "api.tts.cloud.extra.baseUrl", "type": "str",
                "default": get_tts_provider_spec("cosyvoice").default_cloud_base_url,
            },
            "character_voices": {
                "labelKey": "api.tts.cloud.extra.characterVoices", "type": "str", "default": "",
                "descriptionKey": "api.tts.cloud.extra.characterVoicesDesc",
            },
            "model": {
                "label": "Model",
                "labelKey": "api.tts.cloud.extra.model",
                "type": "str",
                "default": "cosyvoice-v2",
            },
            "voice": {
                "label": "Default Voice ID",
                "labelKey": "api.tts.cloud.extra.voice",
                "type": "str",
                "default": "longxiaochun_v2",
            },
        }

    def generate_speech(self, text: str, file_path: str | None = None, **kwargs: Any) -> str | None:
        """Generate TTS audio using the CosyVoice HTTP API."""
        if not self.api_key:
            logger.warning("CosyVoice API key is empty.")
            return None
        model = kwargs.get("model") or self.current_model
        if model in COSY_DESIGN_MODELS:
            voice = resolve_character_voice_from_map(
                kwargs, override_voice=self._override_voice,
                character_voices=self.character_voices, default_voice=self.current_voice,
            )
            try:
                audio = synthesize_designed_voice(self.base_url, self.api_key, model, voice, text, 60.0)
                return write_audio_bytes(audio, file_path, default_name="temp_cosyvoice.wav", require_riff=True)
            except Exception as exc:
                logger.warning("CosyVoice synthesis failed (%s)", type(exc).__name__)
                return None
        api_url = get_tts_provider_spec("cosyvoice").default_cloud_base_url
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        params = {
            "model": kwargs.get("model", self.current_model),
            "voice": kwargs.get("voice", self.current_voice),
            "text": text,
        }

        try:
            response = requests.post(api_url, headers=headers, json=params, timeout=60.0)
            response.raise_for_status()

            target_path = file_path or "temp_cosyvoice.wav"
            with open(target_path, "wb") as handle:
                handle.write(response.content)

            return os.path.abspath(target_path)
        except Exception as exc:
            logger.error("CosyVoice TTS generation failed: %s", exc)
            return None

    def switch_model(self, model_info: dict[str, Any] | None) -> None:
        """Switch the active CosyVoice voice and model."""
        info = model_info or {}
        voice = info.get("voice")
        model = info.get("model")

        if "character_name" in info:
            self._override_voice = self.character_voices.get(info["character_name"], "")
        if voice:
            self._override_voice = voice
            self.current_voice = voice
            logger.info("CosyVoice voice switched to: %s", self.current_voice)
        if model:
            self.current_model = model
            logger.info("CosyVoice model switched to: %s", self.current_model)
