from __future__ import annotations

from http import HTTPStatus
import json

from pydantic import BaseModel, ConfigDict, Field, JsonValue

from application.plugins.catalog import (
    _plugin_registry_rows,
    _plugin_rows,
    _set_plugin_enabled,
    _uninstall_plugin,
)
from application.plugins.install_plugin import install_plugin
from application.plugins.session_behaviors import list_session_behavior_contributions
from application.plugins.update_application import (
    get_application_update_info,
    list_application_update_tags,
    list_plugin_repository_tags,
    update_application,
)
from application.runtime.state import plugin_load_snapshot, wait_for_plugin_load
from application.runtime.tasks import _is_running_task
from frontend_bridge_core.plugin_publisher import (
    _build_plugin_submission_issue_url,
    _copy_plugin_submission_json,
    _scan_local_plugin,
    _validate_plugin_submission,
)
from frontend_bridge_core.i18n_helpers import bridge_tr
from frontend_bridge_core.plugin_install import BridgePluginInstallProgress
from frontend_bridge_core.plugin_ui import (
    _frontend_chat_ui_contribution_payloads,
    _plugin_ui_detail,
    _run_plugin_ui_action,
    _save_plugin_ui_config,
)
from frontend_bridge_core.plugin_ui_extensions import (
    _enrich_session_behavior_setup_urls,
    _frontend_section_payloads,
    _run_frontend_action_with_context,
    _run_frontend_section_action,
    _save_frontend_section_values,
    _sidebar_page_payloads,
)
from frontend_bridge_core.plugin_auth import (
    inject_scoped_plugin_token_urls,
    inject_scoped_plugin_tokens,
)
from frontend_bridge_core.routes.router import (
    ApiRequest,
    BodyKind,
    JsonResponse,
    Route,
    TaskResponse,
)

_BRIDGE_AUTH_QUERY = "shinsekai_bridge_token"


