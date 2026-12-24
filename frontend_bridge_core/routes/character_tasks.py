"""Async background task route handlers for character sprite generation, transitions, and lip-sync."""

from __future__ import annotations

from application.characters.sprite.animate_sprites import run_sprite_animation
from application.characters.sprite.generate_sprites import (
    run_sprite_cutout,
    run_sprite_frame,
    run_sprite_plan,
    run_sprite_render,
)
from application.characters.sprite.mouth_resources import run_mouth_setup
from application.characters.sprite.mouth_sync import run_sprite_mouth
from application.characters.sprite.transition_recommendations import run_transition_analysis
from application.characters.sprite.transition_sprites import run_sprite_transition
from frontend_bridge_core.i18n_helpers import bridge_error, bridge_task_fields
from frontend_bridge_core.image_annotations import run_character_sprite_auto_label
from frontend_bridge_core.routes.router import ApiRequest, TaskResponse
from frontend_bridge_core.tools import _local_file_access_roots


def _auto_label_character_sprites(request: ApiRequest) -> TaskResponse:
    name = str(request.body.get("name") or "").strip()
    if not name:
        raise bridge_error(ValueError, request.state, "character_name_required")
    return TaskResponse(
        kind="vision-character-smart-label",
        **bridge_task_fields(
            "task.bridge.char_auto_label_title",
            "task.bridge.image_auto_label_queued",
            title_params={"name": name},
        ),
        worker=lambda task_id: run_character_sprite_auto_label(
            request.state,
            task_id,
            name,
        ),
    )


def _plan_sprites(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    return TaskResponse(
        kind="character-sprite-plan",
        **bridge_task_fields("task.bridge.plan_sprites_title", "task.bridge.plan_sprites_preparing"),
        worker=lambda task_id: run_sprite_plan(request.state, task_id, body),
    )


def _render_sprite(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    return TaskResponse(
        kind="character-sprite-render",
        **bridge_task_fields("task.bridge.render_sprite_title", "task.bridge.render_sprite_preparing"),
        worker=lambda task_id: run_sprite_render(
            request.state,
            task_id,
            body,
            file_access_roots=_local_file_access_roots(request.state),
        ),
    )


def _capture_sprite_frame(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    return TaskResponse(
        kind="character-sprite-frame",
        **bridge_task_fields("task.bridge.capture_frame_title", "task.bridge.capture_frame_preparing"),
        worker=lambda task_id: run_sprite_frame(request.state, task_id, body),
    )


def _remove_sprite_background(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    return TaskResponse(
        kind="character-sprite-cutout",
        **bridge_task_fields("task.bridge.cutout_sprite_title", "task.bridge.cutout_sprite_preparing"),
        worker=lambda task_id: run_sprite_cutout(request.state, task_id, body),
    )


def _animate_sprite(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    return TaskResponse(
        kind="character-sprite-animate",
        **bridge_task_fields("task.bridge.animate_sprite_title", "task.bridge.animate_sprite_preparing"),
        worker=lambda task_id: run_sprite_animation(
            request.state,
            task_id,
            body,
            file_access_roots=_local_file_access_roots(request.state),
        ),
    )


def _generate_sprite_transition(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    return TaskResponse(
        kind="character-sprite-transition",
        **bridge_task_fields("task.bridge.transition_sprite_title", "task.bridge.transition_sprite_preparing"),
        worker=lambda task_id: run_sprite_transition(
            request.state,
            task_id,
            body,
            file_access_roots=_local_file_access_roots(request.state),
        ),
    )


def _analyze_sprite_transitions(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    return TaskResponse(
        kind="character-transition-analysis",
        **bridge_task_fields(
            "task.bridge.analyze_transitions_title",
            "task.bridge.analyze_transitions_preparing",
        ),
        worker=lambda task_id: run_transition_analysis(request.state, task_id, body),
    )


def _generate_sprite_mouth(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    return TaskResponse(
        kind="character-sprite-mouth",
        **bridge_task_fields("task.bridge.mouth_sync_title", "task.bridge.mouth_sync_preparing"),
        worker=lambda task_id: run_sprite_mouth(
            request.state,
            task_id,
            body,
            file_access_roots=_local_file_access_roots(request.state),
        ),
    )


def _mouth_setup_task(request: ApiRequest, action: str) -> TaskResponse:
    return TaskResponse(
        kind="sprite-mouth-setup",
        **bridge_task_fields("task.bridge.mouth_setup_title", "task.bridge.mouth_setup_preparing"),
        worker=lambda task_id: run_mouth_setup(request.state, task_id, request.body, action),
    )
