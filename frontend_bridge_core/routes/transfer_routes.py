from __future__ import annotations

from pathlib import Path
from typing import Any

from application.backgrounds import BackgroundOperation
from application.characters import CharacterOperation
from application.diagnostics.logs import _log_snapshot
from application.effects import EffectOperation
from application.media.attachments import stage_uploaded_chat_attachments
from application.media.staged_uploads import stage_uploaded_files
from application.runtime.state import BridgeState
from frontend_bridge_core.backgrounds import (
    _execute_background_request,
    background_response_payload,
)
from frontend_bridge_core.characters import (
    _execute_character_request,
    character_response_payload,
)
from frontend_bridge_core.chat_theme_assets import upload_chat_theme_asset
from frontend_bridge_core.chat_themes import install_theme_from_zip
from frontend_bridge_core.effects import (
    effect_response_payload,
    effect_use_case,
    parse_effect_request,
)
from frontend_bridge_core.memory import (
    _preview_character_memory_import,
    _run_character_memory_import,
)
from frontend_bridge_core.routes.router import (
    ApiRequest,
    BodyKind,
    JsonResponse,
    Route,
    TaskResponse,
)
from frontend_bridge_core.routes.uploads import UploadedFiles
from frontend_bridge_core.i18n_helpers import bridge_error, bridge_task_fields
from frontend_bridge_core.knowledge import (
    _preview_knowledge_import,
    _run_knowledge_import,
)
from sdk.exception import AppError
from sdk.host.path_utils import safe_project_path


def _uploads(request: ApiRequest) -> UploadedFiles:
    if request.uploads is None:
        raise RuntimeError(
            f"multipart route did not receive uploaded files: {request.path}"
        )
    return request.uploads


def _request_paths(request: ApiRequest) -> list[str]:
    paths = request.body.get("paths") or []
    if not isinstance(paths, list):
        raise ValueError("paths must be a list")
    return [str(item) for item in paths]


def _import_characters(
    state: BridgeState,
    paths: list[Any],
    *,
    extra_file_access_roots: tuple[Any, ...] = (),
) -> Any:
    return _execute_character_request(
        state,
        CharacterOperation.IMPORT,
        {"paths": paths},
        extra_file_access_roots=extra_file_access_roots,
    )


def _import_characters_from_paths(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_import_characters(request.state, _request_paths(request)))


def _import_uploaded_characters(request: ApiRequest) -> JsonResponse:
    uploads = _uploads(request)
    return JsonResponse(
        _import_characters(
            request.state,
            list(uploads.paths),
            extra_file_access_roots=(uploads.root,),
        )
    )


def _export_response(request: ApiRequest, result: dict[str, str]) -> JsonResponse:
    if request.body.get("openFolder") is True:
        from tools.file_util import _open_export_folder

        project_root = Path(getattr(request.state, "project_root_dir", "") or Path.cwd())
        output = safe_project_path(result["path"], root=project_root)
        result = {**result, "folderOpened": _open_export_folder(output)}
    return JsonResponse(result)


def _export_character(request: ApiRequest) -> JsonResponse:
    return _export_response(
        request,
        character_response_payload(
            _execute_character_request(
                request.state,
                CharacterOperation.EXPORT,
                request.body,
            )
        )
    )


def _import_backgrounds(
    state: BridgeState,
    paths: list[Any],
    *,
    extra_file_access_roots: tuple[Any, ...] = (),
) -> Any:
    return _execute_background_request(
        state,
        BackgroundOperation.IMPORT,
        {"paths": paths},
        extra_file_access_roots=extra_file_access_roots,
    )


def _import_backgrounds_from_paths(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_import_backgrounds(request.state, _request_paths(request)))


def _import_uploaded_backgrounds(request: ApiRequest) -> JsonResponse:
    uploads = _uploads(request)
    return JsonResponse(
        _import_backgrounds(
            request.state,
            list(uploads.paths),
            extra_file_access_roots=(uploads.root,),
        )
    )


