from __future__ import annotations

from application.characters import CharacterOperation
from application.characters.sprite import mouth_resources
from application.characters.voice.pipeline import run_character_voice_prepare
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
from frontend_bridge_core.characters import (
    _ensure_character_briefs,
    _execute_character_request,
    _generate_character_brief,
    _generate_character_setting,
    _save_character_emotion_tags,
    _save_sprite_scale,
    _translate_character_fields,
)
from frontend_bridge_core.i18n_helpers import bridge_error, bridge_tr
from frontend_bridge_core.image_annotations import run_character_sprite_auto_label, run_model_preview_annotation
from frontend_bridge_core.routes.router import (
    ApiRequest,
    BodyKind,
    JsonResponse,
    Route,
    TaskResponse,
)
from frontend_bridge_core.tools import _local_file_access_roots


def _list_characters(request: ApiRequest) -> JsonResponse:
    if (request.query.get("view") or [""])[0] == "revision":
        return JsonResponse(request.state.config_manager.characters_revision)
    catalog_fn = getattr(request.state.config_manager, "list_characters_catalog", None)
    characters = (
        catalog_fn()
        if callable(catalog_fn)
        else request.state.config_manager.config.characters
    )

    def name(character):
        return character.get("name", "") if isinstance(character, dict) else character.name

    if "name" in request.query:
        selected = (request.query.get("name") or [""])[0]
        if not selected.strip():
            raise ValueError("character name is required")
        for character in characters:
            if name(character) == selected:
                return JsonResponse(character)
        raise KeyError(f"character not found: {selected}")
    if (request.query.get("view") or [""])[0] == "names":
        return JsonResponse([name(character) for character in characters])
    return JsonResponse(characters)


def _save_character_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        _execute_character_request(request.state, CharacterOperation.SAVE, request.body)
    )


def _import_character_model(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    return TaskResponse(kind="character-model-import", title="Import character model",
                        message="Model import queued",
                        worker=lambda task_id: _execute_character_request(
                            request.state, CharacterOperation.IMPORT_MODEL, body))


def _save_model_state(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_execute_character_request(request.state, CharacterOperation.SAVE_MODEL_STATE, request.body))


def _delete_model_states(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_execute_character_request(request.state, CharacterOperation.DELETE_MODEL_STATES, request.body))


def _bootstrap_model_states(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        _execute_character_request(request.state, CharacterOperation.BOOTSTRAP_MODEL_STATES, request.body)
    )


def _import_model_states(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    return TaskResponse(kind="character-preset-import", title="Import character presets",
                        message="Preset import queued",
                        worker=lambda task_id: _execute_character_request(
                            request.state, CharacterOperation.IMPORT_MODEL_STATES, body))


def _generate_character_setting_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_generate_character_setting(request.state, request.body))


def _generate_character_brief_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_generate_character_brief(request.state, request.body))


def _ensure_character_briefs_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_ensure_character_briefs(request.state, request.body))


def _translate_character_fields_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_translate_character_fields(request.state, request.body))


def _upload_sprite_voice_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        _execute_character_request(
            request.state,
            CharacterOperation.UPLOAD_SPRITE_VOICE,
            request.body,
        )
    )


def _upload_character_sprites_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        _execute_character_request(
            request.state,
            CharacterOperation.UPLOAD_SPRITES,
            request.body,
        )
    )


def _save_character_sprite_groups_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        _execute_character_request(
            request.state,
            CharacterOperation.SAVE_SPRITE_GROUPS,
            request.body,
        )
    )


def _auto_group_character_sprites_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        _execute_character_request(
            request.state,
            CharacterOperation.AUTO_GROUP_SPRITES,
            request.body,
        )
    )


def _save_character_emotion_tags_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_save_character_emotion_tags(request.state, request.body))


def _delete_character_sprite_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        _execute_character_request(
            request.state,
            CharacterOperation.DELETE_SPRITE,
            request.body,
        )
    )


def _delete_all_character_sprites_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        _execute_character_request(
            request.state,
            CharacterOperation.DELETE_ALL_SPRITES,
            request.body,
        )
    )


def _save_sprite_scale_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(_save_sprite_scale(request.state, request.body))


def _save_sprite_voice_text_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        _execute_character_request(
            request.state,
            CharacterOperation.SAVE_SPRITE_VOICE_TEXT,
            request.body,
        )
    )


def _save_sprite_voice_type_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        _execute_character_request(
            request.state,
            CharacterOperation.SAVE_SPRITE_VOICE_TYPE,
            request.body,
        )
    )


