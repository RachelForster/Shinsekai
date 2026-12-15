"""Volcengine Doubao TTS adapter: 1.0/2.0 on the V3 unidirectional HTTP API, 3.0 on its own API.

How a line's emotion is voiced depends on the model (see ``doubao_tts_schema``): 3.0 and
official 2.0 voices read ``[tags]``, voices cloned for 2.0 read them out loud and instead take
``<cot>`` tone spans, sent at most two per request and joined.
"""

from __future__ import annotations

import base64
from collections.abc import Mapping
import json
import os
from typing import Any
import uuid

import requests

from ai.tts.adapters.cloud_http import (
    MAX_CLOUD_AUDIO_BYTES,
    audio_format_extension,
    log_cloud_tts_error,
    normalize_cloud_tts_base_url,
    post_tts_audio,
    resolve_character_voice_from_map,
    safe_log_token,
    write_audio_bytes,
)
from ai.tts.adapters.doubao_seed_tts3 import (
    build_tts3_payload,
    decode_tts3_body,
    is_tts3_model,
    pcm_to_wav,
    tts3_url,
)
from ai.tts.adapters.doubao_tone_cues import (
    EXPRESSIVE_MODEL,
    can_join_audio,
    format_tone_segments,
    has_tone_segments,
    join_audio,
    split_tone_requests,
    strip_tone_segments,
)
from ai.tts.adapters.doubao_tts_schema import (
    CLONE_V2_MODEL_PREFIXES,
    DEFAULT_DOUBAO_TTS_BASE_URL,
    DEFAULT_DOUBAO_TTS_MODEL,
    DEFAULT_DOUBAO_TTS_VOICE,
    RESPONSE_FORMATS,
    SAMPLE_RATES,
    TTS3_DEFAULT_SPEED_SCALE,
    doubao_tts_config_schema,
)
from ai.tts.adapters.doubao_voice_tags import DOUBAO_VOICE_TAG_GROUPS, clean_doubao_voice_tags
from ai.tts.adapters.fish_audio_wire import parse_character_reference_ids
from config.providers.tts_emotion_cues import (
    EMOTION_CUE_INLINE_TAGS,
    EMOTION_CUE_OFF,
    EMOTION_CUE_TONE_SEGMENTS,
    EMOTION_CUE_VOICE_INSTRUCTION,
    pick_emotion_cue_style,
    resolve_emotion_cue_style,
)
from core.adapters import builtin_adapter
from sdk.adapters import TTSAdapter
from sdk.exception.types import AppError
from sdk.logging import get_logger

logger = get_logger(__name__)

_ICL_RESOURCE_ID = "seed-icl-2.0"
_PROVIDER_LABEL = "Doubao"
_PROBE_TEXT = "1"
_STREAM_DONE_CODE = 20000000
# Base64 inflates audio by 4/3 and each V3 packet adds JSON framing, so the raw stream may exceed the audio cap.
_MAX_RAW_STREAM_BYTES = MAX_CLOUD_AUDIO_BYTES * 2
_TTS3, _CLONE_V2, _OFFICIAL_V2 = "tts3", "clone_v2", "official_v2"
_STYLES_BY_KIND: dict[str, tuple[str, ...]] = {
    _TTS3: (EMOTION_CUE_INLINE_TAGS, EMOTION_CUE_OFF),
    _CLONE_V2: (EMOTION_CUE_TONE_SEGMENTS, EMOTION_CUE_OFF),
    _OFFICIAL_V2: (EMOTION_CUE_INLINE_TAGS, EMOTION_CUE_VOICE_INSTRUCTION, EMOTION_CUE_OFF),
}


def _float(value: Any, default: float, low: float, high: float) -> float:
    try:
        return max(low, min(high, float(value)))
    except (TypeError, ValueError):
        return default


