"""Host character-aware TTS synthesis use case for the HTTP AI gateway."""

from __future__ import annotations

from dataclasses import dataclass, replace
import io
from pathlib import Path
import threading
from types import SimpleNamespace
from typing import Any
import wave

from application.ai_gateway.tts_runtime import (
    _TTS_CACHE_LOCK,
    get_or_create_tts_manager,
    reset_gateway_tts_cache,
    resolve_tts_runtime_config,
    warmup_gateway_tts,
)
from application.chat.dialog_media.tts_plan import execute_tts_plan, plan_character_tts
from application.runtime.provider_bindings import configure_builtin_runtime_adapters
from config.models.common import is_self_persona_id, is_self_persona_name
from sdk.exception import AppError

_MIME_BY_EXTENSION: dict[str, str] = {
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
    ".flac": "audio/flac",
}

_MAX_TTS_TEXT_LENGTH = 4000


@dataclass(frozen=True, slots=True)
class GatewayTTSResult:
    """Synthesized audio payload and metadata returned by the gateway."""

    audio_bytes: bytes
    mime_type: str
    extension: str
    duration_seconds: float | None
    provider: str
    character_name: str


def _resolve_character(
    config: Any,
    *,
    character_id: str | None,
    character_name: str | None,
) -> tuple[Any, str]:
    req_id = str(character_id or "").strip()
    req_name = str(character_name or "").strip()
    if not req_id and not req_name:
        stub = SimpleNamespace(
            id="",
            name="",
            refer_audio_path="",
            prompt_text="",
            prompt_lang="",
            gpt_model_path="",
            sovits_model_path="",
            speech_speed=1.0,
            voice_references=None,
        )
        return stub, ""

    app_cfg = getattr(config, "config", None)
    characters = list(getattr(app_cfg, "characters", None) or ())

    if req_id:
        for char in characters:
            if str(getattr(char, "id", "") or "").strip() == req_id:
                return char, str(getattr(char, "name", "") or req_id)
        if is_self_persona_id(req_id):
            getter = getattr(config, "get_self_persona", None)
            if callable(getter):
                self_char = getter()
                return self_char, str(getattr(self_char, "name", "") or "self")

    if req_name:
        for char in characters:
            if str(getattr(char, "name", "") or "").strip() == req_name:
                return char, str(getattr(char, "name", "") or req_name)
        lowered = req_name.casefold()
        for char in characters:
            candidate_name = str(getattr(char, "name", "") or "").strip()
            if candidate_name.casefold() == lowered:
                return char, candidate_name
        if is_self_persona_name(req_name):
            getter = getattr(config, "get_self_persona", None)
            if callable(getter):
                self_char = getter()
                return self_char, str(getattr(self_char, "name", "") or req_name)

    raise AppError(
        "ai_gateway.character_not_found",
        params={"character": req_id or req_name},
        fallback_message=f"Character not found: {req_id or req_name}",
        http_status=404,
    )


def _resolve_asset_path(project_root: Path, value: str | Path | None) -> str:
    raw = str(value or "").strip()
    if not raw or raw.startswith(("http://", "https://", "/kaggle/")):
        return raw
    candidate = Path(raw)
    if candidate.is_absolute():
        return str(candidate)
    return str(project_root / candidate)


def _probe_wav_bytes_duration(raw_bytes: bytes) -> float | None:
    try:
        with wave.open(io.BytesIO(raw_bytes), "rb") as handle:
            rate = handle.getframerate()
            frames = handle.getnframes()
            if rate > 0 and frames > 0:
                return round(float(frames) / float(rate), 3)
    except (OSError, wave.Error, EOFError):
        return None
    return None


