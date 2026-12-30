"""HTTP routes for character multi-emotion voice references and ONNX+LLM smart annotation."""

from __future__ import annotations

from application.characters import CharacterOperation
from application.characters.design_voice import design_voice
from application.characters.voice import (
    run_character_voice_annotate,
    run_character_voice_smart_pick,
)
from frontend_bridge_core.characters import _execute_character_request
from frontend_bridge_core.routes.router import (
    ApiRequest,
    JsonResponse,
    Route,
    TaskResponse,
)
from frontend_bridge_core.tools import _local_file_access_roots
from sdk.exception import AppError


def _upload_voice_references_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        _execute_character_request(
            request.state,
            CharacterOperation.UPLOAD_VOICE_REFERENCES,
            request.body,
        )
    )


def _update_voice_references_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        _execute_character_request(
            request.state,
            CharacterOperation.UPDATE_VOICE_REFERENCES,
            request.body,
        )
    )


def _delete_voice_references_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        _execute_character_request(
            request.state,
            CharacterOperation.DELETE_VOICE_REFERENCES,
            request.body,
        )
    )


def _annotate_voice_references_route(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    name = str(body.get("name") or "").strip()
    if not name:
        raise AppError(
            "character_name_required",
            fallback_message="Character name is required.",
            http_status=400,
        )
    return TaskResponse(
        kind="character-voice-annotate",
        title=f"Smart-annotate voice references for {name}",
        title_key="character.voiceRefs.taskAnnotateTitle",
        message="Voice reference annotation task queued.",
        message_key="character.voiceRefs.taskAnnotateQueued",
        worker=lambda task_id: run_character_voice_annotate(
            request.state,
            task_id,
            body,
        ),
    )


def _smart_pick_voice_references_route(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    name = str(body.get("name") or "").strip()
    if not name:
        raise AppError(
            "character_name_required",
            fallback_message="Character name is required.",
            http_status=400,
        )
    folder_path = str(body.get("folderPath") or "").strip()
    if not folder_path:
        raise AppError(
            "voice_folder_required",
            fallback_message="Please select or enter a voice folder path.",
            http_status=400,
        )
    return TaskResponse(
        kind="character-voice-smart-pick",
        title=f"Smart-pick voice references for {name}",
        title_key="character.voiceRefs.taskPickTitle",
        message="Smart voice selection task queued.",
        message_key="character.voiceRefs.taskPickQueued",
        worker=lambda task_id: run_character_voice_smart_pick(
            request.state,
            task_id,
            body,
            file_access_roots=_local_file_access_roots(request.state),
        ),
    )


def _voice_design_route(request: ApiRequest) -> JsonResponse:
    if not request.is_local_desktop or request.auth_plugin_id is not None:
        raise AppError("voice_design.local", http_status=403)
    return JsonResponse(design_voice(request.state, request.params["action"], request.body))


CHARACTER_VOICE_ROUTES = (
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/voice-design/{action}",
        handler=_voice_design_route,
        name="characters.voice_design",
        max_body_bytes=32 * 1024,  # Short text and opaque IDs only, even for escaped Unicode.
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/voice-references/upload",
        handler=_upload_voice_references_route,
        name="characters.voice_references.upload",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/voice-references/update",
        handler=_update_voice_references_route,
        name="characters.voice_references.update",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/voice-references/delete",
        handler=_delete_voice_references_route,
        name="characters.voice_references.delete",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/voice-references/annotate",
        handler=_annotate_voice_references_route,
        name="characters.voice_references.annotate",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/voice-references/smart-pick",
        handler=_smart_pick_voice_references_route,
        name="characters.voice_references.smart_pick",
    ),
)

__all__ = ["CHARACTER_VOICE_ROUTES"]
