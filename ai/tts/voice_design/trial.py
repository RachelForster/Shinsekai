"""Trial against an already running local Qwen3 GGUF server."""

import base64

import requests

from ai.tts.adapters.qwen3_tts_discovery import _normalize_qwen3_tts_lang
from ai.tts.voice_design.audio import normalize_sample
from sdk.exception import AppError


def trial_reference(url: str, audio: bytes, text: str, lang: str) -> bytes:
    payload = {
        "input": text,
        "response_format": "wav",
        "speaker_ref_b64": base64.b64encode(audio).decode("ascii"),
        "lang": _normalize_qwen3_tts_lang(lang),
    }
    with requests.Session() as client:
        client.trust_env = False
        try:
            with client.post(
                url.rstrip("/") + "/v1/audio/speech", json=payload,
                allow_redirects=False, timeout=(5, 60), stream=True,
            ) as response:
                if response.status_code != 200:
                    raise AppError("voice_design.trial")
                data = bytearray()
                for chunk in response.iter_content(65536):
                    data.extend(chunk)
                    if len(data) > 6 * 1024 * 1024:
                        raise AppError("voice_design.audio")
                return normalize_sample(bytes(data))
        except requests.RequestException:
            raise AppError("voice_design.trial") from None
