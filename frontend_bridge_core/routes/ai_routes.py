"""HTTP bridge routes for host AI capabilities (/api/ai/*)."""

from __future__ import annotations

import base64
from collections.abc import Mapping
from http import HTTPStatus
import time
import uuid

from application.ai_gateway import (
    MAX_ASR_AUDIO_BYTES,
    MAX_T2I_REFERENCE_BYTES,
    MAX_VISION_IMAGE_BYTES,
    complete_gateway_llm,
    describe_gateway_vision,
    generate_gateway_t2i,
    inspect_ai_capabilities,
    stream_gateway_llm,
    synthesize_gateway_tts,
    transcribe_gateway_asr,
)
from frontend_bridge_core.routes.ai_payloads import (
    EXT_BY_AUDIO_MIME,
    decode_base64_payload,
    iter_openai_sse_chunks,
    optional_float,
    optional_int,
    require_config_manager,
    resolve_project_root,
    validate_response_format,
)
from frontend_bridge_core.routes.router import (
    ApiRequest,
    BodyKind,
    BytesResponse,
    JsonResponse,
    Route,
    StreamResponse,
)

_LLM_PASSTHROUGH_PARAMS = (
    "top_p",
    "stop",
    "presence_penalty",
    "frequency_penalty",
    "repetition_penalty",
    "response_format",
    "seed",
)


