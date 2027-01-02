from __future__ import annotations

from typing import Any

from ai.llm.template_generator import normalize_selected_backgrounds
from application.chat.player_control import resolve_player, resolve_player_display_name
from application.chat.build_effect_context import build_effect_context
from application.chat.conversation_library import (
    remember_conversation,
    saved_conversation_launch,
)
from application.novel_theater import (
    materialize_novel_session_binding,
    rollback_novel_session_binding,
)
from application.chat.presentation.initial_sprite import (
    initial_sprite_path_for_characters,
)
from application.chat.host.lifecycle import chat_lifecycle_lock
from application.chat.host.session_lifecycle import ChatSessionLifecycle
from application.chat.host.launch_history import (
    persist_confirmed_history_path,
    plan_chat_history_launch,
    read_history_behavior_id,
    resolve_chat_history_path,
    resume_template_memory_mode,
    resume_template_outfit_preferences,
)
from application.chat.host.mobile_access import configure_mobile_access
from application.chat.host.projection import (
    TRANSPARENT_BACKGROUND_NAME,
    _is_transparent_background_name,
    _chat_runtime_closing,
    _chat_runtime_mode,
    _chat_stream_initial_snapshot,
)
from application.chat.composition import (
    LAUNCH_FAILURE_PREFIX,
    _chat_process_running,
    _chat_snapshot,
    _launch_chat as _launch_runtime_chat,
    _session_lifecycle,
)
from application.chat.start_chat import start_chat
from application.chat.stop_chat import stop_chat
from application.plugins.session_behaviors import find_session_behavior_plugin_id
from application.chat.templates import (
    _compose_for_llm,
    _latest_history_json,
    _list_templates,
    _load_template_session_payload,
    _repair_template_parts_from_session_if_needed,
    _resolve_launch_primary_characters,
    _resolve_template_character_names,
    _resume_template_parts,
    _scenario_from_template_like,
)
from application.chat.dialog_formats import normalize_output_format
from application.runtime.dependencies import runtime_dependency_error_from_text
from application.runtime.state import BridgeState
from application.story.coordinator import (
    clear_story_session,
    release_unbound_story_session,
)
from application.usage.cast import session_cast_fields
from frontend_bridge_core.effects import EffectConfigAdapter
from frontend_bridge_core.i18n_helpers import bridge_error, bridge_tr
from sdk.exception import AppError
from sdk.logging import get_logger


logger = get_logger(__name__)

CHAT_RUNTIME_READY_TIMEOUT_SECONDS = 20.0


def _selected_background_names(source: dict[str, Any]) -> list[str]:
    raw = source.get("backgroundNames")
    values = raw if isinstance(raw, list) else []
    fallback = str(source.get("backgroundName") or source.get("background") or "").strip()
    return normalize_selected_backgrounds(values, fallback) or [TRANSPARENT_BACKGROUND_NAME]


def _usable_media_selection_mode(requested: object) -> str:
    mode = (
        "semantic"
        if str(requested or "").strip().lower() == "semantic"
        else "indexed"
    )
    if mode == "semantic":
        # Wait through the existing initializer instead of changing the
        # selected strategy (and persisted template) on a cold start.
        from application.memory.manage_memories import wait_for_memory_ready

        wait_for_memory_ready()
    return mode


def _generate_system_template_for_mode(
    state: BridgeState,
    *,
    characters: list[str],
    background: Any,
    source: dict[str, Any],
    media_selection_mode: str,
    output_format: str = "json_v1",
) -> str:
    prompt_mode = str(source.get("characterPromptMode") or "").strip().lower()
    primary = source.get("primaryCharacters") if prompt_mode == "compact" else None
    content, _ = state.template_generator.generate_chat_template(
        characters,
        background,
        bool(source.get("useEffect", True)),
        bool(source.get("useCg", False)),
        bool(source.get("useTranslation", True)),
        bool(source.get("useCot", False)),
        bool(source.get("useChoice", True)),
        bool(source.get("useNarration", True)),
        bool(source.get("useStat", True)),
        max_speech_chars=max(0, int(source.get("maxSpeechChars") or 0)),
        max_dialog_items=max(0, int(source.get("maxDialogItems") or 0)),
        primary_characters=primary,
        media_selection_mode=media_selection_mode,
        player_character=str(source.get("playerCharacter") or ""),
        read_player_speech=bool(source.get("readPlayerSpeech", False)),
        allow_player_dialogue=bool(source.get("allowPlayerDialogue", True)),
        output_format=normalize_output_format(output_format),
    )
    return content


