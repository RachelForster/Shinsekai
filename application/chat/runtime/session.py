"""Own chat session runtime composition and lifecycle."""

from __future__ import annotations

from collections.abc import Callable, Sequence
import contextlib
import logging
import sys
import threading
import time
from typing import Any

from application.usage.cast import meter_chat
from application.chat.capabilities import (
    SessionCapabilitySet,
    SessionRuntimeCapabilityContext,
    StreamingWiringCapabilityContext,
    build_default_session_capabilities,
)
from application.chat.runtime import runtime_builder as _rb
from application.chat.runtime import session_initialization as _si
from application.chat.runtime.runtime_builder import _RuntimeComponents
from application.chat.runtime.session_initialization import (
    ChatBootstrapEndpoints,
    ChatLaunchOptions,
    ChatSessionTransport,
    _ChatInitialization,
    save_runtime_chat_history,
)
from application.chat.runtime.startup import (
    ChatStartupContext,
    ChatStartupProviders,
    MissingLlmProviderError,
    create_chat_startup_context,
    load_chat_config,
    load_chat_config_with_stores,
)


logger = logging.getLogger(__name__)
_default_load_chat_config = load_chat_config
_active_initialization: _ChatInitialization | None = None


def peek_launch_endpoints() -> ChatBootstrapEndpoints:
    """Read early producer endpoints without consuming bridge launch config."""
    return _si.peek_launch_endpoints(sys.argv[1:])


def parse_launch_options(
    transport: ChatSessionTransport,
    *,
    launch_config: dict[str, Any] | None = None,
    argv: Sequence[str] | None = None,
    config_loader: Callable[[], Any] | None = None,
) -> ChatLaunchOptions:
    """Load process configuration, translations, and command-line launch options."""
    started_at = time.perf_counter()
    initialization = _initialization_for(transport)
    _si.apply_environment_from_system_config()
    _import_builtin_tools()

    stores: Any | None = None
    with initialization.phase("config.load"):
        if config_loader is not None:
            loaded = config_loader()
            if isinstance(loaded, tuple) and len(loaded) == 2:
                config, stores = loaded
            else:
                config = loaded
        elif load_chat_config is _default_load_chat_config:
            config, stores = load_chat_config_with_stores()
        else:
            config = load_chat_config()

    try:
        args, tr, tr_in_bundle, create_asr, asr_lang = _si.parse_i18n_and_launch_args(
            initialization, config, launch_config=launch_config, argv=argv
        )
    except BaseException:
        _si.close_stores_quietly(stores)
        raise

    return ChatLaunchOptions(
        args=args,
        config=config,
        translate=tr,
        translate_bundle=tr_in_bundle,
        create_asr_adapter=create_asr,
        asr_language=asr_lang,
        started_at=started_at,
        stores=stores,
    )


def create_chat_session(
    options: ChatLaunchOptions,
    transport: ChatSessionTransport,
    *,
    capabilities: SessionCapabilitySet | None = None,
    providers: ChatStartupProviders | None = None,
) -> StreamingChatSession | HeadlessChatSession:
    """Create the selected session after assembling provider dependencies."""
    stores = _si.take_launch_stores(options)
    initialization: _ChatInitialization | None = None
    try:
        options.args.media_selection_mode = _si.resolve_effective_media_selection_mode(
            getattr(options.args, "media_selection_mode", "indexed")
        )
        initialization = _initialization_for(transport)
        active_capabilities = (
            capabilities
            if capabilities is not None
            else build_default_session_capabilities()
        )

        def configure_plugin_runtime(plugin_manager: Any | None) -> None:
            _si.bind_session_plugin_runtime(
                plugin_manager,
                transport=transport,
                capabilities=active_capabilities,
                args=options.args,
                config=options.config,
            )

        startup_kwargs: dict[str, Any] = {
            "config": options.config,
            "init_service": initialization.service,
            "translate": options.translate,
            "phase": initialization.phase,
            "on_plugins_loaded": configure_plugin_runtime,
            "capabilities": active_capabilities,
        }
        if providers is not None:
            startup_kwargs["providers"] = providers
        if stores is not None:
            startup_kwargs["stores"] = stores

        startup = create_chat_startup_context(options.args, **startup_kwargs)
        session_cls: type[StreamingChatSession] | type[HeadlessChatSession] | None = (
            StreamingChatSession
            if options.args.stream_endpoint
            else HeadlessChatSession if options.args.headless else None
        )
        if session_cls is not None:
            return session_cls(
                options,
                startup,
                transport,
                initialization,
                capabilities=active_capabilities,
                stores=stores,
            )
        raise SystemExit(
            "The Qt chat window has been retired; launch chat through React/Tauri "
            "or pass --headless."
        )
    except MissingLlmProviderError as exc:
        _si.close_stores_quietly(stores)
        if initialization is not None:
            initialization.fail(exc)
        print(options.translate("main.err_select_llm"))
        raise
    except BaseException:
        _si.close_stores_quietly(stores)
        raise


def cancel_chat_initialization() -> None:
    if _active_initialization is not None:
        _active_initialization.cancel()