def _concat_matching_wavs(paths: list[Path]) -> tuple[bytes, float | None] | None:
    params: tuple[int, int, int] | None = None
    pcm_chunks: list[bytes] = []
    total_frames = 0
    for path in paths:
        if path.suffix.lower() != ".wav":
            return None
        try:
            with wave.open(str(path), "rb") as handle:
                sig = (handle.getnchannels(), handle.getsampwidth(), handle.getframerate())
                if sig[0] <= 0 or sig[1] not in (1, 2, 3, 4) or sig[2] <= 0:
                    return None
                if params is None:
                    params = sig
                elif params != sig:
                    return None
                nframes = handle.getnframes()
                pcm_chunks.append(handle.readframes(nframes))
                total_frames += nframes
        except (OSError, wave.Error, EOFError):
            return None

    if params is None:
        return None
    nchannels, sampwidth, framerate = params
    buf = io.BytesIO()
    with wave.open(buf, "wb") as out:
        out.setnchannels(nchannels)
        out.setsampwidth(sampwidth)
        out.setframerate(framerate)
        out.writeframes(b"".join(pcm_chunks))
    duration = round(float(total_frames) / float(framerate), 3) if total_frames > 0 else None
    return buf.getvalue(), duration


def _transcode_paths_to_wav(paths: list[Path]) -> tuple[bytes, float | None]:
    fast_concat = _concat_matching_wavs(paths)
    if fast_concat is not None:
        return fast_concat

    try:
        import av
        import numpy as np
    except ImportError as exc:
        raise AppError(
            "ai_gateway.audio_transcode_unavailable",
            fallback_message="Audio transcoding to WAV requires PyAV and NumPy.",
            http_status=503,
        ) from exc

    target_rate = 24_000
    pcm_parts: list[Any] = []
    resampler = av.AudioResampler(format="s16", layout="mono", rate=target_rate)
    for path in paths:
        with av.open(str(path)) as container:
            if not container.streams.audio:
                continue
            for frame in container.decode(audio=0):
                for out_frame in resampler.resample(frame):
                    arr = out_frame.to_ndarray().reshape(-1).astype(np.int16)
                    if arr.size:
                        pcm_parts.append(arr)
    for out_frame in resampler.resample(None):
        arr = out_frame.to_ndarray().reshape(-1).astype(np.int16)
        if arr.size:
            pcm_parts.append(arr)

    if not pcm_parts:
        raise AppError(
            "ai_gateway.tts_synthesis_failed",
            fallback_message="TTS adapter produced no usable audio.",
            http_status=502,
        )

    joined = np.concatenate(pcm_parts)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(target_rate)
        out.writeframes(joined.tobytes())
    duration = round(float(joined.size) / float(target_rate), 3)
    return buf.getvalue(), duration


