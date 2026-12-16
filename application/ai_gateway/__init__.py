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
from application.ai_gateway.stream_asr import (
    DEFAULT_STREAM_ASR_TTL_SEC,
    MAX_STREAM_ASR_CHUNK_BYTES,
    MAX_STREAM_ASR_SESSIONS,
    TARGET_STREAM_ASR_SAMPLE_RATE,
    OfflineWindowStreamingAdapter,
    StreamingASRRegistry,
    StreamingASRSession,
    get_streaming_asr_registry,
    resample_pcm16_to_16k_mono,
    reset_streaming_asr_registry,
)
from application.ai_gateway.stream_events import StreamEvent, StreamEventBus
from application.ai_gateway.stream_vision import (
    DEFAULT_STREAM_VISION_TTL_SEC,
    DEFAULT_VISION_CHANGE_THRESHOLD,
    DEFAULT_VISION_INTERVAL_MS,
    MAX_STREAM_VISION_SESSIONS,
    StreamingVisionRegistry,
    StreamingVisionSession,
    VisionStreamResult,
    get_streaming_vision_registry,
    reset_streaming_vision_registry,
)
from application.ai_gateway.synthesize_tts import (
    GatewayTTSResult,
    reset_gateway_tts_cache,
    synthesize_gateway_tts,
)
from application.ai_gateway.transcribe_asr import (
    MAX_ASR_AUDIO_BYTES,
    GatewayASRResult,
    transcribe_gateway_asr,
)

__all__ = [
    "DEFAULT_STREAM_ASR_TTL_SEC",
    "DEFAULT_STREAM_VISION_TTL_SEC",
    "DEFAULT_VISION_CHANGE_THRESHOLD",
    "DEFAULT_VISION_INTERVAL_MS",
    "GatewayASRResult",
    "GatewayLLMDelta",
    "GatewayLLMResult",
    "GatewayT2IResult",
    "GatewayTTSResult",
    "GatewayVisionResult",
    "MAX_ASR_AUDIO_BYTES",
    "MAX_STREAM_ASR_CHUNK_BYTES",
    "MAX_STREAM_ASR_SESSIONS",
    "MAX_STREAM_VISION_SESSIONS",
    "MAX_T2I_REFERENCE_BYTES",
    "MAX_VISION_IMAGE_BYTES",
    "OfflineWindowStreamingAdapter",
    "StreamEvent",
    "StreamEventBus",
    "StreamingASRRegistry",
    "StreamingASRSession",
    "StreamingVisionRegistry",
    "StreamingVisionSession",
    "TARGET_STREAM_ASR_SAMPLE_RATE",
    "VisionStreamResult",
    "complete_gateway_llm",
    "describe_gateway_vision",
    "generate_gateway_t2i",
    "get_streaming_asr_registry",
    "get_streaming_vision_registry",
    "inspect_ai_capabilities",
    "resample_pcm16_to_16k_mono",
    "reset_gateway_tts_cache",
    "reset_streaming_asr_registry",
    "reset_streaming_vision_registry",
    "sniff_image_mime_type",
    "stream_gateway_llm",
    "synthesize_gateway_tts",
    "transcribe_gateway_asr",
]
