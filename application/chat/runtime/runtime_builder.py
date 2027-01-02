"""Construct chat runtime workflows, components, and ``AppRuntime``."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
import json
import logging
from typing import Any

from core.effects import AmbientEffectAsset, ImageEffectAsset


logger = logging.getLogger(__name__)


@dataclass(slots=True)
class _RuntimeComponents:
    workflow: Any
    input_queue: Any | None
    dialog_queue: Any | None
    presentation_queue: Any | None
    ui_worker: Any | None
    presentation_assets: Any
    effect_keyword_map: dict[str, str]
    text_processor: Any
    opencc: Any
    dialog_media_worker: Any | None = None
    effect_image_keyword_map: dict[str, ImageEffectAsset] = field(default_factory=dict)
    ambient_effect_keyword_map: dict[str, AmbientEffectAsset] = field(default_factory=dict)


def build_runtime_components(
    *,
    mode: str,
    args: Any,
    config: Any,
    startup: Any,
    initialization: Any,
) -> _RuntimeComponents:
    """Assemble workflow DAG queues, media assets, effects, and text processors."""
    from ai.llm.text_processor import TextProcessor, name_map
    from application.chat.build_effect_context import build_effect_context
    from application.chat.dialog_media import (
        build_session_asset_catalogs,
        create_asset_lookup_strategy,
    )
    from application.chat.presentation.assets import load_presentation_assets
    from application.runtime.workflow import (
        build_runtime_workflow,
        get_chat_workflow_handles,
    )
    from core.messaging.queue import ClearableQueue
    from core.paths import resource_path
    from opencc import OpenCC
    from sdk.desktop_only import is_mobile

    for character in config.config.characters:
        pronunciation_map = getattr(character, "pronunciation_map", None)
        if pronunciation_map:
            name_map.update(pronunciation_map)

    try:
        configured_backgrounds = str(
            getattr(args, "background_names", "") or ""
        )
        background_names = (
            json.loads(configured_backgrounds)
            if configured_backgrounds
            else [args.bg]
        )
    except (TypeError, json.JSONDecodeError):
        background_names = [args.bg]
    if not isinstance(background_names, list):
        background_names = [args.bg]
    assets = load_presentation_assets(config, background_names)
    media_selection_mode = str(
        getattr(args, "media_selection_mode", "indexed") or "indexed"
    ).strip().lower()
    effective_media_mode = media_selection_mode
    if media_selection_mode == "semantic" and not is_mobile():
        try:
            from ai.memory.media_assets import ensure_media_asset_indexes
        except ModuleNotFoundError as exc:
            logger.warning(
                "Semantic media indexing skipped; optional dependency unavailable: %s",
                exc,
                extra={"event": "chat.media.semantic.unavailable"},
            )
            effective_media_mode = "indexed"
            if hasattr(args, "media_selection_mode"):
                args.media_selection_mode = "indexed"
        else:
            catalogs = build_session_asset_catalogs(
                config,
                getattr(startup, "character_names", ()),
                getattr(assets, "background", None),
            )
            with initialization.phase("media.index"):
                ensure_media_asset_indexes(catalogs)
    elif media_selection_mode == "semantic":
        effective_media_mode = "indexed"
        if hasattr(args, "media_selection_mode"):
            args.media_selection_mode = "indexed"

    effect_context = build_effect_context(
        config,
        str(args.effect_names or "").strip(),
    )
    workflow_path = str(args.workflow or "").strip()
    if mode == "headless" and not workflow_path:
        workflow_path = str(resource_path("assets/system/workflow/headless.yaml"))
    with initialization.phase("workflow.build"):
        workflow = build_runtime_workflow(
            workflow_path=workflow_path,
            queue_factory=ClearableQueue,
        )
        handles = get_chat_workflow_handles(workflow)
        if effective_media_mode == "semantic":
            if handles.dialog_media_worker is None:
                raise RuntimeError(
                    "Semantic media selection requires the workflow export "
                    "chat.dialog_media_worker."
                )
            handles.dialog_media_worker.asset_lookup_strategy = (
                create_asset_lookup_strategy(effective_media_mode)
            )

    return _RuntimeComponents(
        workflow=workflow,
        input_queue=handles.input_queue,
        dialog_queue=handles.dialog_queue,
        presentation_queue=handles.presentation_queue,
        ui_worker=handles.ui_worker,
        presentation_assets=assets,
        effect_keyword_map=effect_context.keyword_map,
        text_processor=TextProcessor(),
        opencc=OpenCC("t2s"),
        dialog_media_worker=getattr(handles, "dialog_media_worker", None),
        effect_image_keyword_map=getattr(effect_context, "image_keyword_map", {}),
        ambient_effect_keyword_map=getattr(
            effect_context, "ambient_keyword_map", {}
        ),
    )


def build_app_runtime(
    *,
    config: Any,
    args: Any,
    startup: Any,
    runtime: _RuntimeComponents,
    ui_updates: Any,
    chat_turn_service: Any,
    capabilities: Any,
    stores: Any = None,
) -> tuple[Any, Any]:
    """Create ``ApplicationServices(stores=stores)`` and the session ``AppRuntime``."""
    from application.runtime.context import AppRuntime
    from application.runtime.services import ApplicationServices

    services = ApplicationServices(stores=stores)
    turn_context_pipeline = capabilities.build_turn_context_pipeline()
    turn_context_pipeline.register_dispatcher_hooks(
        getattr(startup.llm_manager, "hook_dispatcher", None)
    )
    app_runtime = AppRuntime(
        services=services,
        config=config,
        ui_update_manager=ui_updates,
        llm_manager=startup.llm_manager,
        tts_manager=startup.tts_manager,
        t2i_manager=startup.t2i_manager,
        bgm_list=runtime.presentation_assets.bgm_paths,
        effect_keyword_map=runtime.effect_keyword_map,
        effect_image_keyword_map=runtime.effect_image_keyword_map,
        ambient_effect_keyword_map=runtime.ambient_effect_keyword_map,
        user_input_queue=runtime.input_queue,
        dialog_queue=runtime.dialog_queue,
        presentation_queue=runtime.presentation_queue,
        text_processor=runtime.text_processor,
        opencc=runtime.opencc,
        player_character=str(getattr(args, "player_character", "") or ""),
        read_player_speech=bool(getattr(args, "read_player_speech", False)),
        allow_player_dialogue=bool(getattr(args, "allow_player_dialogue", True)),
        background=getattr(runtime.presentation_assets, "background", None),
        chat_turn_service=chat_turn_service,
        turn_context_pipeline=turn_context_pipeline,
        director_mode=getattr(args, "director_mode", None),
    )
    return services, app_runtime


def build_media_shutdown_callback(startup: Any) -> Callable[[], None] | None:
    """Return a coordinated shutdown callback for active TTS and T2I managers."""
    tts_manager = startup.tts_manager
    t2i_manager = getattr(startup, "t2i_manager", None)
    tts_fn = getattr(tts_manager, "shutdown", None)
    t2i_fn = getattr(t2i_manager, "shutdown", None)
    if not callable(tts_fn) and not callable(t2i_fn):
        return None

    def _shutdown_media_managers() -> None:
        from sdk.host import process_guard

        stop_server = not process_guard.is_host_managed()
        if callable(tts_fn):
            tts_fn(stop_server=stop_server)
        if callable(t2i_fn):
            try:
                t2i_fn(stop_server=stop_server)
            except TypeError:
                t2i_fn()

    return _shutdown_media_managers


def create_streaming_ui_updates(
    *,
    args: Any,
    transport: Any,
    runtime: _RuntimeComponents,
) -> Any:
    """Create ``StreamingUIUpdateManager`` with optional voice archive and replay recorder."""
    from application.chat.history.state import chat_history
    from application.chat.presentation.updates import StreamingUIUpdateManager
    from application.chat.voice_archive import VoiceArchive

    ui_updates = StreamingUIUpdateManager(
        transport.stream_sink,
        resource_urls=transport.resource_urls,
        chat_history=chat_history,
        bg_group=runtime.presentation_assets.background_sprites,
    )
    ui_updates.voice_archive = VoiceArchive(args.history) if args.history else None
    if args.history:
        from application.chat.history.replay_store import ReplayRecorder, ReplayStore

        ui_updates.replay_recorder = ReplayRecorder(ReplayStore(args.history))
    return ui_updates


def apply_player_ui_identity(args: Any, config: Any, ui_updates: Any) -> str:
    """Apply configured player character and display name on ``ui_updates``."""
    from application.chat.player_control import resolve_player_display_name

    player_name = str(getattr(args, "player_character", "") or "")
    if player_name:
        ui_updates.set_player_character(player_name)
    display_name = resolve_player_display_name(
        config,
        player_name,
        getattr(args, "user_display_name", ""),
    )
    if display_name and display_name != player_name:
        ui_updates.set_user_display_name(display_name)
    return player_name


def update_initial_player_portrait(
    player_name: str, config: Any, ui_updates: Any
) -> None:
    """Emit the initial player portrait sprite when a player character is selected."""
    if not player_name:
        return
    character = config.get_character_by_name(player_name)
    if character is not None and character.sprites:
        raw_idx = int(getattr(character, "portrait_sprite_index", 0) or 0)
        sprite_idx = raw_idx if 0 <= raw_idx < len(character.sprites) else 0
        ui_updates.update_player_portrait(player_name, sprite_idx)


def build_turn_state_emitter(
    transport: Any,
    get_turn_service: Callable[[], Any],
) -> Callable[[Any], None]:
    """Return a callback emitting serialized ``chat.turn.state`` events."""

    def emit_chat_turn_state(state: Any) -> None:
        options = get_turn_service().options
        transport.emit(
            {
                "options": {
                    "batchEnabled": options.batch_enabled,
                    "batchIdleSeconds": options.batch_idle_seconds,
                    "interruptEnabled": options.interrupt_enabled,
                },
                "type": "chat.turn.state",
                "state": {
                    "enabled": state.enabled,
                    "pendingCount": state.pending_count,
                    "pendingMessages": list(state.pending_messages),
                    "remainingSeconds": state.remaining_seconds,
                    "scheduled": state.scheduled,
                    "typing": state.typing,
                },
            }
        )

    return emit_chat_turn_state


def start_live_comments_service(
    args: Any,
    runtime: _RuntimeComponents,
    translate: Callable[..., str],
) -> None:
    """Start optional Bilibili live danmaku listener when ``room_id`` is configured."""
    if not args.room_id or runtime.input_queue is None:
        return
    print(translate("main.print_bili_start", id=args.room_id))
    try:
        from live.danmuku_handler import start_bilibili_service

        start_bilibili_service(args.room_id, user_input_queue=runtime.input_queue)
    except ImportError:
        pass


def _playback_settlement() -> Any | None:
    """The session's ``PlaybackSettlement``, if its ``AppRuntime`` was installed."""
    from application.runtime.context import try_get_app_runtime

    return getattr(try_get_app_runtime(), "playback", None)