def synthesize_gateway_tts(
    *,
    config: Any,
    text: str,
    character_id: str | None = None,
    character_name: str | None = None,
    language: str | None = None,
    speed_factor: float | None = None,
    voice_instruct: str = "",
    tone_tag: str | None = None,
    output_format: str = "native",
    project_root: str | Path | None = None,
    adapter_factory: Any = None,
) -> GatewayTTSResult:
    """Synthesize speech via the host's configured TTS backend and character voice."""
    raw_text = str(text or "")
    if not raw_text.strip():
        raise AppError(
            "ai_gateway.invalid_tts_text",
            fallback_message="text is required for TTS synthesis.",
            http_status=400,
        )
    if len(raw_text) > _MAX_TTS_TEXT_LENGTH:
        raise AppError(
            "ai_gateway.invalid_tts_text",
            params={"maxLength": _MAX_TTS_TEXT_LENGTH},
            fallback_message=f"text exceeds maximum length of {_MAX_TTS_TEXT_LENGTH} characters.",
            http_status=400,
        )

    fmt = str(output_format or "native").strip().lower() or "native"
    if fmt not in {"native", "wav"}:
        raise AppError(
            "ai_gateway.invalid_tts_format",
            params={"format": fmt},
            fallback_message="format must be 'native' or 'wav'.",
            http_status=400,
        )

    resolved_speed: float | None = None
    if speed_factor is not None:
        try:
            resolved_speed = float(speed_factor)
        except (TypeError, ValueError) as exc:
            raise AppError(
                "ai_gateway.invalid_speed_factor",
                fallback_message="speedFactor must be a finite number.",
                http_status=400,
            ) from exc
        if not (0.25 <= resolved_speed <= 4.0):
            raise AppError(
                "ai_gateway.invalid_speed_factor",
                fallback_message="speedFactor must be between 0.25 and 4.0.",
                http_status=400,
            )

    provider, url, factory_kwargs, layout, audio_cache_dir, is_remote = resolve_tts_runtime_config(
        config, project_root=project_root
    )

    factory = adapter_factory
    if factory is None:
        configure_builtin_runtime_adapters()
        from ai.tts.tts_manager import TTSAdapterFactory

        factory = TTSAdapterFactory

    system_config = getattr(getattr(config, "config", None), "system_config", None)
    character, resolved_char_name = _resolve_character(
        config,
        character_id=character_id,
        character_name=character_name,
    )
    plan = plan_character_tts(
        character=character,
        character_name=resolved_char_name,
        speech_text=raw_text,
        path_resolver=lambda p: _resolve_asset_path(layout.project_root, p),
        is_remote=is_remote,
        voice_instruct=str(voice_instruct or ""),
        fallback_leading_tag=(str(tone_tag or "").strip().lower() or None),
    )
    if resolved_speed is not None:
        plan = replace(plan, speed_factor=resolved_speed)
    if not plan.segments:
        raise AppError(
            "ai_gateway.empty_speech_text",
            fallback_message="No speakable text remained after normalization.",
            http_status=400,
        )

    target_lang = (
        str(language or "").strip()
        or str(getattr(system_config, "voice_language", "") or "ja").strip()
        or "ja"
    )

    from filelock import FileLock

    file_lock = None if is_remote else FileLock(str(layout.runtime_dir / "ai_gateway_tts.lock"))
    generated_paths: list[Path] = []

    with _TTS_CACHE_LOCK:
        lock_ctx = file_lock if file_lock is not None else threading.Lock()
        with lock_ctx:
            manager = get_or_create_tts_manager(
                provider=provider,
                url=url,
                factory_kwargs=factory_kwargs,
                audio_cache_dir=audio_cache_dir,
                adapter_factory=factory,
            )
            adapter = getattr(manager, "tts_adapter", None)
            if (
                adapter is not None
                and getattr(adapter, "requires_ref_audio", True)
                and all(not seg.ref_audio_path for seg in plan.segments)
            ):
                raise AppError(
                    "ai_gateway.tts_character_required",
                    fallback_message="Active TTS provider requires a character with reference audio.",
                    http_status=400,
                )
            manager.set_language(target_lang)
            try:
                raw_paths = list(execute_tts_plan(plan, manager=manager, endpoint=url))
                generated_paths = [Path(p) for p in raw_paths if p and Path(p).is_file()]
                if not generated_paths:
                    raise AppError(
                        "ai_gateway.tts_synthesis_failed",
                        fallback_message="TTS adapter produced no usable audio.",
                        http_status=502,
                    )

                if len(generated_paths) == 1 and (
                    fmt == "native" or generated_paths[0].suffix.lower() == ".wav"
                ):
                    audio_path = generated_paths[0]
                    audio_bytes = audio_path.read_bytes()
                    ext = audio_path.suffix.lower() or ".wav"
                    mime = _MIME_BY_EXTENSION.get(ext, "application/octet-stream")
                    duration: float | None = None
                    if ext == ".wav":
                        duration = _probe_wav_bytes_duration(audio_bytes)
                    if duration is None:
                        try:
                            from ai.asr.offline.audio_prosody import probe_audio_duration

                            duration = probe_audio_duration(audio_path)
                        except Exception:
                            duration = None
                else:
                    audio_bytes, duration = _transcode_paths_to_wav(generated_paths)
                    ext = ".wav"
                    mime = "audio/wav"
            finally:
                for path in generated_paths:
                    try:
                        path.unlink(missing_ok=True)
                    except OSError:
                        pass
                for partial in audio_cache_dir.glob("*.part"):
                    try:
                        partial.unlink(missing_ok=True)
                    except OSError:
                        pass

    return GatewayTTSResult(
        audio_bytes=audio_bytes,
        mime_type=mime,
        extension=ext,
        duration_seconds=duration,
        provider=provider,
        character_name=resolved_char_name,
    )


__all__ = [
    "GatewayTTSResult",
    "reset_gateway_tts_cache",
    "synthesize_gateway_tts",
    "warmup_gateway_tts",
]
