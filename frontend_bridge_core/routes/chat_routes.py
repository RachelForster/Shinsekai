from __future__ import annotations

from http import HTTPStatus
from pathlib import Path
from typing import Any
from urllib.parse import quote
from application.chat.export_vn.export_playable_vn import PlayableVnExportRequest, export_playable_vn
from application.chat.history.replay import replay_service

from application.chat.conversation_library import (
    conversation_launch_payload,
    current_conversation,
    delete_conversation,
    list_conversations,
    rename_conversation,
    update_conversation_settings,
)

from application.chat.composition import (
    _chat_history,
    _chat_voice_info,
    _chat_runtime_status,
    _chat_snapshot,
    _handle_chat_command,
)
from application.chat.host.projection import _chat_theme_payload
from application.chat.generate_chat_theme import generate_chat_theme
from application.chat.stop_chat import ChatSessionChanged, stop_chat
from frontend_bridge_core.chat_session import (
    launch_chat,
    resume_last_chat,
    start_chat_initialization,
)
from frontend_bridge_core.chat_theme_assets import (
    delete_chat_theme_asset,
    export_chat_theme_zip,
    list_chat_theme_assets,
)
from frontend_bridge_core.chat_themes import (
    delete_chat_theme,
    get_active_chat_theme_id,
    get_chat_theme_manifest,
    list_chat_themes,
    save_chat_theme,
    set_active_chat_theme,
)
from frontend_bridge_core.routes.perception_routes import stamp_share_locality
from frontend_bridge_core.routes.router import (
    ApiRequest,
    BodyKind,
    JsonResponse,
    Route,
)


def _runtime_status(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_chat_runtime_status(request.state))


def _snapshot(request: ApiRequest) -> JsonResponse:
    renderer_id = str((request.query.get("rendererId") or [""])[0]).strip()[:128]
    return JsonResponse(_chat_snapshot(request.state, renderer_id=renderer_id))


def _history(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_chat_history(request.state))


def _history_voice(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_chat_voice_info(request.state, request.params["voice_id"]))


def _legacy_theme(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_chat_theme_payload(request.state))


def _list_themes(request: ApiRequest) -> JsonResponse:
    return JsonResponse(list_chat_themes(request.state))


def _active_theme(request: ApiRequest) -> JsonResponse:
    return JsonResponse(get_active_chat_theme_id(request.state))


def _theme_manifest(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        get_chat_theme_manifest(request.state, request.params["theme_id"])
    )


def _launch(request: ApiRequest) -> JsonResponse:
    return JsonResponse(launch_chat(request.state, request.body))


def _resume_last(request: ApiRequest) -> JsonResponse:
    return JsonResponse(resume_last_chat(request.state))


def _initialize(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        start_chat_initialization(request.state, request.body),
        HTTPStatus.ACCEPTED,
    )


def _close(request: ApiRequest) -> JsonResponse:
    expected_session_id = request.body.get("expectedSessionId")
    if "expectedSessionId" in request.body and not isinstance(expected_session_id, str):
        raise ValueError("expectedSessionId must be a string")
    try:
        return JsonResponse(
            stop_chat(request.state, expected_session_id=expected_session_id)
        )
    except ChatSessionChanged as exc:
        return JsonResponse(
            {"error": str(exc), "errorCode": "chat_session_changed"},
            HTTPStatus.CONFLICT,
        )


def _command(request: ApiRequest) -> JsonResponse:
    body = request.body
    if isinstance(body, dict) and body.get("type") == "perception-ingest":
        payload = body.get("payload") if isinstance(body.get("payload"), dict) else {}
        body = {**body, "payload": stamp_share_locality(payload, local_desktop=False)}
    return JsonResponse(_handle_chat_command(request.state, body))