def shutdown_streaming_session(session: Any) -> None:
    """Run ordered streaming session shutdown."""
    from application.chat.history.state import save_bg
    from application.chat.runtime.session_initialization import (
        log_shutdown_error,
        save_runtime_chat_history,
    )
    from application.runtime.shutdown import shutdown_chat_runtime

    bindings = getattr(session, "streaming_bindings", None)
    turn_service = getattr(session, "chat_turn_service", None)
    playback = _playback_settlement()

    def close_input() -> None:
        # Ends the open turn as closed before the recognizer it holds paused goes away. Its
        # voice may still be playing: it settles once the workers stopped (``settle_playback``).
        if playback is not None:
            playback.hold()
        if turn_service is not None:
            turn_service.close()
        if bindings is not None:
            bindings.runtime_asr.close()

    pre_shutdown = session.capabilities.compose_pre_shutdown(close_input)
    runtime = session._require_runtime()
    ui_updates = session.ui_updates
    shutdown_chat_runtime(
        workflow=runtime.workflow,
        services=getattr(session, "application_services", None),
        pre_shutdown=pre_shutdown,
        settle_playback=playback.finish if playback is not None else None,
        plugin_shutdown=session._shutdown_plugins,
        tts_shutdown=session._tts_shutdown(),
        save_history=lambda: save_runtime_chat_history(
            session.args.history, session.startup.llm_manager.get_messages()
        ),
        save_background=(
            (
                lambda: save_bg(
                    bg_path=ui_updates.current_background_path,
                    bgm_path=ui_updates.current_bgm_path,
                )
            )
            if ui_updates is not None
            else None
        ),
        emit_session_closed=lambda: session.transport.emit(
            {"type": "session.closed", "reason": "聊天会话已结束。"}
        ),
        close_stream_sink=session.transport.close,
        on_error=log_shutdown_error,
    )