def _max_base64_json_body_bytes(raw_binary_limit: int, *, overhead_bytes: int = 256 * 1024) -> int:
    """Compute a pre-decode JSON body byte limit accounting for base64 expansion and envelope fields."""
    return ((raw_binary_limit + 2) // 3) * 4 + overhead_bytes


_MAX_LLM_BODY_BYTES = 32 * 1024 * 1024
_MAX_TTS_BODY_BYTES = 1 * 1024 * 1024
_MAX_VISION_BODY_BYTES = _max_base64_json_body_bytes(MAX_VISION_IMAGE_BYTES)
_MAX_ASR_BODY_BYTES = _max_base64_json_body_bytes(MAX_ASR_AUDIO_BYTES)
_MAX_T2I_BODY_BYTES = _max_base64_json_body_bytes(MAX_T2I_REFERENCE_BYTES)


def _ai_capabilities(request: ApiRequest) -> JsonResponse:
    config = getattr(request.state, "config_manager", None)
    return JsonResponse(inspect_ai_capabilities(config))


def _ai_llm_chat_completions(request: ApiRequest) -> JsonResponse | StreamResponse:
    config = require_config_manager(request)
    body = request.body
    messages = body.get("messages")
    model = body.get("model")
    stream = bool(body.get("stream", False))
    temperature = optional_float(body.get("temperature"), field_name="temperature")
    max_tokens = optional_int(body.get("max_tokens"), field_name="max_tokens")
    extra_params = {
        key: body[key]
        for key in _LLM_PASSTHROUGH_PARAMS
        if key in body and body[key] is not None
    }

    completion_id = f"chatcmpl-{uuid.uuid4().hex[:24]}"
    created = int(time.time())

    if not stream:
        result = complete_gateway_llm(
            config=config,
            messages=messages if isinstance(messages, list) else [],
            temperature=temperature,
            max_tokens=max_tokens,
            model=str(model) if model is not None else None,
            extra_params=extra_params,
        )
        message_payload: dict[str, object] = {
            "role": "assistant",
            "content": result.content,
        }
        if result.reasoning:
            message_payload["reasoning_content"] = result.reasoning
        return JsonResponse(
            {
                "id": completion_id,
                "object": "chat.completion",
                "created": created,
                "model": result.model or result.provider or "shinsekai-host",
                "provider": result.provider,
                "choices": [
                    {
                        "index": 0,
                        "message": message_payload,
                        "finish_reason": result.finish_reason,
                    }
                ],
                "usage": None,
            }
        )

    provider, resolved_model, deltas = stream_gateway_llm(
        config=config,
        messages=messages if isinstance(messages, list) else [],
        temperature=temperature,
        max_tokens=max_tokens,
        model=str(model) if model is not None else None,
        extra_params=extra_params,
    )
    reported_model = resolved_model or provider or "shinsekai-host"
    return StreamResponse(
        chunks=iter_openai_sse_chunks(
            completion_id=completion_id,
            created=created,
            provider=provider,
            model=reported_model,
            deltas=deltas,
        ),
        content_type="text/event-stream; charset=utf-8",
        headers={
            "X-Ai-Provider": provider,
            "X-Ai-Model": reported_model,
        },
    )


def _ai_tts_synthesize(request: ApiRequest) -> BytesResponse | JsonResponse:
    config = require_config_manager(request)
    body = request.body
    response_format = validate_response_format(
        body.get("responseFormat") if "responseFormat" in body else body.get("response_format")
    )
    raw_speed = body.get("speedFactor") if "speedFactor" in body else body.get("speed_factor")
    result = synthesize_gateway_tts(
        config=config,
        text=str(body.get("text") or ""),
        character_id=body.get("characterId") if "characterId" in body else body.get("character_id"),
        character_name=(
            body.get("characterName") if "characterName" in body else body.get("character_name")
        ),
        language=body.get("language"),
        speed_factor=optional_float(raw_speed, field_name="speedFactor"),
        voice_instruct=str(
            body.get("voiceInstruct") or body.get("voice_instruct") or ""
        ),
        tone_tag=body.get("toneTag") if "toneTag" in body else body.get("tone_tag"),
        output_format=str(body.get("format") or "native"),
        project_root=resolve_project_root(request),
    )

    if response_format == "base64":
        return JsonResponse(
            {
                "audioBase64": base64.b64encode(result.audio_bytes).decode("ascii"),
                "mimeType": result.mime_type,
                "extension": result.extension,
                "durationSeconds": result.duration_seconds,
                "provider": result.provider,
                "characterName": result.character_name,
            }
        )

    headers: dict[str, str] = {"X-Ai-Provider": result.provider}
    if result.duration_seconds is not None:
        headers["X-Audio-Duration"] = str(result.duration_seconds)
    return BytesResponse(
        data=result.audio_bytes,
        content_type=result.mime_type,
        status=HTTPStatus.OK,
        headers=headers,
    )


def _ai_vision_describe(request: ApiRequest) -> JsonResponse:
    config = require_config_manager(request)
    body = request.body
    raw_image = (
        body.get("imageBase64")
        or body.get("image_base64")
        or body.get("imageDataUrl")
        or body.get("image_data_url")
        or body.get("imageUrl")
        or body.get("image_url")
    )
    image_bytes, uri_mime = decode_base64_payload(
        raw_image,
        field_name="imageBase64",
        max_bytes=MAX_VISION_IMAGE_BYTES,
        allow_remote_rejection=True,
    )
    mime_type = str(body.get("mimeType") or body.get("mime_type") or uri_mime or "").strip()
    result = describe_gateway_vision(
        config=config,
        image_bytes=image_bytes,
        mime_type=mime_type,
        prompt=str(body.get("prompt") or ""),
        provider=str(body.get("provider") or "").strip() or None,
    )
    return JsonResponse(
        {
            "description": result.description,
            "provider": result.provider,
            "model": result.model,
            "mode": result.mode,
        }
    )


def _ai_asr_transcribe(request: ApiRequest) -> JsonResponse:
    body = request.body
    raw_audio = (
        body.get("audioBase64")
        or body.get("audio_base64")
        or body.get("audioDataUrl")
        or body.get("audio_data_url")
    )
    audio_bytes, uri_mime = decode_base64_payload(
        raw_audio,
        field_name="audioBase64",
        max_bytes=MAX_ASR_AUDIO_BYTES,
    )
    raw_filename = str(body.get("filename") or "").strip()
    mime_type = str(body.get("mimeType") or body.get("mime_type") or uri_mime or "").strip().lower()
    if not raw_filename:
        raw_filename = f"audio{EXT_BY_AUDIO_MIME.get(mime_type, '.wav')}"
    include_prosody = bool(
        body["includeProsody"]
        if "includeProsody" in body
        else body.get("include_prosody", True)
    )
    result = transcribe_gateway_asr(
        audio_bytes=audio_bytes,
        filename=raw_filename,
        language=str(body.get("language") or "auto"),
        provider=str(body.get("provider") or "").strip() or None,
        include_prosody=include_prosody,
    )
    return JsonResponse(result.to_dict())


def _ai_t2i_generate(request: ApiRequest) -> BytesResponse | JsonResponse:
    config = require_config_manager(request)
    body = request.body
    response_format = validate_response_format(
        body.get("responseFormat") if "responseFormat" in body else body.get("response_format")
    )
    raw_ref = (
        body.get("referenceImageBase64")
        or body.get("reference_image_base64")
        or body.get("referenceImageDataUrl")
        or body.get("reference_image_data_url")
    )
    ref_bytes: bytes | None = None
    ref_mime = ""
    if raw_ref is not None and str(raw_ref).strip():
        ref_bytes, ref_mime = decode_base64_payload(
            raw_ref,
            field_name="referenceImageBase64",
            max_bytes=MAX_T2I_REFERENCE_BYTES,
            allow_remote_rejection=True,
        )

    raw_extra = body.get("extraParams") if "extraParams" in body else body.get("extra_params")
    extra_params = dict(raw_extra) if isinstance(raw_extra, Mapping) else None

    result = generate_gateway_t2i(
        config=config,
        prompt=str(body.get("prompt") or ""),
        negative_prompt=str(body.get("negativePrompt") or body.get("negative_prompt") or ""),
        provider=str(body.get("provider") or "").strip() or None,
        width=optional_int(body.get("width"), field_name="width"),
        height=optional_int(body.get("height"), field_name="height"),
        steps=optional_int(body.get("steps"), field_name="steps"),
        seed=optional_int(body.get("seed"), field_name="seed"),
        reference_image_bytes=ref_bytes,
        reference_image_mime=ref_mime,
        extra_params=extra_params,
        project_root=resolve_project_root(request),
    )

    if response_format == "base64":
        return JsonResponse(
            {
                "imageBase64": base64.b64encode(result.image_bytes).decode("ascii"),
                "mimeType": result.mime_type,
                "provider": result.provider,
            }
        )

    return BytesResponse(
        data=result.image_bytes,
        content_type=result.mime_type,
        status=HTTPStatus.OK,
        headers={"X-Ai-Provider": result.provider},
    )


AI_ROUTES = (
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/ai/capabilities",
        handler=_ai_capabilities,
        body_kind=BodyKind.NONE,
        name="ai.capabilities",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/ai/llm/chat/completions",
        handler=_ai_llm_chat_completions,
        body_kind=BodyKind.JSON,
        name="ai.llm.chat_completions",
        max_body_bytes=_MAX_LLM_BODY_BYTES,
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/ai/tts/synthesize",
        handler=_ai_tts_synthesize,
        body_kind=BodyKind.JSON,
        name="ai.tts.synthesize",
        max_body_bytes=_MAX_TTS_BODY_BYTES,
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/ai/vision/describe",
        handler=_ai_vision_describe,
        body_kind=BodyKind.JSON,
        name="ai.vision.describe",
        max_body_bytes=_MAX_VISION_BODY_BYTES,
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/ai/asr/transcribe",
        handler=_ai_asr_transcribe,
        body_kind=BodyKind.JSON,
        name="ai.asr.transcribe",
        max_body_bytes=_MAX_ASR_BODY_BYTES,
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/ai/t2i/generate",
        handler=_ai_t2i_generate,
        body_kind=BodyKind.JSON,
        name="ai.t2i.generate",
        max_body_bytes=_MAX_T2I_BODY_BYTES,
    ),
)

__all__ = ["AI_ROUTES"]
