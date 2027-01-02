"""Host offline ASR transcription use case for the HTTP AI gateway."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
import tempfile
import threading
from typing import Any

from sdk.exception import AppError

MAX_ASR_AUDIO_BYTES = 32 * 1024 * 1024
_ASR_LOCK = threading.Lock()


@dataclass(frozen=True, slots=True)
class GatewayASRResult:
    """Serialized offline ASR transcript, emotion, and acoustic prosody output."""

    transcript: str
    language: str
    emotion: str
    emotion_confidence: float
    emotion_scores: dict[str, float] = field(default_factory=dict)
    audio_event: str = ""
    duration_seconds: float = 0.0
    provider: str = ""
    prosody: dict[str, Any] | None = None

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "transcript": self.transcript,
            "language": self.language,
            "emotion": self.emotion,
            "emotionConfidence": self.emotion_confidence,
            "emotionScores": dict(self.emotion_scores),
            "audioEvent": self.audio_event,
            "durationSeconds": self.duration_seconds,
            "provider": self.provider,
        }
        if self.prosody is not None:
            payload["prosody"] = dict(self.prosody)
        return payload


def _serialize_prosody(prosody: Any) -> dict[str, Any] | None:
    if prosody is None:
        return None
    return {
        "durationSeconds": prosody.duration_seconds,
        "rmsDbfs": prosody.rms_dbfs,
        "peak": prosody.peak,
        "clipRatio": prosody.clip_ratio,
        "voicedRatio": prosody.voiced_ratio,
        "edgeRmsDbfs": prosody.edge_rms_dbfs,
        "pitchHzMedian": prosody.pitch_hz_median,
        "pitchHzStd": prosody.pitch_hz_std,
        "energyDynamicRangeDb": prosody.energy_dynamic_range_db,
        "summary": prosody.summary() if callable(getattr(prosody, "summary", None)) else "",
    }


def transcribe_gateway_asr(
    *,
    audio_bytes: bytes,
    filename: str = "audio.wav",
    language: str = "auto",
    provider: str | None = None,
    include_prosody: bool = True,
    adapter_getter: Any = None,
) -> GatewayASRResult:
    """Decode and transcribe an uploaded/encoded audio clip using offline ASR."""
    if not audio_bytes:
        raise AppError(
            "ai_gateway.invalid_audio",
            fallback_message="Audio payload is empty.",
            http_status=400,
        )
    if len(audio_bytes) > MAX_ASR_AUDIO_BYTES:
        raise AppError(
            "ai_gateway.payload_too_large",
            params={"maxBytes": MAX_ASR_AUDIO_BYTES},
            fallback_message="Audio clip exceeds maximum allowed size (32 MiB).",
            http_status=413,
        )

    from ai.asr.offline.audio_prosody import AUDIO_EXTENSIONS
    from ai.asr.offline.registry import (
        DEFAULT_OFFLINE_ASR_PROVIDER,
        configure_builtin_offline_asr_adapters,
        get_offline_asr_adapter,
    )

    if adapter_getter is None:
        configure_builtin_offline_asr_adapters()

    raw_ext = Path(str(filename or "audio.wav")).suffix.lower()
    supported_exts = AUDIO_EXTENSIONS | {".webm"}
    ext = raw_ext if raw_ext in supported_exts else ".wav"
    resolved_provider = str(provider or "").strip() or DEFAULT_OFFLINE_ASR_PROVIDER
    resolved_lang = str(language or "").strip() or "auto"

    with tempfile.TemporaryDirectory(prefix="shinsekai_asr_") as tmpdir:
        clip_path = Path(tmpdir) / f"clip{ext}"
        clip_path.write_bytes(audio_bytes)

        with _ASR_LOCK:
            try:
                adapter = (
                    adapter_getter(resolved_provider)
                    if callable(adapter_getter)
                    else get_offline_asr_adapter(resolved_provider)
                )
            except (KeyError, ValueError) as exc:
                raise AppError(
                    "ai_gateway.asr_provider_not_found",
                    params={"provider": resolved_provider},
                    fallback_message=f"Unknown offline ASR provider: {resolved_provider}",
                    http_status=400,
                ) from exc
            except (FileNotFoundError, ImportError, RuntimeError) as exc:
                raise AppError(
                    "ai_gateway.asr_unavailable",
                    params={"provider": resolved_provider},
                    fallback_message=str(exc),
                    http_status=503,
                ) from exc

            try:
                result = adapter.transcribe_file(clip_path, language=resolved_lang)
            except (FileNotFoundError, ImportError, RuntimeError) as exc:
                raise AppError(
                    "ai_gateway.asr_unavailable",
                    params={"provider": resolved_provider},
                    fallback_message=str(exc),
                    http_status=503,
                ) from exc
            except ValueError as exc:
                raise AppError(
                    "ai_gateway.invalid_audio",
                    fallback_message=str(exc),
                    http_status=400,
                ) from exc

    prosody = _serialize_prosody(getattr(result, "prosody", None)) if include_prosody else None
    return GatewayASRResult(
        transcript=str(getattr(result, "transcript", "") or ""),
        language=str(getattr(result, "language", "") or ""),
        emotion=str(getattr(result, "emotion", "") or ""),
        emotion_confidence=float(getattr(result, "emotion_confidence", 0.0) or 0.0),
        emotion_scores={
            str(k): float(v)
            for k, v in (getattr(result, "emotion_scores", None) or {}).items()
        },
        audio_event=str(getattr(result, "audio_event", "") or ""),
        duration_seconds=float(getattr(result, "duration_seconds", 0.0) or 0.0),
        provider=resolved_provider,
        prosody=prosody,
    )


__all__ = [
    "GatewayASRResult",
    "MAX_ASR_AUDIO_BYTES",
    "transcribe_gateway_asr",
]