def _behavior_command(request: ApiRequest) -> JsonResponse:
    if request.auth_plugin_id is not None:
        chat_session = getattr(request.state, "chat_session", None)
        active_owner = (
            str(chat_session.get("behaviorPluginId") or "").strip()
            if isinstance(chat_session, dict)
            else ""
        )
        if not active_owner or active_owner != request.auth_plugin_id:
            raise PermissionError("plugin is not the owner of the active session behavior")
    body = request.body if isinstance(request.body, dict) else {}
    if isinstance(body.get("payload"), dict) and (
        body.get("type") == "behavior-command" or "action" not in body
    ):
        command_body = {
            **body,
            "type": "behavior-command",
            "payload": dict(body["payload"]),
        }
    else:
        command_body = {"type": "behavior-command", "payload": dict(body)}
    return JsonResponse(_handle_chat_command(request.state, command_body))


def _set_active_theme(request: ApiRequest) -> JsonResponse:
    return JsonResponse(set_active_chat_theme(request.state, request.body))


def _save_theme(request: ApiRequest) -> JsonResponse:
    return JsonResponse(save_chat_theme(request.state, request.body))


def _delete_theme(request: ApiRequest) -> JsonResponse:
    return JsonResponse(delete_chat_theme(request.state, request.params["theme_id"]))


def _list_theme_assets(request: ApiRequest) -> JsonResponse:
    return JsonResponse(list_chat_theme_assets(request.state, request.params["theme_id"]))


def _delete_theme_asset(request: ApiRequest) -> JsonResponse:
    query_path = str((request.query.get("path") or [""])[0]).strip()
    body_path = str((request.body or {}).get("path") or "").strip() if isinstance(request.body, dict) else ""
    rel_path = query_path or body_path
    return JsonResponse(delete_chat_theme_asset(request.state, request.params["theme_id"], rel_path))


def _export_theme(request: ApiRequest) -> JsonResponse:
    return JsonResponse(export_chat_theme_zip(request.state, request.params["theme_id"]))


def _generate_theme(request: ApiRequest) -> JsonResponse:
    body = request.body if isinstance(request.body, dict) else {}
    current_manifest = body.get("currentManifest")
    result = generate_chat_theme(
        request.state.config_manager,
        prompt=str(body.get("prompt") or ""),
        mode=str(body.get("mode") or "refine"),
        current_manifest=current_manifest if isinstance(current_manifest, dict) else None,
    )
    return JsonResponse(
        {
            "manifest": result.manifest,
            "summary": result.summary,
            "warnings": list(result.warnings),
        }
    )


def _conversations(request: ApiRequest) -> JsonResponse:
    return JsonResponse(list_conversations(request.state))


def _current_conversation(request: ApiRequest) -> JsonResponse:
    return JsonResponse(current_conversation(request.state))


def _conversation_launch(request: ApiRequest) -> JsonResponse:
    return JsonResponse(conversation_launch_payload(request.state, request.params["conversation_id"]))


def _rename_conversation(request: ApiRequest) -> JsonResponse:
    return JsonResponse(rename_conversation(request.state, request.params["conversation_id"], request.body.get("title", "")))


def _conversation_settings(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        update_conversation_settings(
            request.state,
            request.params["conversation_id"],
            request.body,
        )
    )


def _delete_conversation(request: ApiRequest) -> JsonResponse:
    delete_conversation(request.state, request.params["conversation_id"])
    return JsonResponse({"ok": True})


