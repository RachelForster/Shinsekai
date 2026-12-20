"""MiniMax voice design returns one hex-encoded trial sample."""

from ai.tts.voice_design.cloud import CloudVoiceDesign
from core.adapters import builtin_adapter
from sdk.adapters.voice_design import VoiceDesignPreview, VoiceDesignRequest
from sdk.exception import AppError


@builtin_adapter("minimax-tts")
class MiniMaxVoiceDesign(CloudVoiceDesign):
    def design(self, request: VoiceDesignRequest) -> list[VoiceDesignPreview]:
        result = self.post(
            "/voice_design",
            {"Authorization": f"Bearer {self.api_key}"},
            {"prompt": request.description, "preview_text": request.text},
        )
        status = result.get("base_resp")
        if not isinstance(status, dict) or status.get("status_code") != 0:
            raise AppError("voice_design.provider", http_status=502)
        try:
            audio = bytes.fromhex(result["trial_audio"])
        except (KeyError, ValueError, TypeError):
            raise AppError("voice_design.audio") from None
        voice_id = result.get("voice_id")
        if not isinstance(voice_id, str) or not voice_id.isprintable() or len(voice_id) > 256:
            voice_id = ""
        return [VoiceDesignPreview(audio, voice_id.strip())]