def _audio_too_large() -> AppError:
    max_mb = max(1, MAX_CLOUD_AUDIO_BYTES // (1024 * 1024))
    return AppError(
        "tts_audio_too_large",
        params={"provider": _PROVIDER_LABEL, "maxMb": max_mb},
        fallback_message=f"{_PROVIDER_LABEL} TTS audio exceeded the {max_mb} MB size limit.",
        http_status=502,
    )


def _decode_v3_body(raw: bytes) -> tuple[bytes, Any]:
    """Return ``(audio, last_error_code)`` from a V3 body: JSON-lines of base64 chunks, or plain audio."""
    if not raw.lstrip().startswith((b"{", b"data:")):
        if len(raw) > MAX_CLOUD_AUDIO_BYTES:
            raise _audio_too_large()
        return raw, None
    chunks: list[bytes] = []
    decoded_bytes = 0
    last_error_code: Any = None
    for raw_line in raw.split(b"\n"):
        line = raw_line.decode("utf-8", errors="replace").strip()
        if line.startswith("data:"):
            line = line[5:].strip()
        if not line or line == "[DONE]":
            continue
        try:
            packet = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not isinstance(packet, dict):
            continue
        data_b64 = packet.get("data")
        if isinstance(data_b64, str) and data_b64:
            try:
                decoded = base64.b64decode(data_b64)
            except (ValueError, TypeError):
                decoded = b""
            decoded_bytes += len(decoded)
            if decoded_bytes > MAX_CLOUD_AUDIO_BYTES:
                raise _audio_too_large()
            if decoded:
                chunks.append(decoded)
        code = packet.get("code")
        if code == _STREAM_DONE_CODE:
            break
        if code not in (None, 0) and not data_b64:
            last_error_code = code
    return b"".join(chunks), last_error_code


@builtin_adapter("doubao-tts", label="Doubao TTS", order=115)
class DoubaoTtsAdapter(TTSAdapter):
    """Cloud TTS adapter for Volcengine Doubao speech synthesis (Seed-TTS 1.0-3.0 / Seed-ICL)."""

    SERVICE_NAME = "Doubao TTS"
    requires_ref_audio = False

    def __init__(
        self,
        api_key: str = "",
        base_url: str = DEFAULT_DOUBAO_TTS_BASE_URL,
        model: str = DEFAULT_DOUBAO_TTS_MODEL,
        voice: str = DEFAULT_DOUBAO_TTS_VOICE,
        character_voices: str | Mapping[str, Any] = "",
        response_format: str = "mp3",
        sample_rate: int = 24000,
        emotion_cue_style: str = "",
        request_timeout: float = 60.0,
        tts3_similarity_boost: bool = True,
        tts3_shared_context: bool = True,
        tts3_fidelity_boost: bool = False,
        tts3_speed_scale: float = TTS3_DEFAULT_SPEED_SCALE,
        tts3_pitch: int = 0,
        tts3_volume: float = 1.0,
        enable_voice_instruction: bool | None = None,
        enable_inline_tags: bool | None = None,
        **_ignored: Any,
    ) -> None:
        """Saved ``emotion_cue_two_step`` / ``stage_cue_motion`` keys of older configs land in ``_ignored``.

        ``enable_voice_instruction`` / ``enable_inline_tags`` are the switches of older saved
        configs; they only pick ``emotion_cue_style`` when it is not given."""
        self.api_key = str(api_key or os.environ.get("DOUBAO_TTS_API_KEY", "")).strip()
        self.base_url = normalize_cloud_tts_base_url(base_url, DEFAULT_DOUBAO_TTS_BASE_URL)
        self.model = str(model or DEFAULT_DOUBAO_TTS_MODEL).strip() or DEFAULT_DOUBAO_TTS_MODEL
        self.voice = str(voice or DEFAULT_DOUBAO_TTS_VOICE).strip() or DEFAULT_DOUBAO_TTS_VOICE
        self.character_voices = parse_character_reference_ids(character_voices)
        self._override_voice = ""
        clean_fmt = str(response_format or "mp3").strip().lower()
        self.response_format = clean_fmt if clean_fmt in RESPONSE_FORMATS else "mp3"
        try:
            sr = int(sample_rate)
        except (TypeError, ValueError):
            sr = 24000
        self.sample_rate = sr if sr in SAMPLE_RATES else 24000
        self.emotion_cue_style = resolve_emotion_cue_style(
            emotion_cue_style,
            enable_inline_tags=enable_inline_tags,
            enable_voice_instruction=enable_voice_instruction,
        )
        self.request_timeout = max(5.0, float(request_timeout))
        self.tts3_similarity_boost = bool(tts3_similarity_boost)
        self.tts3_shared_context = bool(tts3_shared_context)
        self.tts3_fidelity_boost = bool(tts3_fidelity_boost)
        self.tts3_speed_scale = _float(tts3_speed_scale, TTS3_DEFAULT_SPEED_SCALE, 0.5, 2.0)
        self.tts3_pitch = int(_float(tts3_pitch, 0, -12, 12))
        self.tts3_volume = _float(tts3_volume, 1.0, 0.5, 2.0)
        self._tts3_sessions: dict[str, str] = {}
        self._session = requests.Session()

    @classmethod
    def get_config_schema(cls) -> dict[str, dict[str, Any]]:
        return doubao_tts_config_schema()

    @property
    def output_audio_extension(self) -> str:
        if self.response_format == "ogg_opus":
            return ".ogg"
        return audio_format_extension(self.response_format)

    def _resource_for(self, voice: str, model: Any = None) -> str:
        """The resource ID / model a request for ``voice`` goes to."""
        resource_id = str(model or self.model).strip() or self.model
        if voice.startswith("S_") and resource_id.lower().startswith("seed-tts") and not is_tts3_model(resource_id):
            resource_id = _ICL_RESOURCE_ID
        return resource_id

    @staticmethod
    def _kind(resource_id: str) -> str:
        if is_tts3_model(resource_id):
            return _TTS3
        return _CLONE_V2 if resource_id.lower().startswith(CLONE_V2_MODEL_PREFIXES) else _OFFICIAL_V2

    def _style_for(self, voice: str, resource_id: str) -> str:
        """The saved style if this model can use it, else the model's own (see the schema)."""
        return pick_emotion_cue_style(self.emotion_cue_style, _STYLES_BY_KIND[self._kind(resource_id)])

    @property
    def active_emotion_cue_style(self) -> str:
        return self._style_for(self.voice, self._resource_for(self.voice))

    @property
    def supports_voice_instruction(self) -> bool:
        return self.active_emotion_cue_style == EMOTION_CUE_VOICE_INSTRUCTION

    @property
    def supports_inline_voice_tags(self) -> bool:
        return self.active_emotion_cue_style == EMOTION_CUE_INLINE_TAGS

    @property
    def supports_tone_segments(self) -> bool:
        return self.active_emotion_cue_style == EMOTION_CUE_TONE_SEGMENTS

    @property
    def inline_voice_tag_groups(self) -> Mapping[str, tuple[str, ...]]:
        return DOUBAO_VOICE_TAG_GROUPS if self.supports_inline_voice_tags else {}

    @staticmethod
    def format_tone_segments(segments: list[tuple[str, str]]) -> str:
        """The voiced text for ``(tone, text)`` spans, as ``generate_speech`` reads it."""
        return format_tone_segments(segments)

    @property
    def two_step_emotion_cues(self) -> bool:
        # Fixed: the two-step request is what Doubao always used by default (the removed switch defaulted on).
        return True

    @property
    def two_step_sprite_motion(self) -> bool:
        # Fixed: the removed ``stage_cue_motion`` switch defaulted on.
        return True

    def stop_server(self) -> None:
        try:
            self._session.close()
        except Exception:
            pass

    def wait_until_ready(self, timeout_seconds: float | None = None) -> None:
        if not self.api_key:
            raise ValueError("Doubao TTS API Key is required.")
        return None

    def generate_speech(
        self,
        text: str,
        file_path: str | None = None,
        **kwargs: Any,
    ) -> str | None:
        active_voice = resolve_character_voice_from_map(
            kwargs,
            override_voice=self._override_voice,
            character_voices=self.character_voices,
            default_voice=self.voice,
        )
        resource_id = self._resource_for(active_voice, kwargs.get("model"))
        style = self._style_for(active_voice, resource_id)
        keep_tags = style == EMOTION_CUE_INLINE_TAGS
        raw_text = str(text or "")
        tone_text = ""
        if style == EMOTION_CUE_TONE_SEGMENTS and has_tone_segments(raw_text):
            tone_text = clean_doubao_voice_tags(raw_text, keep_tags=False)
        clean_text = clean_doubao_voice_tags(strip_tone_segments(raw_text), keep_tags=keep_tags)
        if not clean_text:
            return None
        if not self.api_key:
            logger.warning("Doubao TTS API key is empty.")
            return None

        speed_factor = _float(kwargs.get("speed_factor") or 1.0, 1.0, 0.5, 2.0)
        instruct = str(kwargs.get("voice_instruct") or "").strip() if style == EMOTION_CUE_VOICE_INSTRUCTION else ""

        if self._kind(resource_id) == _TTS3:
            audio_bytes, error_code = self._request_tts3(clean_text, active_voice, resource_id, speed_factor, keep_tags)
        else:
            audio_bytes, error_code = None, None
            if tone_text:
                audio_bytes = self._tone_audio(tone_text, active_voice, resource_id, speed_factor)
            if audio_bytes is None:
                audio_bytes, error_code = self._request_v2(clean_text, active_voice, resource_id, speed_factor, instruct)
        if audio_bytes is None:
            return None
        return self._write_audio(audio_bytes, error_code, file_path)

    def _build_payload(
        self,
        text: str,
        voice: str,
        speed_factor: float,
        instruct: str,
        *,
        tone_segments: bool = False,
    ) -> dict[str, Any]:
        speech_rate = max(-50, min(100, int(round((speed_factor - 1.0) * 100))))
        additions: dict[str, Any] = {"disable_markdown_filter": True}
        if instruct:
            additions["context_texts"] = [instruct]
        if tone_segments:
            additions["use_tag_parser"] = True
        req_params: dict[str, Any] = {
            "text": text,
            "speaker": voice,
            "audio_params": {
                "format": self.response_format,
                "sample_rate": self.sample_rate,
                "speech_rate": speech_rate,
            },
            "additions": json.dumps(additions, ensure_ascii=False),
        }
        if tone_segments:
            req_params["model"] = EXPRESSIVE_MODEL
        return {"user": {"uid": "shinsekai"}, "req_params": req_params}

    def _request_v2(
        self,
        text: str,
        voice: str,
        resource_id: str,
        speed_factor: float,
        instruct: str,
        *,
        tone_segments: bool = False,
    ) -> tuple[bytes | None, Any]:
        """One request on the 1.0/2.0 API; ``(None, None)`` when the request itself failed."""
        headers = {
            "Content-Type": "application/json",
            "X-Api-Key": self.api_key,
            "X-Api-Resource-Id": resource_id,
            "X-Api-Request-Id": str(uuid.uuid4()),
        }
        try:
            raw = post_tts_audio(
                self.base_url,
                provider=_PROVIDER_LABEL,
                headers=headers,
                timeout=self.request_timeout,
                json_payload=self._build_payload(text, voice, speed_factor, instruct, tone_segments=tone_segments),
                session=self._session,
                max_bytes=_MAX_RAW_STREAM_BYTES,
            )
            return _decode_v3_body(raw)
        except AppError as exc:
            logger.warning("Doubao TTS failed (%s)", exc.error_code)
            return None, None

    def _tone_audio(self, text: str, voice: str, resource_id: str, speed_factor: float) -> bytes | None:
        """A line of tone spans, at most two per request, joined; ``None`` to voice it plainly."""
        pieces = split_tone_requests(text)
        if len(pieces) > 1 and not can_join_audio(self.response_format):
            pieces = [text]
        parts: list[bytes] = []
        for piece in pieces:
            audio, _code = self._request_v2(piece, voice, resource_id, speed_factor, "", tone_segments=True)
            if not audio:
                logger.warning("Doubao tone span request failed; the line is voiced plainly")
                return None
            parts.append(audio)
        return join_audio(parts, self.response_format)

    def _request_tts3(
        self,
        text: str,
        voice: str,
        model: str,
        speed_factor: float,
        inline_tags: bool,
    ) -> tuple[bytes | None, Any]:
        """Synthesize on Seed-TTS 3.0; ``(None, None)`` when the request itself failed."""
        headers = {
            "Content-Type": "application/json",
            "X-Api-Key": self.api_key,
            "X-Request-Id": str(uuid.uuid4()),
        }
        session_id = ""
        if self.tts3_shared_context:
            session_id = self._tts3_sessions.setdefault(voice, str(uuid.uuid4()))
        payload = build_tts3_payload(
            text,
            model=model,
            response_format=self.response_format,
            sample_rate=self.sample_rate,
            speed_factor=speed_factor * self.tts3_speed_scale,
            instruct="",
            inline_tags=inline_tags,
            pitch=self.tts3_pitch,
            volume=self.tts3_volume,
            similarity_boost=self.tts3_similarity_boost and voice.startswith(("S_", "icl_")),
            fidelity_boost=self.tts3_fidelity_boost,
            session_id=session_id,
        )
        try:
            raw = post_tts_audio(
                tts3_url(voice),
                provider=_PROVIDER_LABEL,
                headers=headers,
                timeout=(min(10.0, self.request_timeout), self.request_timeout),
                json_payload=payload,
                session=self._session,
                max_bytes=_MAX_RAW_STREAM_BYTES,
            )
            audio_bytes, error_code = decode_tts3_body(raw, max_bytes=MAX_CLOUD_AUDIO_BYTES)
        except AppError as exc:
            logger.warning("Doubao TTS failed (%s)", exc.error_code)
            return None, None
        except OverflowError:
            logger.warning("Doubao TTS failed (%s)", _audio_too_large().error_code)
            return None, None
        if audio_bytes and self.response_format == "wav":
            audio_bytes = pcm_to_wav(audio_bytes, self.sample_rate)
        return audio_bytes, error_code

    def _write_audio(self, audio_bytes: bytes, error_code: Any, file_path: str | None) -> str | None:
        if not audio_bytes:
            if error_code is not None:
                # Only the numeric code is logged: provider messages can echo the requested dialogue.
                log_cloud_tts_error(
                    _PROVIDER_LABEL,
                    event="tts.cloud.stream_error",
                    provider_code=safe_log_token(error_code),
                )
            logger.warning("Doubao TTS returned empty audio payload.")
            return None
        try:
            return write_audio_bytes(
                audio_bytes,
                file_path,
                default_name=f"temp_doubao_tts{self.output_audio_extension}",
                require_riff=(self.response_format == "wav"),
            )
        except Exception as exc:
            logger.warning("Doubao TTS failed (%s)", type(exc).__name__)
            return None

    def probe_model(self, model: str, voice: str = "") -> bool:
        """Whether ``model`` gives audio for ``voice`` (default: the saved one) in one short request.

        The model is sent as given: a cloned voice is not moved to the clone resource ID."""
        active_voice = str(voice or self.voice).strip()
        clean = str(model or "").strip()
        if not (self.api_key and active_voice and clean):
            return False
        if is_tts3_model(clean):
            audio, _code = self._request_tts3(_PROBE_TEXT, active_voice, clean, 1.0, False)
        else:
            audio, _code = self._request_v2(_PROBE_TEXT, active_voice, clean, 1.0, "")
        return bool(audio)

    def switch_model(self, model_info: dict[str, Any] | None) -> None:
        if not isinstance(model_info, dict):
            return
        if "model" in model_info:
            next_model = str(model_info.get("model") or "").strip()
            if next_model:
                self.model = next_model
        if "voice" in model_info:
            self._override_voice = str(model_info.get("voice") or "").strip()
        elif "character_name" in model_info:
            char_name = str(model_info.get("character_name") or "").strip()
            self._override_voice = self.character_voices.get(char_name, "")
