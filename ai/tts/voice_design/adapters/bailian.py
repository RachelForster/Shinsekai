"""Bailian text-to-voice enrollment. The returned ID is specific to one model."""

import base64

from ai.tts.voice_design.cloud import CloudVoiceDesign
from config.specs.tts import COSY_DESIGN_MODELS, QWEN_DESIGN_MODELS
from core.adapters import builtin_adapter
from sdk.adapters.voice_design import VoiceDesignPreview, VoiceDesignRequest
from sdk.exception import AppError


class _BailianVoiceDesign(CloudVoiceDesign):
    models: tuple[str, ...] = ()

    def design(self, request: VoiceDesignRequest) -> list[VoiceDesignPreview]:
        if request.model not in self.models or request.lang not in ("zh", "en"):
            raise AppError("voice_design.model")
        data = self.post(
            "/customization", {"Authorization": f"Bearer {self.api_key}"},
            {
                "model": "voice-enrollment",
                "input": {
                    "action": "create_voice", "target_model": request.model,
                    "voice_prompt": request.description, "preview_text": request.text,
                    "prefix": "shinsekai", "language_hints": [request.lang],
                },
                "parameters": {"sample_rate": 24000, "response_format": "wav"},
            },
        )
        try:
            output = data["output"]
            if output["target_model"] != request.model:
                raise AppError("voice_design.model")
            voice = output["voice_id"]
            if not isinstance(voice, str) or not voice.strip() or not voice.isprintable() or len(voice) > 256:
                raise ValueError()
            audio = base64.b64decode(output["preview_audio"]["data"], validate=True)
        except (TypeError, KeyError, ValueError):
            raise AppError("voice_design.audio") from None
        return [VoiceDesignPreview(audio, voice)]


@builtin_adapter("qwen-tts")
class QwenVoiceDesign(_BailianVoiceDesign):
    models = QWEN_DESIGN_MODELS


@builtin_adapter("cosyvoice")
class CosyVoiceDesign(_BailianVoiceDesign):
    models = COSY_DESIGN_MODELS
