"""ElevenLabs Voice Design previews. Create only the explicitly selected preview."""

import base64
import json

import requests

from ai.tts.voice_design.cloud import CloudVoiceDesign
from core.adapters import builtin_adapter
from sdk.adapters.voice_design import VoiceDesignPreview, VoiceDesignRequest
from sdk.exception import AppError


# Never forward arbitrary provider messages, headers or user-supplied fields.
_ERROR_CODES = {
    "invalid_api_key": "key",
    "missing_api_key": "key",
    "missing_permissions": "permission",
    "insufficient_permissions": "permission",
    "workspace_access_denied": "permission",
    "feature_not_available": "plan",
    "subscription_required": "plan",
    "paid_plan_required": "plan",
    "quota_exceeded": "credits",
    "insufficient_credits": "credits",
    "detected_unusual_activity": "restricted",
    "rate_limit_exceeded": "quota",
    "concurrent_limit_exceeded": "quota",
}
_HTTP_ERRORS = {401: "unauthorized", 402: "credits", 403: "forbidden"}


def _read_error_code(response: requests.Response) -> str | None:
    raw = bytearray()
    try:
        for chunk in response.iter_content(4096):
            if len(raw) + len(chunk) > 16384:
                return None
            raw.extend(chunk)
        data = json.loads(raw)
    except (ValueError, RecursionError, requests.RequestException):
        return None
    detail = data.get("detail") if isinstance(data, dict) else None
    if isinstance(detail, dict):
        for field in ("code", "status"):
            value = detail.get(field)
            if isinstance(value, str) and value in _ERROR_CODES:
                return value
    return None


@builtin_adapter("elevenlabs-tts")
class ElevenLabsVoiceDesign(CloudVoiceDesign):
    def _http_error(self, response: requests.Response) -> AppError:
        status = response.status_code
        if 400 <= status < 500:
            code = _read_error_code(response)
            kind = _ERROR_CODES[code] if code else _HTTP_ERRORS.get(status)
            if kind:
                diagnostic = f"HTTP {status} · {code}" if code else f"HTTP {status}"
                return AppError(f"voice_design.{kind}", {"diagnostic": diagnostic})
        return super()._http_error(response)

    def create_voice(self, preview_id: str, description: str) -> str:
        result = self.post(
            "/text-to-voice", {"xi-api-key": self.api_key},
            {"generated_voice_id": preview_id, "voice_description": description,
             "voice_name": f"Shinsekai {preview_id[:12]}"},
        )
        voice_id = result.get("voice_id")
        if not isinstance(voice_id, str) or not voice_id.isalnum() or len(voice_id) > 128:
            raise AppError("voice_design.provider")
        return voice_id

    def design(self, request: VoiceDesignRequest) -> list[VoiceDesignPreview]:
        result = self.post(
            "/text-to-voice/design",
            {"xi-api-key": self.api_key},
            {"voice_description": request.description, "text": request.text},
        )
        previews = result.get("previews")
        if not isinstance(previews, list) or not previews or len(previews) > 16:
            raise AppError("voice_design.audio")
        try:
            return [
                VoiceDesignPreview(
                    base64.b64decode(preview["audio_base_64"], validate=True),
                    preview_id=handle if isinstance(handle := preview.get("generated_voice_id"), str)
                    and handle.isalnum() and len(handle) <= 128 else "",
                )
                for preview in previews
            ]
        except (KeyError, TypeError, ValueError):
            raise AppError("voice_design.audio") from None
