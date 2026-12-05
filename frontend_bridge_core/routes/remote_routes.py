"""HTTP bridge routes for desktop P2P remote-access config, pairing QR, and device management."""

from __future__ import annotations

from typing import Any

from application.remote.create_pairing_session import build_pairing_qr_payload
from application.remote.manage_paired_devices import (
    delete_paired_device,
    get_remote_access_config,
    list_active_endpoint_ids,
    list_paired_devices,
    register_paired_device,
    revoke_paired_device,
    remote_access_config_to_payload,
    save_remote_access_config,
    touch_paired_device_seen,
)
from frontend_bridge_core.routes.router import (
    ApiRequest,
    BodyKind,
    JsonResponse,
    Route,
)
from frontend_bridge_core.transport.mobile_access import (
    discover_lan_ipv4,
    generate_qr_data_url,
)
from sdk.exception import AppError


def _require_desktop_local_master_auth(request: ApiRequest) -> None:
    if request.auth_plugin_id is not None or not request.is_local_desktop:
        raise AppError(
            "remote_desktop_only",
            http_status=403,
            fallback_message="Remote management routes require desktop-local master authorization",
        )


def _best_effort_lan_hint(state: Any) -> str:
    chat_stream = getattr(state, "chat_stream", None)
    bridge_port = getattr(chat_stream, "bridge_port", None)
    if not bridge_port:
        return ""
    try:
        lan_ip = discover_lan_ipv4()
    except Exception:
        return ""
    return f"{lan_ip}:{int(bridge_port)}" if lan_ip else ""


def _resolved_ws_port(state: Any) -> int | None:
    chat_stream = getattr(state, "chat_stream", None)
    raw = getattr(chat_stream, "ws_port", None)
    try:
        port = int(raw)
    except (TypeError, ValueError):
        return None
    return port if 1 <= port <= 65535 else None


def _get_remote_config(request: ApiRequest) -> JsonResponse:
    _require_desktop_local_master_auth(request)
    cfg = get_remote_access_config(request.state)
    return JsonResponse(
        remote_access_config_to_payload(
            cfg,
            lan_hint=_best_effort_lan_hint(request.state),
            ws_port=_resolved_ws_port(request.state),
        )
    )


def _put_remote_config(request: ApiRequest) -> JsonResponse:
    _require_desktop_local_master_auth(request)
    cfg = save_remote_access_config(request.state, request.body)
    return JsonResponse(
        remote_access_config_to_payload(
            cfg,
            lan_hint=_best_effort_lan_hint(request.state),
            ws_port=_resolved_ws_port(request.state),
        )
    )


def _list_devices(request: ApiRequest) -> JsonResponse:
    _require_desktop_local_master_auth(request)
    return JsonResponse(
        {
            "devices": list_paired_devices(request.state, include_revoked=True),
            "activeEndpointIds": list_active_endpoint_ids(request.state),
        }
    )


def _register_device(request: ApiRequest) -> JsonResponse:
    _require_desktop_local_master_auth(request)
    device = register_paired_device(
        request.state,
        endpoint_id=str(request.body.get("endpointId") or ""),
        device_name=str(request.body.get("deviceName") or ""),
    )
    return JsonResponse({"device": device})


def _touch_device_seen(request: ApiRequest) -> JsonResponse:
    _require_desktop_local_master_auth(request)
    updated = touch_paired_device_seen(
        request.state,
        endpoint_id=request.params["endpoint_id"],
    )
    return JsonResponse({"updated": updated})


def _revoke_device(request: ApiRequest) -> JsonResponse:
    _require_desktop_local_master_auth(request)
    device = revoke_paired_device(
        request.state,
        endpoint_id=request.params["endpoint_id"],
    )
    return JsonResponse({"device": device})


def _delete_device(request: ApiRequest) -> JsonResponse:
    _require_desktop_local_master_auth(request)
    deleted = delete_paired_device(
        request.state,
        endpoint_id=request.params["endpoint_id"],
    )
    return JsonResponse({"deleted": deleted})


def _render_pairing_qr(request: ApiRequest) -> JsonResponse:
    _require_desktop_local_master_auth(request)
    payload = build_pairing_qr_payload(
        str(request.body.get("uri") or ""),
        qr_generator=generate_qr_data_url,
    )
    return JsonResponse(payload)


REMOTE_ROUTES = (
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/remote/config",
        handler=_get_remote_config,
        body_kind=BodyKind.NONE,
        name="remote.config.get",
    ),
    Route(
        methods=frozenset({"PUT", "POST"}),
        pattern="/api/remote/config",
        handler=_put_remote_config,
        name="remote.config.save",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/remote/devices",
        handler=_list_devices,
        body_kind=BodyKind.NONE,
        name="remote.devices.list",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/remote/devices/register",
        handler=_register_device,
        name="remote.devices.register",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/remote/devices/{endpoint_id}/seen",
        handler=_touch_device_seen,
        body_kind=BodyKind.NONE,
        name="remote.devices.seen",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/remote/devices/{endpoint_id}/revoke",
        handler=_revoke_device,
        body_kind=BodyKind.NONE,
        name="remote.devices.revoke",
    ),
    Route(
        methods=frozenset({"DELETE"}),
        pattern="/api/remote/devices/{endpoint_id}",
        handler=_delete_device,
        body_kind=BodyKind.NONE,
        name="remote.devices.delete",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/remote/pairing/qr",
        handler=_render_pairing_qr,
        name="remote.pairing.qr",
    ),
)