def shutdown_headless_session(session: Any) -> None:
    """Run ordered headless session shutdown."""
    from application.chat.runtime.session_initialization import (
        log_shutdown_error,
        save_runtime_chat_history,
    )
    from application.runtime.shutdown import shutdown_chat_runtime

    runtime = session._require_runtime()
    save_history = None
    if session.args.history:

        def persist_history() -> bool:
            return save_runtime_chat_history(
                session.args.history,
                session.startup.llm_manager.get_messages(),
            )

        save_history = persist_history
    playback = _playback_settlement()
    shutdown_chat_runtime(
        workflow=runtime.workflow,
        services=getattr(session, "application_services", None),
        settle_playback=playback.finish if playback is not None else None,
        plugin_shutdown=session._shutdown_plugins,
        tts_shutdown=session._tts_shutdown(),
        save_history=save_history,
        on_error=log_shutdown_error,
    )


__all__ = [
    "_RuntimeComponents",
    "apply_player_ui_identity",
    "build_app_runtime",
    "build_media_shutdown_callback",
    "build_runtime_components",
    "build_turn_state_emitter",
    "create_streaming_ui_updates",
    "shutdown_headless_session",
    "shutdown_streaming_session",
    "start_live_comments_service",
    "update_initial_player_portrait",
]
