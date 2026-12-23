"""Shared Beijing endpoints for Qwen-Audio-TTS and CosyVoice 3.5."""

import re

from ai.tts.adapters.cloud_http import download_tts_audio_bytes, post_tts_json
from sdk.exception import AppError


def bailian_root(endpoint: str) -> str:
    # Both older chat routes and the workspace-specific TTS route can be configured.
    match = re.fullmatch(
        r"(https://(?:dashscope\.aliyuncs\.com|[a-zA-Z0-9-]+\.cn-beijing\.maas\.aliyuncs\.com))"
        r"(?:/api/v1(?:/services/aigc/multimodal-generation/generation|/tts/cosyvoice"
        r"|/services/audio/tts/SpeechSynthesizer)?)?/?",
        endpoint,
    )
    return match[1] + "/api/v1/services/audio/tts" if match else ""


def synthesize_designed_voice(endpoint, api_key, model, voice, text, timeout):
    root = bailian_root(endpoint)
    if not root:
        raise AppError("voice_design.config")
    data = post_tts_json(
        root + "/SpeechSynthesizer", provider="DashScope",
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        timeout=timeout,
        json_payload={
            "model": model, "input": {"text": text, "voice": voice, "format": "wav", "sample_rate": 24000},
        },
    )
    url = data["output"]["audio"]["url"]
    return download_tts_audio_bytes(url, provider="DashScope", timeout=timeout, max_redirects=0)
