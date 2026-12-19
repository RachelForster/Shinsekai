"""Host AI capabilities gateway for plugins and external clients."""

from __future__ import annotations

from application.ai_gateway.capabilities import inspect_ai_capabilities
from application.ai_gateway.describe_vision import (
    MAX_VISION_IMAGE_BYTES,
    GatewayVisionResult,
    describe_gateway_vision,
    sniff_image_mime_type,
)
from application.ai_gateway.generate_t2i import (
    MAX_T2I_REFERENCE_BYTES,
    GatewayT2IResult,
    generate_gateway_t2i,
)
from application.ai_gateway.run_llm import (
    GatewayLLMDelta,
    GatewayLLMResult,
    complete_gateway_llm,
    stream_gateway_llm,
)
from application.ai_gateway.synthesize_tts import (
    GatewayTTSResult,
    reset_gateway_tts_cache,
    synthesize_gateway_tts,
    warmup_gateway_tts,
)
from application.ai_gateway.transcribe_asr import (
    MAX_ASR_AUDIO_BYTES,
    GatewayASRResult,
    transcribe_gateway_asr,
)

__all__ = [
    "GatewayASRResult",
    "GatewayLLMDelta",
    "GatewayLLMResult",
    "GatewayT2IResult",
    "GatewayTTSResult",
    "GatewayVisionResult",
    "MAX_ASR_AUDIO_BYTES",
    "MAX_T2I_REFERENCE_BYTES",
    "MAX_VISION_IMAGE_BYTES",
    "complete_gateway_llm",
    "describe_gateway_vision",
    "generate_gateway_t2i",
    "inspect_ai_capabilities",
    "reset_gateway_tts_cache",
    "sniff_image_mime_type",
    "stream_gateway_llm",
    "synthesize_gateway_tts",
    "transcribe_gateway_asr",
    "warmup_gateway_tts",
]