def wait_for_chat_runtime_ready(
    state: BridgeState,
    stream_info: dict[str, Any],
    *,
    timeout: float = CHAT_RUNTIME_READY_TIMEOUT_SECONDS,
) -> None:
    session_id = str(stream_info.get("sessionId") or "").strip()
    chat_stream = getattr(state, "chat_stream", None)
    if not session_id or chat_stream is None:
        return
    wait_for_producer = getattr(chat_stream, "wait_for_producer", None)
    if wait_for_producer is None:
        return
    if wait_for_producer(session_id, timeout=timeout):
        return
    error = bridge_error(RuntimeError, state, "chat_not_ready")
    lifecycle = _session_lifecycle(state)
    launch_id = lifecycle.adopt_current().launch_id
    try:
        stop_chat(state, reason=bridge_tr(state, "chat.start_timeout"))
    finally:
        try:
            lifecycle.release_stream(session_id)
        finally:
            lifecycle.report_failure(error, session_id=session_id, launch_id=launch_id)
    raise error


def _complete_chat_launch(
    state: BridgeState,
    *,
    lifecycle: ChatSessionLifecycle,
    message: str,
    session_base: dict[str, Any],
    stream_info: dict[str, str],
    use_react_runtime: bool,
) -> dict[str, Any] | None:
    """Bind and confirm a launched session, or return its dependency-error result."""
    dependency_error = runtime_dependency_error_from_text(message)
    if dependency_error:
        lifecycle.failed(message)
        state.chat_session = {**state.chat_session, **session_base}
        return _chat_snapshot(
            state,
            "error",
            message,
            extra={"runtimeDependencyError": dependency_error},
        )
    if message.startswith(LAUNCH_FAILURE_PREFIX):
        lifecycle.failed(message)
        raise RuntimeError(message)
    state.chat_session = {
        **state.chat_session,
        **session_base,
        "sessionId": "",
    }
    initial_background_path = str(
        _chat_snapshot(state, "idle", "").get("backgroundPath") or ""
    )
    if use_react_runtime:
        state.chat_session = {
            **state.chat_session,
            "sessionId": str(stream_info.get("sessionId") or ""),
        }
    if (
        use_react_runtime
        and stream_info.get("sessionId")
        and state.chat_stream is not None
    ):
        state.chat_stream.update_session_snapshot(
            str(stream_info["sessionId"]),
            {
                "backgroundPath": initial_background_path,
                "bgmPath": "",
                "cgPath": "",
                "characterName": session_base["characterName"],
                "dialogText": "",
                "historyPath": session_base["historyPath"],
                "status": "idle",
                "statusMessage": message,
                "userDisplayName": session_base["userDisplayName"],
                "voiceLanguage": str(state.chat_session.get("voiceLanguage") or "ja"),
            },
        )
        wait_for_chat_runtime_ready(state, stream_info)
    lifecycle.connected()
    return None


def start_chat_initialization(
    state: BridgeState,
    body: dict[str, Any],
) -> dict[str, Any]:
    mode = str(body.get("mode") or "").strip().lower()
    if mode == "reconfigure":
        from application.chat.reconfigure_conversation import (
            prepare_conversation_edit,
            restart_edited_conversation,
        )

        payload = body.get("payload")
        if not isinstance(payload, dict):
            raise ValueError("payload must be an object")
        conversation_id = str(body.get("conversationId") or "")
        edited = prepare_conversation_edit(state, conversation_id, payload)
        return start_chat(
            state,
            mode=mode,
            before_launch=lambda: restart_edited_conversation(state, conversation_id, edited),
            launch=lambda stream: launch_chat(state, edited, init_stream_info=stream),
        )
    if mode == "launch":
        payload = body.get("payload")
        if not isinstance(payload, dict):
            raise ValueError("payload must be an object when mode is 'launch'")

        def launch_request(stream_info: dict[str, str]) -> dict[str, Any]:
            return launch_chat(state, payload, init_stream_info=stream_info)

        launch = launch_request
    elif mode == "resume-last":
        enable_mobile_access = body.get("enableMobileAccess")
        if "enableMobileAccess" in body and not isinstance(enable_mobile_access, bool):
            raise ValueError("enableMobileAccess must be a boolean")

        def resume_request(stream_info: dict[str, str]) -> dict[str, Any]:
            return resume_last_chat(
                state,
                init_stream_info=stream_info,
                enable_mobile_access=enable_mobile_access,
            )

        launch = resume_request
    else:
        raise ValueError("mode must be 'launch' or 'resume-last'")
    return start_chat(state, mode=mode, launch=launch)