def _export_background(request: ApiRequest) -> JsonResponse:
    return _export_response(
        request,
        background_response_payload(
            _execute_background_request(
                request.state,
                BackgroundOperation.EXPORT,
                request.body,
            )
        )
    )


def _execute_effect(
    state: BridgeState,
    operation: EffectOperation,
    body: dict[str, Any],
    *,
    additional_file_roots: tuple[str, ...] = (),
) -> Any:
    parsed = parse_effect_request(operation, body)
    result = effect_use_case(
        state,
        additional_file_roots=additional_file_roots,
    ).execute(parsed)
    return effect_response_payload(result)


def _import_effects(
    state: BridgeState,
    paths: list[Any],
    *,
    additional_file_roots: tuple[str, ...] = (),
) -> Any:
    return _execute_effect(
        state,
        EffectOperation.IMPORT,
        {"paths": [str(path) for path in paths]},
        additional_file_roots=additional_file_roots,
    )


def _import_effects_from_paths(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_import_effects(request.state, _request_paths(request)))


def _import_uploaded_effects(request: ApiRequest) -> JsonResponse:
    uploads = _uploads(request)
    return JsonResponse(
        _import_effects(
            request.state,
            list(uploads.paths),
            additional_file_roots=(str(uploads.root),),
        )
    )


def _export_effect(request: ApiRequest) -> JsonResponse:
    return _export_response(
        request,
        _execute_effect(
            request.state,
            EffectOperation.EXPORT,
            request.body,
        )
    )


def _preview_uploaded_character_memories(request: ApiRequest) -> JsonResponse:
    uploads = _uploads(request)
    name = str((request.query.get("name") or [""])[0])
    return JsonResponse(
        _preview_character_memory_import(
            request.state,
            name,
            uploads.paths,
            source_root=uploads.root,
        )
    )


def _import_uploaded_character_memories(request: ApiRequest) -> TaskResponse:
    uploads = _uploads(request)
    name = str((request.query.get("name") or [""])[0]).strip()
    task_fields = (
        bridge_task_fields(
            "task.bridge.memory_import_title",
            "task.bridge.memory_import_queued",
            title_params={"name": name},
        )
        if name
        else bridge_task_fields(
            "task.bridge.memory_import_title_default",
            "task.bridge.memory_import_queued",
        )
    )
    return TaskResponse(
        kind="memory-import",
        **task_fields,
        worker=lambda task_id: _run_character_memory_import(
            request.state,
            task_id,
            name,
            uploads.paths,
            source_root=uploads.root,
        ),
    )


def _preview_uploaded_knowledge(request: ApiRequest) -> JsonResponse:
    uploads = _uploads(request)
    return JsonResponse(
        _preview_knowledge_import(
            request.state,
            str((request.query.get("knowledge_id") or [""])[0]).strip(),
            uploads.paths,
            source_root=uploads.root,
        )
    )


def _import_uploaded_knowledge(request: ApiRequest) -> TaskResponse:
    uploads = _uploads(request)
    knowledge_id = str((request.query.get("knowledge_id") or [""])[0]).strip()
    task_fields = (
        bridge_task_fields(
            "task.bridge.knowledge_import_title",
            "task.bridge.knowledge_import_queued",
            title_params={"name": knowledge_id},
        )
        if knowledge_id
        else bridge_task_fields(
            "task.bridge.knowledge_import_title_default",
            "task.bridge.knowledge_import_queued",
        )
    )
    return TaskResponse(
        kind="knowledge-import",
        **task_fields,
        worker=lambda task_id: _run_knowledge_import(
            request.state,
            task_id,
            knowledge_id,
            uploads.paths,
            source_root=uploads.root,
        ),
    )


def _import_uploaded_log(request: ApiRequest) -> JsonResponse:
    uploads = _uploads(request)
    return JsonResponse(_log_snapshot(uploads.paths[0], roots=(uploads.root,)))


