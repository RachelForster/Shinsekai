"""Seed TTS 3.0. Only unused, explicitly selected speaker slots may be designed."""

import re
import uuid

from ai.tts.adapters.cloud_http import download_tts_audio_bytes
from ai.tts.voice_design.cloud import CloudVoiceDesign
from config.specs.tts import SEED_V3
from core.adapters import builtin_adapter
from sdk.adapters.voice_design import VoiceDesignPreview, VoiceDesignRequest
from sdk.exception import AppError


@builtin_adapter("doubao-tts")
class SeedVoiceDesign(CloudVoiceDesign):
    def _call(self, path: str, speaker_id: str, **params) -> dict:
        if not re.fullmatch(r"S_[a-zA-Z0-9_-]{1,120}", speaker_id):
            raise AppError("voice_design.slot")
        result = self.post(
            "/tts/" + path, {"X-Api-Key": self.api_key, "X-Api-Request-Id": str(uuid.uuid4())},
            {"speaker_id": speaker_id, **params},
        )
        if result.get("code", 0) != 0 or result.get("speaker_id") != speaker_id:
            raise AppError("voice_design.slot")
        return result

    def check_slot(self, speaker_id: str) -> int:
        status = self._call("get_voice", speaker_id)
        remaining = status.get("available_training_times")
        if status.get("status") != 0 or status.get("speaker_status"):
            raise AppError("voice_design.occupied")
        if type(remaining) is not int or remaining < 1:
            raise AppError("voice_design.slot")
        return remaining

    def check_ready(self, speaker_id: str) -> None:
        result = self._call("get_voice", speaker_id)
        targets = result.get("speaker_status")
        if (result.get("status") not in (2, 4) or not isinstance(targets, list)
                or not any(isinstance(s, dict) and s.get("model_type") == 5 for s in targets)):
            raise AppError("voice_design.not_ready")

    def design(self, request: VoiceDesignRequest) -> list[VoiceDesignPreview]:
        if request.model != SEED_V3 or request.lang not in ("zh", "en"):
            raise AppError("voice_design.model")
        if request.remaining != self.check_slot(request.speaker_id):
            raise AppError("voice_design.slot")
        result = self._call(
            "voice_design", request.speaker_id, text=request.text,
            prompt={"text_prompt": request.description}, language=int(request.lang == "en"),
        )
        if result.get("status") not in (2, 4) or not isinstance(result.get("demo_audio"), str):
            raise AppError("voice_design.not_ready")
        try:
            audio = download_tts_audio_bytes(
                result["demo_audio"], provider="Doubao", max_bytes=6 * 1024 * 1024, max_redirects=0,
            )
        except AppError:
            raise AppError("voice_design.audio") from None
        return [VoiceDesignPreview(audio, request.speaker_id)]