def launch_chat(
    state: BridgeState,
    body: dict[str, Any],
    *,
    init_stream_info: dict[str, str] | None = None,
) -> dict[str, Any]:
    with chat_lifecycle_lock(state):
        return _launch_chat_locked(state, body, init_stream_info=init_stream_info)


def _launch_chat_locked(
    state: BridgeState,
    body: dict[str, Any],
    *,
    init_stream_info: dict[str, str] | None = None,
) -> dict[str, Any]:
    if _chat_runtime_closing(state):
        raise bridge_error(RuntimeError, state, "chat_closing")
    mobile_access_enabled = bool(body.get("enableMobileAccess", False))
    if not mobile_access_enabled:
        configure_mobile_access(state, enabled=False)
    template_id = str(body.get("templateId") or "")
    rows = _list_templates(state)
    row = next((item for item in rows if item["id"] == template_id), None)
    has_inline_template = "scenario" in body or "system" in body
    if has_inline_template:
        scenario = str(body.get("scenario") or "")
        system_template = str(body.get("system") or "")
        row = {
            "content": _compose_for_llm(scenario, system_template),
            "id": template_id or "_temp.txt",
            "name": str(body.get("templateName") or template_id or "_temp"),
            "scenario": scenario,
            "system": system_template,
        }
    elif row is None:
        raise KeyError(f"template not found: {template_id}")
    requested_media_mode = body.get("mediaSelectionMode")
    if requested_media_mode is None:
        requested_media_mode = row.get("mediaSelectionMode")
    media_selection_mode = _usable_media_selection_mode(requested_media_mode)
    requested_output_format = body.get("outputFormat")
    if requested_output_format is None:
        requested_output_format = row.get("outputFormat")
    output_format = normalize_output_format(requested_output_format)
    characters = _resolve_template_character_names(
        state,
        body.get("characters") or [],
    )
    player_character = resolve_player(state.config_manager, characters, body.get("playerCharacter"))
    primary_characters = _resolve_launch_primary_characters(
        state,
        body,
        characters,
        player_character,
    )
    first_character = next(
        (name for name in characters if name != player_character),
        "",
    )
    init_sprite_path = initial_sprite_path_for_characters(
        state.config_manager,
        str(body.get("initSpritePath") or ""),
        characters,
    )
    room_id = str(
        body.get("roomId")
        or state.config_manager.config.system_config.live_room_id
        or ""
    )
    if _chat_process_running():
        configure_mobile_access(
            state,
            enabled=mobile_access_enabled,
        )
        return _chat_snapshot(
            state,
            None,
            "",
            extra={"statusMessage": bridge_tr(state, "chat.already_running")},
        )
    start_fresh_history = bool(body.get("resetHistory"))
    history_target = plan_chat_history_launch(
        state,
        {**body, "characters": characters},
        row,
        start_fresh=start_fresh_history,
    )
    history_path = history_target.history_path
    user_scenario = _scenario_from_template_like(row)
    system_template = str(row.get("system") or "")
    user_scenario, system_template = _repair_template_parts_from_session_if_needed(
        state,
        user_scenario,
        system_template,
    )
    if start_fresh_history:
        clear_story_session(state)
    background_names = _selected_background_names(body)
    selected_bg = background_names[0]
    user_display_name = resolve_player_display_name(
        state.config_manager, player_character, body.get("userDisplayName"),
    )
    raw_memory_mode = str(body.get("memoryMode") or "").strip()
    is_novel_launch = (
        body.get("behaviorId") == "novel_theater" or bool(body.get("novelDocId"))
    )
    if not raw_memory_mode and (body.get("storyPath") or is_novel_launch):
        raw_memory_mode = "isolated"
    raw_initial_outfits = body.get("initialOutfits")
    behavior_id = str(body.get("behaviorId") or "").strip()
    raw_behavior_config = body.get("behaviorConfig")
    behavior_config = (
        dict(raw_behavior_config)
        if isinstance(raw_behavior_config, dict)
        else {}
    )
    behavior_plugin_id = (
        find_session_behavior_plugin_id(behavior_id) if behavior_id else ""
    )
    effective_behavior_id = behavior_id or ("novel_theater" if is_novel_launch else "")
    if effective_behavior_id and not start_fresh_history:
        existing_behavior_id = read_history_behavior_id(history_path)
        if existing_behavior_id and existing_behavior_id != effective_behavior_id:
            if str(body.get("historyPath") or "").strip():
                raise AppError(
                    "behavior.identity_mismatch",
                    params={
                        "expectedBehaviorId": effective_behavior_id,
                        "actualBehaviorId": existing_behavior_id,
                    },
                    fallback_message=(
                        f"History is bound to behavior '{existing_behavior_id}', "
                        f"not '{effective_behavior_id}'."
                    ),
                    http_status=409,
                )
            history_target = plan_chat_history_launch(
                state,
                {**body, "characters": characters},
                row,
                start_fresh=True,
            )
            history_path = history_target.history_path
            clear_story_session(state)
    editor_session = (
        body.get("editorSession") if isinstance(body.get("editorSession"), dict) else {}
    )
    raw_preset_ids = (
        body.get("selectedPresetIds")
        if isinstance(body.get("selectedPresetIds"), list)
        else editor_session.get("selectedPresetIds")
    )
    selected_preset_ids = [
        str(pid).strip()
        for pid in (raw_preset_ids if isinstance(raw_preset_ids, list) else ())
        if str(pid).strip()
    ]
    base_scenario = str(
        body["baseScenario"]
        if isinstance(body.get("baseScenario"), str)
        else (
            editor_session["baseScenario"]
            if isinstance(editor_session.get("baseScenario"), str)
            else user_scenario
        )
    )
    session_base = {
        "playerCharacter": player_character,
        "readPlayerSpeech": bool(body.get("readPlayerSpeech", False)),
        "allowPlayerDialogue": bool(body.get("allowPlayerDialogue", True)),
        "backgroundName": selected_bg,
        "backgroundNames": background_names,
        "characterName": first_character,
        **session_cast_fields(state.config_manager, characters, player_character),
        "historyPath": history_path.as_posix(),
        "sessionId": "",
        "templateId": template_id,
        "templateName": str(row.get("name") or body.get("templateName") or ""),
        "baseScenario": base_scenario,
        "selectedPresetIds": selected_preset_ids,
        "useCg": bool(body.get("useCg", False)),
        "userDisplayName": user_display_name,
        "voiceLanguage": str(
            state.config_manager.config.system_config.voice_language or "ja"
        ),
        "workflowPath": str(body.get("workflowPath") or ""),
        "memoryMode": raw_memory_mode,
        "behaviorId": behavior_id,
        "behaviorConfig": behavior_config,
        "behaviorPluginId": behavior_plugin_id,
        "autoOutfitSwitch": (
            bool(body["autoOutfitSwitch"])
            if isinstance(body.get("autoOutfitSwitch"), bool)
            else None
        ),
        "initialOutfits": (
            dict(raw_initial_outfits)
            if isinstance(raw_initial_outfits, dict)
            else {}
        ),
    }
    release_unbound_story_session(state, session_base["historyPath"])
    novel_binding_handle = (
        materialize_novel_session_binding(state, body, history_path)
        if is_novel_launch
        else None
    )
    try:
        state.chat_session = {**state.chat_session, **session_base}
        initial_snapshot = _chat_stream_initial_snapshot(_chat_snapshot(state, "idle", ""))
        use_react_runtime = _chat_runtime_mode(state) == "react"
        stream_info = init_stream_info or (
            state.chat_stream.create_session(initial_snapshot)
            if use_react_runtime and state.chat_stream is not None
            else {}
        )
        effect_context = build_effect_context(
            EffectConfigAdapter(state.config_manager),
            body.get("effectNames") if isinstance(body.get("effectNames"), list) else [],
        )
        effect_names_str = ",".join(effect_context.selected_names)
        lifecycle = _session_lifecycle(
            state,
            configure_mobile=configure_mobile_access,
            remember_history=persist_confirmed_history_path,
        )
        launch_id = lifecycle.begin(
            str(stream_info.get("sessionId") or ""),
            history_path=history_path if init_stream_info is None else "",
            mobile_enabled=mobile_access_enabled,
            mobile_on_connected=init_stream_info is None or not use_react_runtime,
            remember_on_connected=init_stream_info is None,
        )
        message = lifecycle.launch(
            lambda: _launch_runtime_chat(
                state,
                session_id=str(stream_info.get("sessionId") or ""),
                launch_id=launch_id,
                character_names=characters,
                effect_names=effect_names_str,
                effect_context=effect_context,
                history_file=history_path.as_posix(),
                init_sprite_path=init_sprite_path,
                show_initial_sprite=(
                    False
                    if (is_novel_launch and "showInitialSprite" not in body)
                    else body.get("showInitialSprite", True) is not False
                ),
                room_id=room_id,
                selected_bg=selected_bg,
                selected_backgrounds=background_names,
                system_template=system_template,
                use_cg=bool(body.get("useCg")),
                user_scenario=user_scenario,
                stream_endpoint=(
                    str(stream_info.get("producerEndpoint") or "") if use_react_runtime else ""
                ),
                init_stream_endpoint=(
                    str(stream_info.get("producerEndpoint") or "") if not use_react_runtime else ""
                ),
                workflow_path=str(body.get("workflowPath") or ""),
                media_selection_mode=media_selection_mode,
                output_format=output_format,
                **(
                    {"primary_character_names": primary_characters}
                    if primary_characters is not None
                    else {}
                ),
                **(
                    {"use_current_template_for_history": True}
                    if body.get("useCurrentTemplateForHistory")
                    else {}
                ),
            )
        )
        failure = _complete_chat_launch(
            state,
            lifecycle=lifecycle,
            message=message,
            session_base=session_base,
            stream_info=stream_info,
            use_react_runtime=use_react_runtime,
        )
        if failure is not None:
            rollback_novel_session_binding(novel_binding_handle)
            return failure
    except BaseException:
        rollback_novel_session_binding(novel_binding_handle)
        raise
    try:
        remember_conversation(state, history_path, {
            **body,
            "backgroundName": selected_bg,
            "backgroundNames": background_names,
            "characters": characters,
            "scenario": user_scenario,
            "system": system_template,
            "templateName": row.get("name", ""),
            "mediaSelectionMode": media_selection_mode,
            "outputFormat": output_format,
            "initSpritePath": init_sprite_path,
            **(
                {"behaviorId": behavior_id, "behaviorConfig": behavior_config}
                if behavior_id
                else {}
            ),
        })
    except OSError:
        logger.exception("Chat launched but its conversation settings could not be saved")
    return _chat_snapshot(
        state,
        "idle",
        "",
        extra={
            "statusMessage": message,
            **({"_chatInitStreamAttached": True} if init_stream_info else {}),
            **(
                {"_pendingHistoryPath": history_path.as_posix()}
                if init_stream_info
                else {}
            ),
        },
    )