def _export_playable_vn(request: ApiRequest) -> JsonResponse:
    body = request.body if isinstance(request.body, dict) else {}
    output_format = str(body.get("outputFormat") or "zip").strip().lower()
    raw_selected = body.get("selectedEntryIds")
    selected_entry_ids = (
        tuple(str(item) for item in raw_selected if item is not None and str(item).strip())
        if isinstance(raw_selected, list)
        else ()
    )
    raw_anchors = body.get("selectedEntryAnchors")
    selected_entry_anchors = (
        tuple(
            {str(k): str(v or "") for k, v in item.items()}
            for item in raw_anchors
            if isinstance(item, dict)
        )
        if isinstance(raw_anchors, list)
        else ()
    )
    raw_sprite_layout = body.get("spriteLayout")
    export_req = PlayableVnExportRequest(
        conversation_id=str(body.get("conversationId") or ""),
        start_entry_id=str(body.get("startEntryId") or ""),
        end_entry_id=str(body.get("endEntryId") or ""),
        selected_entry_ids=selected_entry_ids,
        expected_session_id=str(body.get("expectedSessionId") or ""),
        selected_entry_anchors=selected_entry_anchors,
        title=str(body.get("title") or ""),
        subtitle=str(body.get("subtitle") or ""),
        output_format=output_format,  # type: ignore[arg-type]
        output_dir=str(body.get("outputDir") or ""),
        include_voices=bool(body.get("includeVoices", True)),
        transcode_mp3=bool(body.get("transcodeMp3", True)),
        include_bgm=bool(body.get("includeBgm", True)),
        include_ambient=bool(body.get("includeAmbient", True)),
        user_display_name=str(body.get("userDisplayName") or ""),
        sprite_layout=dict(raw_sprite_layout) if isinstance(raw_sprite_layout, dict) else None,
    )
    outcome = export_playable_vn(request.state, export_req)
    payload: dict[str, Any] = {
        "path": outcome.path,
        "format": outcome.format,
        "entryCount": outcome.entry_count,
        "assetCount": outcome.asset_count,
        "voiceCount": outcome.voice_count,
        "transcodedVoiceCount": outcome.transcoded_voice_count,
        "skippedNonStaticSprites": outcome.skipped_non_static_sprites,
        "totalBytes": outcome.total_bytes,
        "indexHtmlBytes": outcome.index_html_bytes,
        "warnings": list(outcome.warnings),
    }
    if outcome.format == "zip" and outcome.is_project_relative:
        payload["downloadUrl"] = f"/api/download?path={quote(outcome.path, safe='/')}"
    if body.get("openFolder") is True:
        from tools.file_util import _open_export_folder

        project_root = Path(getattr(request.state, "project_root_dir", "") or Path.cwd())
        resolved = (project_root / outcome.path).resolve() if outcome.is_project_relative else Path(outcome.path).resolve()
        folder_marker = (resolved / "index.html") if outcome.format == "directory" else resolved
        payload["folderOpened"] = _open_export_folder(folder_marker)
    return JsonResponse(payload)