def _delete_sprite_voice_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        _execute_character_request(
            request.state,
            CharacterOperation.DELETE_SPRITE_VOICE,
            request.body,
        )
    )


def _delete_character_route(request: ApiRequest) -> JsonResponse:
    return JsonResponse(
        _execute_character_request(
            request.state,
            CharacterOperation.DELETE,
            {"name": request.params["name"], **({"id": request.query["id"][0]} if request.query.get("id") else {})},
        )
    )


def _annotate_model_preview(request: ApiRequest) -> TaskResponse:
    if request.uploads is None or len(request.uploads.paths) != 1:
        raise ValueError("Select one preview image")
    name = request.params["name"]
    kind = (request.query.get("avatar_type") or [""])[0]
    model = (request.query.get("model_path") or [""])[0]
    if not kind or not model:
        raise ValueError("Model format and path are required")
    preview = request.uploads.paths[0]
    return TaskResponse(
        kind="character-model-annotation", title="Annotate model preview", message="Preview annotation queued",
        worker=lambda task_id: run_model_preview_annotation(request.state, task_id, name, kind, model, preview),
    )


def _auto_label_character_sprites(request: ApiRequest) -> TaskResponse:
    name = str(request.body.get("name") or "").strip()
    if not name:
        raise bridge_error(ValueError, request.state, "character_name_required")
    return TaskResponse(
        kind="vision-character-smart-label",
        title=bridge_tr(request.state, "task.char_auto_label_title", name=name),
        message=bridge_tr(request.state, "task.image_auto_label_queued"),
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
        worker=lambda task_id: run_sprite_render(request.state, task_id, body, file_access_roots=_local_file_access_roots(request.state)),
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
        worker=lambda task_id: run_sprite_animation(request.state, task_id, body, file_access_roots=_local_file_access_roots(request.state)),
    )