def _upload_chat_theme(request: ApiRequest) -> JsonResponse:
    uploads = _uploads(request)
    if not uploads.paths:
        raise bridge_error(ValueError, request.state, "theme_zip_missing")
    return JsonResponse(install_theme_from_zip(request.state, uploads.paths[0]))


def _upload_chat_theme_asset(request: ApiRequest) -> JsonResponse:
    uploads = _uploads(request)
    if not uploads.paths:
        raise bridge_error(ValueError, request.state, "theme_asset_missing")
    target_path = str((request.query.get("targetPath") or [""])[0]).strip()
    return JsonResponse(
        upload_chat_theme_asset(
            request.state,
            request.params["theme_id"],
            uploads.paths[0],
            target_path=target_path,
            source_root=uploads.root,
        )
    )


def _upload_chat_attachments(request: ApiRequest) -> JsonResponse:
    uploads = _uploads(request)
    return JsonResponse({"attachments": stage_uploaded_chat_attachments(uploads.paths)})


def _stage_uploaded_files(request: ApiRequest) -> JsonResponse:
    uploads = _uploads(request)
    project_root = Path(getattr(request.state, "project_root_dir", "") or Path.cwd())
    try:
        paths = stage_uploaded_files(uploads.paths, project_root=project_root)
    except (ValueError, FileNotFoundError) as exc:
        raise AppError(
            "files_stage_upload_invalid",
            fallback_message="Uploaded files are invalid or missing.",
            http_status=400,
        ) from exc
    except OSError as exc:
        raise AppError(
            "files_stage_upload_failed",
            fallback_message="Failed to stage uploaded files.",
            http_status=500,
        ) from exc
    return JsonResponse({"paths": paths})


TRANSFER_ROUTES = (
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/files/stage-upload",
        handler=_stage_uploaded_files,
        body_kind=BodyKind.MULTIPART,
        name="files.stage_upload",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/knowledge/import-preview-upload",
        handler=_preview_uploaded_knowledge,
        body_kind=BodyKind.MULTIPART,
        name="knowledge.import_preview_upload",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/knowledge/import-upload",
        handler=_import_uploaded_knowledge,
        body_kind=BodyKind.MULTIPART,
        name="knowledge.import_upload",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/import",
        handler=_import_characters_from_paths,
        name="characters.import",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/import-upload",
        handler=_import_uploaded_characters,
        body_kind=BodyKind.MULTIPART,
        name="characters.import_upload",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/export",
        handler=_export_character,
        name="characters.export",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/backgrounds/import",
        handler=_import_backgrounds_from_paths,
        name="backgrounds.import",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/backgrounds/import-upload",
        handler=_import_uploaded_backgrounds,
        body_kind=BodyKind.MULTIPART,
        name="backgrounds.import_upload",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/backgrounds/export",
        handler=_export_background,
        name="backgrounds.export",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/effects/import",
        handler=_import_effects_from_paths,
        name="effects.import",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/effects/import-upload",
        handler=_import_uploaded_effects,
        body_kind=BodyKind.MULTIPART,
        name="effects.import_upload",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/effects/export",
        handler=_export_effect,
        name="effects.export",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/memories/import-preview-upload",
        handler=_preview_uploaded_character_memories,
        body_kind=BodyKind.MULTIPART,
        name="characters.memories.import_preview_upload",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/memories/import-upload",
        handler=_import_uploaded_character_memories,
        body_kind=BodyKind.MULTIPART,
        name="characters.memories.import_upload",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/logs/import-upload",
        handler=_import_uploaded_log,
        body_kind=BodyKind.MULTIPART,
        name="logs.import_upload",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/chat/themes/upload",
        handler=_upload_chat_theme,
        body_kind=BodyKind.MULTIPART,
        name="chat.themes.upload",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/chat/themes/{theme_id}/assets/upload",
        handler=_upload_chat_theme_asset,
        body_kind=BodyKind.MULTIPART,
        name="chat.themes.assets.upload",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/chat/attachments/upload",
        handler=_upload_chat_attachments,
        body_kind=BodyKind.MULTIPART,
        name="chat.attachments.upload",
    ),
)