def fail_chat_initialization(exc: BaseException) -> None:
    if _active_initialization is not None:
        _active_initialization.fail(exc)


def _initialization_for(transport: ChatSessionTransport) -> _ChatInitialization:
    global _active_initialization
    current = _active_initialization
    if current is not None and current.transport is transport:
        status = str(current.service.snapshot().get("status") or "")
        if status not in {"succeeded", "failed", "cancelled"}:
            return current
    current = _ChatInitialization(transport)
    _active_initialization = current
    return current


class _BaseChatSession:
    mode = "unknown"

    def __init__(
        self,
        options: ChatLaunchOptions,
        startup: ChatStartupContext,
        transport: ChatSessionTransport,
        initialization: _ChatInitialization,
        *,
        capabilities: SessionCapabilitySet | None = None,
        stores: Any = None,
    ) -> None:
        self.options = options
        self.args = options.args
        self.startup = startup
        self.transport = transport
        self.initialization = initialization
        self.capabilities = (
            capabilities
            if capabilities is not None
            else build_default_session_capabilities()
        )
        self.runtime: _RuntimeComponents | None = None
        self.ui_updates: Any | None = None
        self.chat_turn_service: Any | None = None
        self.application_services: Any | None = None
        self._owned_stores: Any | None = _si.claim_session_stores(
            options, startup, stores=stores
        )
        self._shutdown_requested = threading.Event()

    @property
    def config(self) -> Any:
        return self.startup.config

    def _build_runtime(self) -> _RuntimeComponents:
        self.runtime = _rb.build_runtime_components(
            mode=self.mode,
            args=self.args,
            config=self.config,
            startup=self.startup,
            initialization=self.initialization,
        )
        return self.runtime

    def _create_turn_service(
        self,
        *,
        on_state_change: Callable[[Any], None] | None = None,
    ) -> Any:
        from application.chat.runtime.turn_wiring import create_chat_turn_service

        runtime = self._require_runtime()
        self.chat_turn_service = create_chat_turn_service(
            config=self.config,
            user_input_queue=runtime.input_queue,
            dialog_queue=runtime.dialog_queue,
            presentation_queue=runtime.presentation_queue,
            llm_manager=self.startup.llm_manager,
            ui_worker=runtime.ui_worker,
            ui_updates=self.ui_updates,
            on_state_change=on_state_change,
        )
        return self.chat_turn_service

    def _install_app_runtime(self) -> None:
        from application.runtime.context import set_app_runtime

        runtime = self._require_runtime()
        services, app_runtime = _rb.build_app_runtime(
            config=self.config,
            args=self.args,
            startup=self.startup,
            runtime=runtime,
            ui_updates=self.ui_updates,
            chat_turn_service=self.chat_turn_service,
            capabilities=self.capabilities,
            stores=self._owned_stores,
        )
        self.application_services = services
        self._owned_stores = None
        set_app_runtime(app_runtime)

    def _configure_capabilities_runtime(self) -> Any:
        from application.runtime.context import try_get_app_runtime

        app_runtime = try_get_app_runtime()
        self.capabilities.configure_session_runtime(
            SessionRuntimeCapabilityContext(
                mode=self.mode,
                args=self.args,
                config=self.config,
                startup=self.startup,
                transport=self.transport,
                runtime=self._require_runtime(),
                ui_updates=self.ui_updates,
                chat_turn_service=self.chat_turn_service,
                app_runtime=app_runtime,
            )
        )
        return app_runtime

    def _start_workflow(self) -> None:
        with self.initialization.phase("workflow.start"):
            self._require_runtime().workflow.start()

    def _wait_for_shutdown(self) -> None:
        restore_interrupt_handlers = _si.install_interrupt_handlers()
        try:
            while not self._shutdown_requested.wait(1):
                pass
        except KeyboardInterrupt:
            pass
        finally:
            restore_interrupt_handlers()

    def _shutdown_plugins(self) -> None:
        from application.chat.runtime.plugin_bridge import try_unbind_plugin_runtimes

        try:
            if self.startup.plugin_manager is not None:
                self.startup.plugin_manager.shutdown_all()
        finally:
            try_unbind_plugin_runtimes()
            self.capabilities.on_shutdown()

    def _tts_shutdown(self) -> Callable[[], None] | None:
        return _rb.build_media_shutdown_callback(self.startup)

    def _close_unowned_stores(self) -> None:
        stores = self._owned_stores
        self._owned_stores = None
        if self.application_services is None:
            _si.close_stores_quietly(stores)

    def close(self) -> None:
        """Release any runtime or pre-session stores owned by this session."""
        try:
            if self.runtime is not None:
                self._shutdown()
        finally:
            self._close_unowned_stores()

    def _run_session_lifecycle(self, setup_fn: Callable[[], None]) -> None:
        try:
            setup_fn()
        except BaseException:
            with contextlib.suppress(Exception):
                self.close()
            raise
        try:
            self._wait_for_shutdown()
        finally:
            self.close()

    def _shutdown(self) -> None:
        raise NotImplementedError

    def _require_runtime(self) -> _RuntimeComponents:
        if self.runtime is None:
            raise RuntimeError("chat session runtime has not been built")
        return self.runtime