def _generate_sprite_transition(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    return TaskResponse(
        kind="character-sprite-transition",
        title=bridge_tr(request.state, "task.transition_sprite_title"),
        message=bridge_tr(request.state, "task.transition_sprite_preparing"),
        worker=lambda task_id: run_sprite_transition(request.state, task_id, body, file_access_roots=_local_file_access_roots(request.state)),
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


def _prepare_character_voice(request: ApiRequest) -> TaskResponse:
    body = dict(request.body)
    name = str(body.get("name") or "").strip()
    if not name:
        raise bridge_error(ValueError, request.state, "character_name_required")
    return TaskResponse(
        kind="character-voice-prepare",
        title=bridge_tr(request.state, "task.char_voice_prepare_title", name=name),
        message=bridge_tr(request.state, "task.char_voice_prepare_queued"),
        worker=lambda task_id: run_character_voice_prepare(
            request.state,
            task_id,
            body,
            file_access_roots=_local_file_access_roots(request.state),
        ),
    )


CHARACTER_ROUTES = (
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/voice/prepare",
        handler=_prepare_character_voice,
        name="characters.voice.prepare",
    ),
    Route(methods=frozenset({"GET"}), pattern="/api/characters/sprites/mouth/profile",
          handler=lambda request: JsonResponse(read_profile(request.state, (request.query.get("path") or [""])[0])),
          body_kind=BodyKind.NONE, name="characters.sprites.mouth.profile"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/sprites/mouth/status",
          handler=lambda request: JsonResponse(mouth_resources.status(request.state.project_root_dir, request.state.config_manager)),
          name="characters.sprites.mouth.status"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/sprites/mouth/configure",
          handler=lambda request: JsonResponse(configure_mouth_setup(request.state, request.body)),
          name="characters.sprites.mouth.configure"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/sprites/mouth/models/import",
          handler=lambda request: JsonResponse(import_mouth_models(request.state, request.body, file_access_roots=_local_file_access_roots(request.state))),
          name="characters.sprites.mouth.models.import"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/sprites/mouth/models/download",
          handler=lambda request: _mouth_setup_task(request, "download"),
          name="characters.sprites.mouth.models.download"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/sprites/mouth/runtime/install",
          handler=lambda request: _mouth_setup_task(request, "install"),
          name="characters.sprites.mouth.runtime.install"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/sprites/mouth/generate",
          handler=_generate_sprite_mouth, name="characters.sprites.mouth.generate"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/sprites/mouth/read",
          handler=lambda request: JsonResponse(describe_bundle(request.state, request.body.get("path"))),
          name="characters.sprites.mouth.read"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/sprites/mouth/save",
          handler=lambda request: JsonResponse(save_sprite_mouths(request.state, request.body, file_access_roots=_local_file_access_roots(request.state))),
          name="characters.sprites.mouth.save"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/sprites/mouth/remove",
          handler=lambda request: JsonResponse(remove_sprite_mouth(request.state, request.body, file_access_roots=_local_file_access_roots(request.state))),
          name="characters.sprites.mouth.remove"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/sprites/transitions/analyze",
          handler=_analyze_sprite_transitions, name="characters.sprites.transitions.analyze"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/sprites/transitions/generate",
          handler=_generate_sprite_transition,
          name="characters.sprites.transitions.generate"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/sprites/transitions/save",
          handler=lambda request: JsonResponse(save_sprite_transitions(request.state, request.body, file_access_roots=_local_file_access_roots(request.state))),
          name="characters.sprites.transitions.save"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/sprites/animate",
          handler=_animate_sprite, name="characters.sprites.animate"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/sprites/remove-background",
          handler=_remove_sprite_background, name="characters.sprites.remove_background"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/sprites/frame",
          handler=_capture_sprite_frame, name="characters.sprites.frame"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/sprites/plan",
          handler=_plan_sprites, name="characters.sprites.plan"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/sprites/render",
          handler=_render_sprite, name="characters.sprites.render"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/sprites/import-generated",
          handler=_import_generated_sprites, name="characters.sprites.import_generated"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/model/import",
          handler=_import_character_model, name="characters.model.import"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/model/state",
          handler=_save_model_state, name="characters.model.state"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/model/states/import",
          handler=_import_model_states, name="characters.model.states.import"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/model/states/bootstrap",
          handler=_bootstrap_model_states, name="characters.model.states.bootstrap"),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/model/states/delete",
          handler=_delete_model_states, name="characters.model.states.delete"),
    Route(
        methods=frozenset({"GET"}),
        pattern="/api/characters",
        handler=_list_characters,
        body_kind=BodyKind.NONE,
        name="characters.list",
    ),
    Route(
        methods=frozenset({"POST", "PUT"}),
        pattern="/api/characters",
        handler=_save_character_route,
        name="characters.save",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/ai-setting",
        handler=_generate_character_setting_route,
        name="characters.ai_setting",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/ai-brief",
        handler=_generate_character_brief_route,
        name="characters.ai_brief",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/ensure-briefs",
        handler=_ensure_character_briefs_route,
        name="characters.ensure_briefs",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/translate",
        handler=_translate_character_fields_route,
        name="characters.translate",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprite-voice/upload",
        handler=_upload_sprite_voice_route,
        name="characters.sprite_voice.upload",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/upload",
        handler=_upload_character_sprites_route,
        name="characters.sprites.upload",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/groups",
        handler=_save_character_sprite_groups_route,
        name="characters.sprites.groups.save",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/auto-group",
        handler=_auto_group_character_sprites_route,
        name="characters.sprites.auto_group",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/auto-label",
        handler=_auto_label_character_sprites,
        name="characters.sprites.auto_label",
    ),
    Route(methods=frozenset({"POST"}), pattern="/api/characters/{name}/model/annotate",
          handler=_annotate_model_preview, body_kind=BodyKind.MULTIPART, name="characters.model.annotate"),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/emotion-tags",
        handler=_save_character_emotion_tags_route,
        name="characters.emotion_tags.save",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/delete",
        handler=_delete_character_sprite_route,
        name="characters.sprites.delete",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprites/delete-all",
        handler=_delete_all_character_sprites_route,
        name="characters.sprites.delete_all",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprite-scale",
        handler=_save_sprite_scale_route,
        name="characters.sprite_scale.save",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprite-voice/text",
        handler=_save_sprite_voice_text_route,
        name="characters.sprite_voice.text.save",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprite-voice/voice-type",
        handler=_save_sprite_voice_type_route,
        name="characters.sprite_voice.voice_type.save",
    ),
    Route(
        methods=frozenset({"POST"}),
        pattern="/api/characters/sprite-voice/delete",
        handler=_delete_sprite_voice_route,
        name="characters.sprite_voice.delete",
    ),
    Route(
        methods=frozenset({"DELETE"}),
        pattern="/api/characters/{name}",
        handler=_delete_character_route,
        body_kind=BodyKind.NONE,
        name="characters.delete",
    ),
)
