from __future__ import annotations

from application.characters.sprite import mouth_resources
from application.characters.sprite.animate_sprites import run_sprite_animation
from application.characters.sprite.generate_sprites import (
    import_generated_sprites,
    run_sprite_cutout,
    run_sprite_frame,
    run_sprite_plan,
    run_sprite_render,
)
from application.characters.sprite.mouth_resources import (
    configure_mouth_setup,
    import_mouth_models,
    run_mouth_setup,
)
from application.characters.sprite.mouth_sync import (
    describe_bundle,
    read_profile,
    remove_sprite_mouth,
    run_sprite_mouth,
    save_sprite_mouths,
)
from application.characters.sprite.transition_recommendations import run_transition_analysis
from application.characters.sprite.transition_sprites import (
    run_sprite_transition,
    save_sprite_transitions,
)
from frontend_bridge_core.i18n_helpers import bridge_tr
from frontend_bridge_core.routes.router import (
    ApiRequest,
    BodyKind,
    JsonResponse,
    Route,
    TaskResponse,
)
from frontend_bridge_core.tools import _local_file_access_roots


def _plan_sprites(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    return TaskResponse(
        kind="character-sprite-plan",
        title=bridge_tr(request.state, "task.plan_sprites_title"),
        message=bridge_tr(request.state, "task.plan_sprites_preparing"),
        worker=lambda task_id: run_sprite_plan(request.state, task_id, body),
    )


def _render_sprite(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    return TaskResponse(
        kind="character-sprite-render",
        title=bridge_tr(request.state, "task.render_sprite_title"),
        message=bridge_tr(request.state, "task.render_sprite_preparing"),
        worker=lambda task_id: run_sprite_render(
            request.state, task_id, body, file_access_roots=_local_file_access_roots(request.state)
        ),
    )


def _import_generated_sprites(request: ApiRequest) -> JsonResponse:
    return JsonResponse(import_generated_sprites(request.state, request.body))


def _capture_sprite_frame(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    return TaskResponse(
        kind="character-sprite-frame",
        title=bridge_tr(request.state, "task.capture_frame_title"),
        message=bridge_tr(request.state, "task.capture_frame_preparing"),
        worker=lambda task_id: run_sprite_frame(request.state, task_id, body),
    )


def _remove_sprite_background(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    return TaskResponse(
        kind="character-sprite-cutout",
        title=bridge_tr(request.state, "task.cutout_sprite_title"),
        message=bridge_tr(request.state, "task.cutout_sprite_preparing"),
        worker=lambda task_id: run_sprite_cutout(request.state, task_id, body),
    )


def _animate_sprite(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    return TaskResponse(
        kind="character-sprite-animate",
        title=bridge_tr(request.state, "task.animate_sprite_title"),
        message=bridge_tr(request.state, "task.animate_sprite_preparing"),
        worker=lambda task_id: run_sprite_animation(
            request.state, task_id, body, file_access_roots=_local_file_access_roots(request.state)
        ),
    )


def _generate_sprite_transition(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    return TaskResponse(
        kind="character-sprite-transition",
        title=bridge_tr(request.state, "task.transition_sprite_title"),
        message=bridge_tr(request.state, "task.transition_sprite_preparing"),
        worker=lambda task_id: run_sprite_transition(
            request.state, task_id, body, file_access_roots=_local_file_access_roots(request.state)
        ),
    )


def _analyze_sprite_transitions(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    return TaskResponse(
        kind="character-transition-analysis",
        title=bridge_tr(request.state, "task.analyze_transitions_title"),
        message=bridge_tr(request.state, "task.analyze_transitions_preparing"),
        worker=lambda task_id: run_transition_analysis(request.state, task_id, body),
    )


def _generate_sprite_mouth(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    return TaskResponse(
        kind="character-sprite-mouth",
        title=bridge_tr(request.state, "task.mouth_sync_title"),
        message=bridge_tr(request.state, "task.mouth_sync_preparing"),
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
        title=bridge_tr(request.state, "task.mouth_setup_title"),
        message=bridge_tr(request.state, "task.mouth_setup_preparing"),
        worker=lambda task_id: run_mouth_setup(request.state, task_id, request.body, action),
    )


CHARACTER_SPRITE_WORKSHOP_ROUTES = (
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/characters/sprites/mouth/profile",
        handler=lambda request: JsonResponse(read_profile(request.state, (request.query.get("path") or [""])[0])),
        body_kind=BodyKind.NONE,
        name="characters.sprites.mouth.profile",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/mouth/status",
        handler=lambda request: JsonResponse(
            mouth_resources.status(request.state.project_root_dir, request.state.config_manager)
        ),
        name="characters.sprites.mouth.status",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/mouth/configure",
        handler=lambda request: JsonResponse(configure_mouth_setup(request.state, request.body)),
        name="characters.sprites.mouth.configure",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/mouth/models/import",
        handler=lambda request: JsonResponse(
            import_mouth_models(
                request.state, request.body, file_access_roots=_local_file_access_roots(request.state)
            )
        ),
        name="characters.sprites.mouth.models.import",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/mouth/models/download",
        handler=lambda request: _mouth_setup_task(request, "download"),
        name="characters.sprites.mouth.models.download",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/mouth/runtime/install",
        handler=lambda request: _mouth_setup_task(request, "install"),
        name="characters.sprites.mouth.runtime.install",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/mouth/generate",
        handler=_generate_sprite_mouth,
        name="characters.sprites.mouth.generate",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/mouth/read",
        handler=lambda request: JsonResponse(describe_bundle(request.state, request.body.get("path"))),
        name="characters.sprites.mouth.read",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/mouth/save",
        handler=lambda request: JsonResponse(
            save_sprite_mouths(
                request.state, request.body, file_access_roots=_local_file_access_roots(request.state)
            )
        ),
        name="characters.sprites.mouth.save",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/mouth/remove",
        handler=lambda request: JsonResponse(
            remove_sprite_mouth(
                request.state, request.body, file_access_roots=_local_file_access_roots(request.state)
            )
        ),
        name="characters.sprites.mouth.remove",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/transitions/analyze",
        handler=_analyze_sprite_transitions,
        name="characters.sprites.transitions.analyze",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/transitions/generate",
        handler=_generate_sprite_transition,
        name="characters.sprites.transitions.generate",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/transitions/save",
        handler=lambda request: JsonResponse(
            save_sprite_transitions(
                request.state, request.body, file_access_roots=_local_file_access_roots(request.state)
            )
        ),
        name="characters.sprites.transitions.save",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/animate",
        handler=_animate_sprite,
        name="characters.sprites.animate",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/remove-background",
        handler=_remove_sprite_background,
        name="characters.sprites.remove_background",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/frame",
        handler=_capture_sprite_frame,
        name="characters.sprites.frame",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/plan",
        handler=_plan_sprites,
        name="characters.sprites.plan",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/render",
        handler=_render_sprite,
        name="characters.sprites.render",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/import-generated",
        handler=_import_generated_sprites,
        name="characters.sprites.import_generated",
    ),
)
