from __future__ import annotations

from http import HTTPStatus
from pathlib import Path
from typing import Any, Mapping

from sdk.exception import AppError

from application.diagnostics.logs import (
    _default_log_snapshot,
    _diagnostic_bundle,
    _log_file_list,
    _log_snapshot,
)
from application.media.capture_screen import ScreenCaptureBounds, capture_desktop_screen
from application.media.open_asset_folder import open_asset_folder
from application.media.open_workflow_folder import open_t2i_workflow_folder
from frontend_bridge_core.routes.file_transport import (
    media_thumbnail_batch_response,
    resolve_project_path,
)
from frontend_bridge_core.routes.router import (
    ApiRequest,
    BodyKind,
    BytesResponse,
    JsonResponse,
    Route,
)
from frontend_bridge_core.tools import _browse_local_files


def _default_logs(_request: ApiRequest) -> JsonResponse:
    return JsonResponse(_default_log_snapshot(Path.cwd().resolve()))


def _list_logs(_request: ApiRequest) -> JsonResponse:
    return JsonResponse(_log_file_list(Path.cwd().resolve()))


def _browse_files(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_browse_local_files(request.state, request.body))


def _str_field(body: Mapping[str, Any], key: str) -> str:
    value = body.get(key)
    return value if isinstance(value, str) else ""


def _open_t2i_workflows(request: ApiRequest) -> JsonResponse:
    return JsonResponse(open_t2i_workflow_folder(Path(request.state.project_root_dir)))


def _open_asset_folder(request: ApiRequest) -> JsonResponse:
    if not request.is_local_desktop or request.auth_plugin_id is not None:
        raise AppError(
            "local_app_required",
            fallback_message="Opening local asset folders is only available on the local desktop.",
            http_status=int(HTTPStatus.FORBIDDEN),
        )
    body = request.body if isinstance(request.body, Mapping) else {}
    return JsonResponse(
        open_asset_folder(
            request.state,
            Path(request.state.project_root_dir),
            entity_type=_str_field(body, "entityType"),
            name=_str_field(body, "name"),
            category=_str_field(body, "category"),
            entity_id=_str_field(body, "id"),
        )
    )


def _media_thumbnails(request: ApiRequest) -> JsonResponse:
    return JsonResponse(media_thumbnail_batch_response(request.body))


def _read_log(request: ApiRequest) -> JsonResponse:
    project_root = Path.cwd().resolve()
    return JsonResponse(
        _log_snapshot(
            resolve_project_path(str(request.body.get("path") or "")),
            roots=(project_root,),
        )
    )


def _create_diagnostic_bundle(_request: ApiRequest) -> JsonResponse:
    return JsonResponse(_diagnostic_bundle(Path.cwd().resolve()))


def _parse_int(value: Any) -> int | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return int(round(value))


def _parse_bbox(raw: Any) -> ScreenCaptureBounds | None:
    if not isinstance(raw, Mapping):
        return None
    x = _parse_int(raw.get("x"))
    y = _parse_int(raw.get("y"))
    width = _parse_int(raw.get("width"))
    height = _parse_int(raw.get("height"))
    if x is None or y is None or width is None or height is None or width <= 0 or height <= 0:
        return None
    return ScreenCaptureBounds(x=x, y=y, width=width, height=height)


def _parse_point(raw: Any) -> tuple[int, int] | None:
    if not isinstance(raw, Mapping):
        return None
    x = _parse_int(raw.get("x"))
    y = _parse_int(raw.get("y"))
    if x is None or y is None:
        return None
    return (x, y)


def _capture_screen(request: ApiRequest) -> BytesResponse:
    if not request.is_local_desktop or request.auth_plugin_id is not None:
        raise AppError(
            "screen_capture_local_only",
            fallback_message="Direct screen capture is only available on the local desktop.",
            http_status=int(HTTPStatus.FORBIDDEN),
        )
    body = request.body if isinstance(request.body, Mapping) else {}
    max_side = _parse_int(body.get("maxSide"))
    captured = capture_desktop_screen(
        bbox=_parse_bbox(body.get("bbox")),
        point=_parse_point(body.get("point")),
        all_screens=bool(body.get("allScreens")),
        max_side=4096 if max_side is None else max_side,
    )
    return BytesResponse(
        data=captured.png_bytes,
        content_type="image/png",
        headers={
            "Cache-Control": "no-store",
            "X-Screen-Height": str(captured.height),
            "X-Screen-Width": str(captured.width),
        },
    )


UTILITY_ROUTES = (
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/logs/default",
        handler=_default_logs,
        body_kind=BodyKind.NONE,
        name="logs.default",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/logs",
        handler=_list_logs,
        body_kind=BodyKind.NONE,
        name="logs.list",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/files/browse",
        handler=_browse_files,
        name="files.browse",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/files/t2i-workflows/open",
        handler=_open_t2i_workflows,
        body_kind=BodyKind.NONE,
        name="files.open_t2i_workflows",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/files/asset-folder/open",
        handler=_open_asset_folder,
        name="files.open_asset_folder",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/media/thumbnails",
        handler=_media_thumbnails,
        name="media.thumbnails",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/media/screen-capture",
        handler=_capture_screen,
        name="media.screen_capture",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/logs/read",
        handler=_read_log,
        name="logs.read",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/logs/diagnostic-bundle",
        handler=_create_diagnostic_bundle,
        name="logs.diagnostic_bundle",
    ),
)