class _ToolArguments(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    arguments: dict[str, JsonValue] = Field(default_factory=dict)


def _list_plugin_tools(request: ApiRequest) -> JsonResponse:
    service = request.state.services.get_plugin_tools()
    return JsonResponse(service.list_tools(request.params["plugin_id"]))


def _invoke_plugin_tool(request: ApiRequest) -> JsonResponse:
    arguments = _ToolArguments.model_validate(request.body)
    service = request.state.services.get_plugin_tools()
    return JsonResponse(
        service.invoke(
            request.params["plugin_id"],
            request.params["tool_name"],
            arguments.arguments,
        )
    )


def inject_bridge_token(state, detail: dict) -> dict:
    return inject_scoped_plugin_tokens(state, detail)


def _list_session_behaviors(request: ApiRequest) -> JsonResponse:
    wait_for_plugin_load(request.state)
    behaviors = _enrich_session_behavior_setup_urls(
        request.state,
        list_session_behavior_contributions(),
    )
    return JsonResponse({"behaviors": behaviors})


def _list_sidebar_pages(request: ApiRequest) -> JsonResponse:
    wait_for_plugin_load(request.state)
    pages = inject_scoped_plugin_token_urls(request.state, _sidebar_page_payloads())
    return JsonResponse({"pages": pages})


def _list_page_sections(request: ApiRequest) -> JsonResponse:
    wait_for_plugin_load(request.state)
    page = str((request.query.get("page") or [""])[0] or "").strip() or None
    entity_type = str((request.query.get("entityType") or [""])[0] or "").strip()
    entity_id = str((request.query.get("entityId") or [""])[0] or "").strip()
    locale = str((request.query.get("locale") or ["zh_CN"])[0] or "zh_CN").strip()
    extra_raw = str((request.query.get("extra") or [""])[0] or "").strip()
    extra: dict | None = None
    if extra_raw:
        try:
            parsed_extra = json.loads(extra_raw)
            if isinstance(parsed_extra, dict):
                extra = parsed_extra
        except ValueError:
            extra = None
    sections = _frontend_section_payloads(
        page,
        entity_type=entity_type,
        entity_id=entity_id,
        locale=locale,
        extra=extra,
    )
    return JsonResponse(
        {"sections": inject_scoped_plugin_token_urls(request.state, sections)}
    )


def _list_plugins(request: ApiRequest) -> JsonResponse:
    rows = _plugin_rows(plugin_load_snapshot(request.state))
    if (request.query.get("view") or [""])[0] == "summary":
        rows = [
            {
                key: row[key]
                for key in ("id", "title", "enabled", "loaded")
                if key in row
            }
            for row in rows
        ]
    return JsonResponse(rows)


def _list_chat_ui_contributions(request: ApiRequest) -> JsonResponse:
    wait_for_plugin_load(request.state)
    return JsonResponse(_frontend_chat_ui_contribution_payloads())


def _plugin_status(request: ApiRequest) -> JsonResponse:
    return JsonResponse(plugin_load_snapshot(request.state))


def _plugin_ui(request: ApiRequest) -> JsonResponse:
    wait_for_plugin_load(request.state)
    detail = _plugin_ui_detail(request.params["plugin_id"])
    return JsonResponse(inject_bridge_token(request.state, detail))


def _get_app_update_info(_request: ApiRequest) -> JsonResponse:
    return JsonResponse(get_application_update_info())


def _get_plugin_registry(request: ApiRequest) -> JsonResponse:
    rows = _plugin_registry_rows()
    if (request.query.get("view") or [""])[0] == "summary":
        rows = [
            {key: row[key] for key in ("id", "displayName", "installed") if key in row}
            for row in rows
        ]
    return JsonResponse(rows)


def _install_plugin(request: ApiRequest) -> JsonResponse | TaskResponse:
    plugin_id = str(request.body.get("source") or request.body.get("id") or "").strip()
    if not plugin_id:
        raise ValueError("plugin id is required")
    ref_kind = str(request.body.get("refKind") or "latest").strip()
    tag_name = str(request.body.get("tagName") or "").strip()
    overwrite = bool(request.body.get("overwrite"))
    with request.state.task_lock:
        running = [
            dict(task)
            for task in request.state.tasks.values()
            if task.get("kind") == "plugin-install"
            and task.get("source") == plugin_id
            and _is_running_task(task)
        ]
    if running:
        return JsonResponse(running[0], HTTPStatus.ACCEPTED)
    return TaskResponse(
        kind="plugin-install",
        title=bridge_tr(request.state, "task.plugin_install_title", id=plugin_id),
        message=bridge_tr(request.state, "task.plugin_install_queued"),
        task_updates={"source": plugin_id},
        worker=lambda task_id: install_plugin(
            BridgePluginInstallProgress(request.state, task_id),
            plugin_id,
            ref_kind=ref_kind,
            tag_name=tag_name,
            overwrite=overwrite,
        ),
    )


def _get_repo_tags(request: ApiRequest) -> JsonResponse:
    return JsonResponse(list_plugin_repository_tags(request.body))


def _scan_plugin(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_scan_local_plugin(request.body))


def _validate_plugin(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_validate_plugin_submission(request.body))


def _build_issue_url(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_build_plugin_submission_issue_url(request.body))


def _copy_submission_json(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_copy_plugin_submission_json(request.body))


def _get_app_update_tags(_request: ApiRequest) -> JsonResponse:
    return JsonResponse(list_application_update_tags())


def _run_app_update_route(request: ApiRequest) -> TaskResponse:
    ref_kind = str(request.body.get("refKind") or "latest").strip()
    tag_name = str(request.body.get("tagName") or "").strip()
    return TaskResponse(
        kind="app-update",
        title=bridge_tr(request.state, "task.app_update_title"),
        message=bridge_tr(request.state, "task.app_update_queued"),
        task_updates={"refKind": ref_kind, "tagName": tag_name},
        worker=lambda task_id: update_application(
            request.state,
            task_id,
            request.body,
        ),
    )


def _set_enabled(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        _set_plugin_enabled(
            request.params["plugin_id"],
            bool(request.body.get("enabled")),
        )
    )


def _run_chat_ui_contribution(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        _run_frontend_action_with_context(
            request.params["plugin_id"],
            request.params["contribution_id"],
            request.body,
            state=request.state,
        )
    )


def _save_section_values(request: ApiRequest) -> JsonResponse:
    page = request.params.get("page")
    return JsonResponse(
        _save_frontend_section_values(
            request.params["plugin_id"],
            request.params["section_id"],
            request.body,
            state=request.state,
            **({"page": page} if page is not None else {}),
        )
    )


def _run_section_action(request: ApiRequest) -> JsonResponse:
    page = request.params.get("page")
    return JsonResponse(
        _run_frontend_section_action(
            request.params["plugin_id"],
            request.params["section_id"],
            request.params["action_id"],
            request.body,
            state=request.state,
            **({"page": page} if page is not None else {}),
        )
    )


def _run_ui_action(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        _run_plugin_ui_action(
            request.params["plugin_id"],
            request.params["page_id"],
            request.params["action_id"],
            request.body,
        )
    )


def _save_ui_config(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        _save_plugin_ui_config(
            request.params["plugin_id"],
            request.params["page_id"],
            request.body,
        )
    )


def _delete_plugin(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_uninstall_plugin(request.params["plugin_id"]))


PLUGIN_ROUTES = (
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/plugins/{plugin_id}/tools",
        handler=_list_plugin_tools,
        body_kind=BodyKind.NONE,
        name="plugins.tools.list",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/plugins/{plugin_id}/tools/{tool_name}/invoke",
        handler=_invoke_plugin_tool,
        name="plugins.tools.invoke",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/plugins",
        handler=_list_plugins,
        body_kind=BodyKind.NONE,
        name="plugins.list",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/plugins/chat-ui-contributions",
        handler=_list_chat_ui_contributions,
        body_kind=BodyKind.NONE,
        name="plugins.chat_ui_contributions",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/plugins/session-behaviors",
        handler=_list_session_behaviors,
        body_kind=BodyKind.NONE,
        name="plugins.session_behaviors",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/plugins/sidebar-pages",
        handler=_list_sidebar_pages,
        body_kind=BodyKind.NONE,
        name="plugins.sidebar_pages",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/plugins/sections",
        handler=_list_page_sections,
        body_kind=BodyKind.NONE,
        name="plugins.sections",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/plugins/status",
        handler=_plugin_status,
        body_kind=BodyKind.NONE,
        name="plugins.status",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/plugins/{plugin_id}/ui",
        handler=_plugin_ui,
        body_kind=BodyKind.NONE,
        name="plugins.ui",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/plugins/app-update/info",
        handler=_get_app_update_info,
        body_kind=BodyKind.NONE,
        name="plugins.app_update.info",
    ),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/plugins/registry",
        handler=_get_plugin_registry,
        body_kind=BodyKind.NONE,
        name="plugins.registry",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/plugins/install",
        handler=_install_plugin,
        name="plugins.install",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/plugins/repo-tags",
        handler=_get_repo_tags,
        name="plugins.repo_tags",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/plugins/publisher/scan",
        handler=_scan_plugin,
        name="plugins.publisher.scan",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/plugins/publisher/validate",
        handler=_validate_plugin,
        name="plugins.publisher.validate",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/plugins/publisher/issue-url",
        handler=_build_issue_url,
        name="plugins.publisher.issue_url",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/plugins/publisher/copy-json",
        handler=_copy_submission_json,
        name="plugins.publisher.copy_json",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/plugins/app-update/tags",
        handler=_get_app_update_tags,
        name="plugins.app_update.tags",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/plugins/app-update/run",
        handler=_run_app_update_route,
        name="plugins.app_update.run",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/plugins/{plugin_id}/enabled",
        handler=_set_enabled,
        name="plugins.enabled",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/plugins/{plugin_id}/chat-ui/{contribution_id}/run",
        handler=_run_chat_ui_contribution,
        name="plugins.chat_ui.run",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/plugins/{plugin_id}/sections/{page}/{section_id}/values",
        handler=_save_section_values,
        name="plugins.sections.page_values.save",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/plugins/{plugin_id}/sections/{page}/{section_id}/actions/{action_id}",
        handler=_run_section_action,
        name="plugins.sections.page_actions.run",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/plugins/{plugin_id}/sections/{section_id}/values",
        handler=_save_section_values,
        name="plugins.sections.values.save",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/plugins/{plugin_id}/sections/{section_id}/actions/{action_id}",
        handler=_run_section_action,
        name="plugins.sections.actions.run",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/plugins/{plugin_id}/ui/{page_id}/actions/{action_id}",
        handler=_run_ui_action,
        name="plugins.ui.actions.run",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/plugins/{plugin_id}/ui/{page_id}/config",
        handler=_save_ui_config,
        name="plugins.ui.config.save",
    ),
    Route(
        methods=frozenset({"DELETE"}),
        pattern="/api/plugins/{plugin_id}",
        handler=_delete_plugin,
        body_kind=BodyKind.NONE,
        name="plugins.delete",
    ),
)
