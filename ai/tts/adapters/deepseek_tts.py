"""DeepSeek whole-text speech synthesis over the shared cloud transport."""

from __future__ import annotations

from collections.abc import Mapping
import json
from typing import Any

import requests

from ai.tts.adapters.cloud_http import (
    normalize_cloud_tts_base_url,
    post_tts_audio,
    resolve_character_voice_from_map,
    safe_log_token,
    write_audio_bytes,
)
from ai.tts.adapters.fish_audio_wire import parse_character_reference_ids
from config.specs.tts import get_tts_provider_spec
from core.adapters import builtin_adapter
from sdk.adapters import TTSAdapter
from sdk.exception.types import AppError
from sdk.logging import get_logger

logger = get_logger(__name__)
_SPEC = get_tts_provider_spec("deepseek-tts")
assert _SPEC is not None
_BASE_URL = _SPEC.default_cloud_base_url
_VOICES = _SPEC.voice_ids


@builtin_adapter(_SPEC.id, label=_SPEC.catalog_label, order=170)
class DeepSeekTtsAdapter(TTSAdapter):
    SERVICE_NAME = "DeepSeek"
    requires_ref_audio = False
    output_audio_extension = ".wav"

    def __init__(
        self,
        api_key: str = "",
        base_url: str = _BASE_URL,
        voice: str = _VOICES[0],
        character_voices: str | Mapping[str, Any] = "",
        filter_markdown: bool = True,
        **_ignored: Any,
    ) -> None:
        self.api_key = str(api_key or "").strip()
        self.base_url = normalize_cloud_tts_base_url(base_url, _BASE_URL, strip_suffixes=("/tools/tts",))
        self.voice = str(voice or "").strip() or _VOICES[0]
        self.character_voices = parse_character_reference_ids(character_voices)
        self.filter_markdown = filter_markdown
        self._override_voice = ""
        self._session = requests.Session()

    @classmethod
    def get_config_schema(cls) -> dict[str, dict[str, Any]]:
        return {
            "reuse_llm_key": {
                "type": "bool", "label": "Reuse matching LLM API key",
                "labelKey": "api.tts.cloud.extra.reuseLlmKey", "default": True,
            },
            "api_key": {
                "type": "str", "label": "DeepSeek API Key", "secret": True,
                "labelKey": "api.tts.cloud.extra.apiKey", "default": "",
            },
            "voice": {
                "type": "str", "label": "Default voice", "labelKey": "api.tts.cloud.extra.voice",
                "choices": list(_VOICES), "default": _VOICES[0],
                "choiceLabelKeys": {voice: f"api.tts.deepseek.{voice}" for voice in _VOICES},
            },
            "character_voices": {
                "type": "str", "label": "Per-character Voice IDs", "default": "",
                "labelKey": "api.tts.cloud.extra.characterVoices",
                "descriptionKey": "api.tts.cloud.extra.characterVoicesDesc",
            },
            "filter_markdown": {
                "type": "bool", "label": "Strip Markdown",
                "labelKey": "api.tts.deepseek.filterMarkdown", "default": True,
            },
            "base_url": {
                "type": "str", "label": "API Base URL",
                "labelKey": "api.tts.cloud.extra.baseUrl", "default": _BASE_URL,
            },
        }

    def wait_until_ready(self, timeout_seconds: float | None = None) -> None:
        if not self.api_key:
            raise ValueError("DeepSeek API key is required.")

    def stop_server(self) -> None:
        self._session.close()

    def switch_model(self, model_info: dict[str, Any] | None) -> None:
        if model_info is not None:
            self._override_voice = resolve_character_voice_from_map(
                model_info, override_voice="", character_voices=self.character_voices, default_voice=""
            )

    def generate_speech(self, text: str, file_path: str | None = None, **kwargs: Any) -> str | None:
        text = str(text or "").strip()
        if not text or not self.api_key or _SPEC.billable_characters(text) > 10_000:
            return None
        voice = resolve_character_voice_from_map(
            kwargs, override_voice=self._override_voice, character_voices=self.character_voices, default_voice=self.voice
        )
        if voice not in _VOICES:
            return None
        payload = {"text": text, "voice_id": voice, "format": "wav", "filter_markdown": self.filter_markdown}
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        if len(body) > 64 * 1024:
            return None
        try:
            audio = post_tts_audio(
                f"{self.base_url}/tools/tts",
                provider=self.SERVICE_NAME,
                headers={"Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json"},
                timeout=60.0,
                data=body,
                session=self._session,
            )
            if audio[8:12] != b"WAVE":
                return None
            return write_audio_bytes(audio, file_path, default_name="temp_deepseek_tts.wav", require_riff=True)
        except AppError as exc:
            logger.warning("DeepSeek TTS failed (%s)", safe_log_token(exc.error_code) or "error")
        except (requests.RequestException, OSError, RuntimeError) as exc:
            logger.warning("DeepSeek TTS failed (%s)", type(exc).__name__)
        return None