CHAT_ROUTES = (
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/chat/export-vn",
        handler=_export_playable_vn,
        name="chat.export_vn",
    ),
    Route(methods=frozenset({"POST"}), pattern="/api/chat/replay", name="chat.replay.prepare",
          handler=lambda request: JsonResponse(replay_service(request.state).prepare())),
    Route(methods=frozenset({"POST"}), pattern="/api/chat/replay/{replay_id}/start", name="chat.replay.start",
          handler=lambda request: JsonResponse(replay_service(request.state).start(request.params["replay_id"], request.body))),
    Route(methods=frozenset({"GET"}), pattern="/api/chat/replay/{replay_id}", name="chat.replay.current", body_kind=BodyKind.NONE,
          handler=lambda request: JsonResponse(replay_service(request.state).current(request.params["replay_id"]))),
    Route(methods=frozenset({"POST"}), pattern="/api/chat/replay/{replay_id}/voice/{entry_id}", name="chat.replay.voice",
          handler=lambda request: JsonResponse(replay_service(request.state).generate(request.params["replay_id"], request.params["entry_id"]))),
    Route(methods=frozenset({"POST"}), pattern="/api/chat/replay/{replay_id}/control", name="chat.replay.control",
          handler=lambda request: JsonResponse(replay_service(request.state).control(request.params["replay_id"], request.body))),
    Route(methods=frozenset({"DELETE"}), pattern="/api/chat/replay/{replay_id}", name="chat.replay.cancel", body_kind=BodyKind.NONE,
          handler=lambda request: JsonResponse(replay_service(request.state).cancel(request.params["replay_id"]))),
    Route(methods=frozenset({"DELETE"}), pattern="/api/chat/conversations/{conversation_id}",
          handler=_delete_conversation, body_kind=BodyKind.NONE, name="chat.conversations.delete"),
    Route(methods=frozenset({"GET"}), pattern="/api/chat/conversations/current", handler=_current_conversation,
          body_kind=BodyKind.NONE, name="chat.conversations.current"),
    Route(methods=frozenset({"GET"}), pattern="/api/chat/conversations", handler=_conversations,
          body_kind=BodyKind.NONE, name="chat.conversations.list"),
    Route(methods=frozenset({"GET"}), pattern="/api/chat/conversations/{conversation_id}/launch-payload",
          handler=_conversation_launch, body_kind=BodyKind.NONE, name="chat.conversations.launch_payload"),
    Route(methods=frozenset({"POST"}), pattern="/api/chat/conversations/{conversation_id}/rename",
          handler=_rename_conversation, name="chat.conversations.rename"),
    Route(methods=frozenset({"POST"}), pattern="/api/chat/conversations/{conversation_id}/settings",
          handler=_conversation_settings, name="chat.conversations.settings"),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/chat/runtime-status",
        handler=_runtime_status,
        body_kind=BodyKind.NONE,
        name="chat.runtime_status",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/chat/snapshot",
        handler=_snapshot,
        body_kind=BodyKind.NONE,
        name="chat.snapshot",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/chat/history",
        handler=_history,
        body_kind=BodyKind.NONE,
        name="chat.history",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/chat/history-voice/{voice_id}",
        handler=_history_voice,
        body_kind=BodyKind.NONE,
        name="chat.history_voice",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/chat/theme",
        handler=_legacy_theme,
        body_kind=BodyKind.NONE,
        name="chat.theme.legacy",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/chat/themes",
        handler=_list_themes,
        body_kind=BodyKind.NONE,
        name="chat.themes.list",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/chat/themes/active",
        handler=_active_theme,
        body_kind=BodyKind.NONE,
        name="chat.themes.active",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/chat/themes/{theme_id}",
        handler=_theme_manifest,
        body_kind=BodyKind.NONE,
        name="chat.themes.get",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/chat/launch",
        handler=_launch,
        name="chat.launch",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/chat/resume-last",
        handler=_resume_last,
        name="chat.resume_last",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/chat/init",
        handler=_initialize,
        name="chat.initialize",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/chat/close",
        handler=_close,
        name="chat.close",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/chat/command",
        handler=_command,
        name="chat.command",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/chat/behavior-command",
        handler=_behavior_command,
        name="chat.behavior_command",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/chat/themes/active",
        handler=_set_active_theme,
        name="chat.themes.set_active",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/chat/themes/save",
        handler=_save_theme,
        name="chat.themes.save",
    ),
    Route(
        methods=frozenset({"DELETE"}),
        pattern="/api/chat/themes/{theme_id}",
        handler=_delete_theme,
        body_kind=BodyKind.NONE,
        name="chat.themes.delete",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/chat/themes/{theme_id}/assets",
        handler=_list_theme_assets,
        body_kind=BodyKind.NONE,
        name="chat.themes.assets.list",
    ),
    Route(
        methods=frozenset({"DELETE"}),
        pattern="/api/chat/themes/{theme_id}/assets",
        handler=_delete_theme_asset,
        body_kind=BodyKind.NONE,
        name="chat.themes.assets.delete",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/chat/themes/{theme_id}/export",
        handler=_export_theme,
        name="chat.themes.export",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/chat/themes/generate",
        handler=_generate_theme,
        name="chat.themes.generate",
    ),
)