class StreamingChatSession(_BaseChatSession):
    """Run a realtime chat session backed by a streaming transport."""

    mode = "stream"

    def run(self) -> None:
        def setup() -> None:
            runtime = self._build_runtime()
            with self.initialization.phase("stream.runtime.setup"):
                self.ui_updates = _rb.create_streaming_ui_updates(
                    args=self.args,
                    transport=self.transport,
                    runtime=runtime,
                )
                self._configure_stream_runtime()
                player_name = _rb.apply_player_ui_identity(
                    self.args, self.config, self.ui_updates
                )
            self._start_workflow()
            _rb.update_initial_player_portrait(
                player_name, self.config, self.ui_updates
            )
            self._present_initial_ui()
            self.capabilities.on_session_ready()
            self.initialization.complete()
            self._start_live_comments()
            self._log_ready()

        with meter_chat(self.startup, self.args):
            self._run_session_lifecycle(setup)

    def _configure_stream_runtime(self) -> None:
        from application.chat.runtime.stream_wiring import wire_streaming_session

        runtime = self._require_runtime()
        emit_chat_turn_state = _rb.build_turn_state_emitter(
            self.transport, lambda: self.chat_turn_service
        )
        turn_service = self._create_turn_service(on_state_change=emit_chat_turn_state)
        emit_chat_turn_state(turn_service.batch_state())
        self._install_app_runtime()
        if hasattr(self.ui_updates, "sync_history_entries"):
            self.ui_updates.sync_history_entries()

        app_runtime = self._configure_capabilities_runtime()
        self.streaming_bindings = wire_streaming_session(
            args=self.args,
            config=self.config,
            startup=self.startup,
            transport=self.transport,
            runtime=runtime,
            ui_updates=self.ui_updates,
            chat_turn_service=turn_service,
            shutdown_session=self._shutdown_requested.set,
            translate=self.options.translate,
            create_asr_adapter=self.options.create_asr_adapter,
            save_history=save_runtime_chat_history,
            capability_commands=self.capabilities.command_handlers(),
        )
        self.capabilities.bind_streaming_session(
            StreamingWiringCapabilityContext(
                bindings=self.streaming_bindings, app_runtime=app_runtime
            )
        )

    def _present_initial_ui(self) -> None:
        from application.chat.dialog_media.replay import enqueue_latest_media_replay
        from application.chat.presentation.assets import prepare_initial_presentation

        welcome_html, initial_option = _si.resolve_initial_welcome_copy(
            self.options, self.config
        )
        with self.initialization.phase("stream.initial_ui"):
            prepare_initial_presentation(
                messages=self.startup.messages,
                config=self.config,
                ui_updates=self.ui_updates,
                presentation_queue=self._require_runtime().presentation_queue,
                assets=self._require_runtime().presentation_assets,
                initial_sprite_path=self.args.init_sprite_path,
                show_initial_sprite=getattr(self.args, "show_initial_sprite", True),
                welcome_html=welcome_html,
                initial_option=initial_option,
                ready_notification=self.options.translate("main.notify_chat"),
                translate=self.options.translate,
                replay_media=lambda messages: enqueue_latest_media_replay(
                    messages,
                    dialog_queue=self._require_runtime().dialog_queue,
                    opencc=self._require_runtime().opencc,
                    player_name=str(getattr(self.args, "player_character", "") or ""),
                ),
            )

    def _start_live_comments(self) -> None:
        _rb.start_live_comments_service(
            self.args, self._require_runtime(), self.options.translate
        )

    def _log_ready(self) -> None:
        logger.info(
            "Chat application ready",
            extra={
                "event": "chat.startup.ready",
                "mode": self.mode,
                "duration_ms": round(
                    (time.perf_counter() - self.options.started_at) * 1000, 2
                ),
            },
        )

    def _shutdown(self) -> None:
        _rb.shutdown_streaming_session(self)


class HeadlessChatSession(_BaseChatSession):
    """Run a chat workflow without an interactive presentation transport."""

    mode = "headless"

    def run(self) -> None:
        from application.chat.history.state import chat_history
        from application.chat.presentation.updates import HeadlessUIUpdateManager

        def setup() -> None:
            self._build_runtime()
            self.ui_updates = HeadlessUIUpdateManager(chat_history=chat_history)
            self._create_turn_service()
            self._install_app_runtime()
            self._configure_capabilities_runtime()
            self._start_workflow()
            self.capabilities.on_session_ready()
            self.initialization.complete()
            print(f"Workflow started: {self.args.workflow or 'default'}")

        with meter_chat(self.startup, self.args):
            self._run_session_lifecycle(setup)

    def _shutdown(self) -> None:
        _rb.shutdown_headless_session(self)


def _import_builtin_tools() -> None:
    """Import built-in tool modules so their registrations are available."""
    _si.import_builtin_tools()