def resume_last_chat(
    state: BridgeState,
    *,
    init_stream_info: dict[str, str] | None = None,
    enable_mobile_access: bool | None = None,
) -> dict[str, Any]:
    with chat_lifecycle_lock(state):
        return _resume_last_chat_locked(
            state,
            init_stream_info=init_stream_info,
            enable_mobile_access=enable_mobile_access,
        )


def _resume_last_chat_locked(
    state: BridgeState,
    *,
    init_stream_info: dict[str, str] | None = None,
    enable_mobile_access: bool | None = None,
) -> dict[str, Any]:
    if _chat_runtime_closing(state):
        raise bridge_error(RuntimeError, state, "chat_closing")
    session = _load_template_session_payload(state) or {}
    mobile_access_enabled = (
        bool(session.get("enableMobileAccess", False))
        if enable_mobile_access is None
        else enable_mobile_access
    )
    if not mobile_access_enabled:
        configure_mobile_access(state, enabled=False)
    session_history_path = str(session.get("historyPath") or "").strip()
    history_path = (
        resolve_chat_history_path(
            state,
            {"historyPath": session_history_path},
            session,
        )
        if session_history_path
        else _latest_history_json(state.history_dir)
    )
    if history_path is None:
        raise bridge_error(FileNotFoundError, state, "chat_history_missing")
    saved_launch = saved_conversation_launch(state, history_path)
    if saved_launch is not None:
        if enable_mobile_access is not None:
            saved_launch = {**saved_launch, "enableMobileAccess": enable_mobile_access}
        return launch_chat(state, saved_launch, init_stream_info=init_stream_info)
    template_parts = _resume_template_parts(state)
    session_scenario = str(session.get("scenario") or "")
    session_system = str(session.get("system") or "")
    if session_scenario.strip() or session_system.strip():
        template_parts = (
            session_scenario,
            session_system,
            str(session.get("templateFileDropdown") or "_temp.txt"),
        )
    if template_parts is None:
        raise bridge_error(FileNotFoundError, state, "chat_template_missing")
    scenario, system_template, template_id = template_parts
    selected_characters = _resolve_template_character_names(
        state,
        session.get("selectedCharacters") or [],
    )
    requested_media_mode = session.get("mediaSelectionMode")
    media_selection_mode = _usable_media_selection_mode(requested_media_mode)
    output_format = normalize_output_format(session.get("outputFormat"))
    player_character = resolve_player(state.config_manager, selected_characters, session.get("playerCharacter"))
    primary_characters = _resolve_launch_primary_characters(
        state,
        session,
        selected_characters,
        player_character,
    )
    first_character = next((name for name in selected_characters if name != player_character), "")
    init_sprite_path = initial_sprite_path_for_characters(
        state.config_manager,
        str(session.get("initSpritePath") or ""),
        selected_characters,
    )
    room_id = str(
        session.get("roomId")
        or state.config_manager.config.system_config.live_room_id
        or ""
    )
    background_names = _selected_background_names(session)
    selected_bg = background_names[0]
    user_display_name = resolve_player_display_name(
        state.config_manager, player_character, session.get("userDisplayName"),
    )
    session_base = {
        "playerCharacter": player_character,
        "readPlayerSpeech": bool(session.get("readPlayerSpeech", False)),
        "allowPlayerDialogue": bool(session.get("allowPlayerDialogue", True)),
        "backgroundName": selected_bg,
        "backgroundNames": background_names,
        "characterName": first_character,
        **session_cast_fields(state.config_manager, selected_characters, player_character),
        "historyPath": history_path.as_posix(),
        "sessionId": "",
        "templateId": template_id,
        "userDisplayName": user_display_name,
        "voiceLanguage": str(
            session.get("voiceLanguage")
            or state.config_manager.config.system_config.voice_language
            or "ja"
        ),
        "workflowPath": str(session.get("workflowPath") or ""),
        "memoryMode": resume_template_memory_mode(session, history_path),
        **resume_template_outfit_preferences(session, history_path),
    }
    release_unbound_story_session(state, session_base["historyPath"])
    if _chat_process_running():
        state.chat_session = {**state.chat_session, **session_base}
        configure_mobile_access(
            state,
            enabled=mobile_access_enabled,
        )
        return _chat_snapshot(
            state,
            None,
            "",
            extra={"statusMessage": bridge_tr(state, "chat.already_running")},
        )
    state.chat_session = {**state.chat_session, **session_base}
    initial_snapshot = _chat_stream_initial_snapshot(_chat_snapshot(state, "idle", ""))
    use_react_runtime = _chat_runtime_mode(state) == "react"
    stream_info = init_stream_info or (
        state.chat_stream.create_session(initial_snapshot)
        if use_react_runtime and state.chat_stream is not None
        else {}
    )
    lifecycle = _session_lifecycle(
        state,
        configure_mobile=configure_mobile_access,
    )
    launch_id = lifecycle.begin(
        str(stream_info.get("sessionId") or ""),
        mobile_enabled=mobile_access_enabled,
        mobile_on_connected=init_stream_info is None or not use_react_runtime,
    )
    message = lifecycle.launch(
        lambda: _launch_runtime_chat(
            state,
            session_id=str(stream_info.get("sessionId") or ""),
            launch_id=launch_id,
            character_names=selected_characters,
            history_file=history_path.as_posix(),
            init_sprite_path=init_sprite_path,
            show_initial_sprite=session.get("showInitialSprite", True) is not False,
            room_id=room_id,
            selected_bg=selected_bg,
            selected_backgrounds=background_names,
            system_template=system_template,
            use_cg=bool(session.get("useCg", False)),
            user_scenario=scenario,
            stream_endpoint=(
                str(stream_info.get("producerEndpoint") or "") if use_react_runtime else ""
            ),
            init_stream_endpoint=(
                str(stream_info.get("producerEndpoint") or "") if not use_react_runtime else ""
            ),
            workflow_path=str(session.get("workflowPath") or ""),
            media_selection_mode=media_selection_mode,
            output_format=output_format,
            **(
                {"primary_character_names": primary_characters}
                if primary_characters is not None
                else {}
            ),
        )
    )
    failure = _complete_chat_launch(
        state,
        lifecycle=lifecycle,
        message=message,
        session_base=session_base,
        stream_info=stream_info,
        use_react_runtime=use_react_runtime,
    )
    if failure is not None:
        return failure
    return _chat_snapshot(
        state,
        "idle",
        "",
        extra={
            "statusMessage": message,
            **({"_chatInitStreamAttached": True} if init_stream_info else {}),
        },
    )
