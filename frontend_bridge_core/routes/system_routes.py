from __future__ import annotations

from http import HTTPStatus

from application.model_assets.tts_bundle import _tts_bundle_recommendation
from application.model_providers.connectivity import check_comfyui_connection
from application.model_providers.list_tts_models import list_tts_models
from application.runtime.state import plugin_load_snapshot
from application.runtime.tasks import _get_task, _request_task_cancel
from frontend_bridge_core.config import (
    _app_config_response,
    _fetch_llm_models,
    _save_api_config,
    _test_llm_connection,
)
from frontend_bridge_core.i18n_helpers import bridge_tr
from frontend_bridge_core.routes.router import (
    ApiRequest,
    BodyKind,
    JsonResponse,
    Route,
)


def _health(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        {
            "ok": True,
            "plugins": plugin_load_snapshot(request.state),
        }
    )


def _get_config(request: ApiRequest) -> JsonResponse:
    if (request.query.get("view") or [""])[0] == "agent":
        return JsonResponse(_app_config_response(request.state, settings_only=True))
    return JsonResponse(_app_config_response(request.state))


def _detect_network_proxy(_request: ApiRequest) -> JsonResponse:
    from config.env.proxy import detect_network_proxy_configuration

    return JsonResponse(detect_network_proxy_configuration().as_payload())


def _get_tts_bundle_recommendation(_request: ApiRequest) -> JsonResponse:
    return JsonResponse(_tts_bundle_recommendation())


def _get_task_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_get_task(request.state, request.params["task_id"]))


def _save_api_config_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_save_api_config(request.state, request.body))


def _save_system_config(request: ApiRequest) -> JsonResponse:
    from application.remote.manage_paired_devices import (
        merge_preserved_remote_access,
        remote_config_lock,
    )
    from config.env.mirror import REGION_AUTO
    from config.models import SystemConfig

    with remote_config_lock():
        merged_body = merge_preserved_remote_access(request.state, request.body)
        # The permission level has its own route, which asks for the warning's yes; an
        # older draft of the settings window must not turn it back.
        saved = getattr(request.state.config_manager.config, "system_config", None)
        merged_body["agent_approval_level"] = getattr(saved, "agent_approval_level", None)
        config = SystemConfig.model_validate(merged_body)
        config.mirror_region = REGION_AUTO
        request.state.config_manager.config.system_config = config
        request.state.config_manager.save_system_config()
    try:
        from i18n import init_i18n

        init_i18n(config.ui_language)
    except Exception:
        pass
    return JsonResponse(config)


def _llm_error_response(exc: Exception, *, fallback_message: str) -> JsonResponse:
    from sdk.exception.presenter import format_llm_exception_message

    message = format_llm_exception_message(exc, fallback_message=fallback_message)
    payload: dict[str, object] = {"error": message, "type": exc.__class__.__name__}
    error_code = str(getattr(exc, "error_code", "") or "")
    if error_code:
        payload["errorCode"] = error_code
    error_params = getattr(exc, "error_params", None)
    if isinstance(error_params, dict) and error_params:
        payload["errorParams"] = dict(error_params)
    return JsonResponse(
        payload,
        HTTPStatus.BAD_REQUEST,
    )


def _fetch_llm_models_route(request: ApiRequest) -> JsonResponse:
    try:
        return JsonResponse(_fetch_llm_models(request.body))
    except Exception as exc:
        return _llm_error_response(
            exc,
            fallback_message=bridge_tr(request.state, "config.fetch_models_failed"),
        )


def _list_tts_models_route(request: ApiRequest) -> JsonResponse:
    api_config = getattr(getattr(request.state.config_manager, "config", None), "api_config", None)
    return JsonResponse(list_tts_models(request.body, api_config))


def _test_llm_connection_route(request: ApiRequest) -> JsonResponse:
    try:
        return JsonResponse(_test_llm_connection(request.body))
    except Exception as exc:
        return _llm_error_response(
            exc,
            fallback_message=bridge_tr(request.state, "config.llm_test_failed"),
        )


def _test_comfyui_connection_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(check_comfyui_connection(str(request.body.get("baseUrl") or "")))


def _cancel_task(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_request_task_cancel(request.state, request.params["task_id"]))


def _shutdown_runtime(request: ApiRequest) -> JsonResponse:
    from application.runtime.stop_managed_services import stop_managed_services

    return JsonResponse(stop_managed_services(request.state, reason="bridge shutdown"))


SYSTEM_ROUTES = (
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/health",
        handler=_health,
        body_kind=BodyKind.NONE,
        name="health",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/config",
        handler=_get_config,
        body_kind=BodyKind.NONE,
        name="config.get",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/config/network-proxy/detect",
        handler=_detect_network_proxy,
        body_kind=BodyKind.NONE,
        name="config.network_proxy.detect",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/config/tts-bundle/recommendation",
        handler=_get_tts_bundle_recommendation,
        body_kind=BodyKind.NONE,
        name="config.tts_bundle.recommendation",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/tasks/{task_id}",
        handler=_get_task_route,
        body_kind=BodyKind.NONE,
        name="tasks.get",
    ),
    Route(
        methods=frozenset({"POST", "PUT"}),
        pattern="/api/config/api",
        handler=_save_api_config_route,
        name="config.api.save",
    ),
    Route(
        methods=frozenset({"POST", "PUT"}),
        pattern="/api/config/system",
        handler=_save_system_config,
        name="config.system.save",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/config/llm-models",
        handler=_fetch_llm_models_route,
        name="config.llm_models",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/config/tts-models",
        handler=_list_tts_models_route,
        name="config.tts_models",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/config/llm-connection-test",
        handler=_test_llm_connection_route,
        name="config.llm_connection_test",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/config/comfyui-connection-test",
        handler=_test_comfyui_connection_route,
        name="config.comfyui_connection_test",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/tasks/{task_id}/cancel",
        handler=_cancel_task,
        name="tasks.cancel",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/runtime/shutdown",
        handler=_shutdown_runtime,
        name="runtime.shutdown",
    ),
)
