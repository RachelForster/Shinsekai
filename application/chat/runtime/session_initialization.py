"""Launch option, initialization progress, and signal helpers for chat sessions."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field
import logging
import signal
import threading
import time
from typing import Any, Protocol

from application.media.resource_urls import ResourceUrls
from sdk.chat_init import ChatInitService, InitChatCancelled


logger = logging.getLogger(__name__)


_CHAT_INIT_PHASES: dict[str, tuple[float, float, str]] = {
    "config.load": (0.02, 0.06, "Loading configuration."),
    "i18n.import": (0.06, 0.08, "Loading language support."),
    "i18n.init": (0.08, 0.1, "Preparing translations."),
    "args.parse": (0.1, 0.14, "Reading chat settings."),
    "plugins.import": (0.14, 0.17, "Loading plugin runtime."),
    "plugins.load": (0.17, 0.26, "Initializing plugins."),
    "t2i.init": (0.26, 0.32, "Preparing image generation."),
    "tts.init": (0.32, 0.46, "Starting the voice service."),
    "template.load": (0.46, 0.54, "Loading the chat template and history."),
    "llm.init": (0.54, 0.68, "Preparing the language model."),
    "chat.init_hooks": (0.68, 0.82, "Running chat initialization hooks."),
    "media.index": (0.82, 0.84, "Preparing semantic media indexes."),
    "workflow.build": (0.84, 0.9, "Building the chat workflow."),
    "stream.runtime.setup": (0.9, 0.93, "Connecting the chat interface."),
    "workflow.start": (0.93, 0.96, "Starting the chat workflow."),
    "stream.initial_ui": (0.96, 0.99, "Restoring the chat scene."),
}


class ChatSessionTransport(Protocol):
    stream_sink: Any | None
    knowledge_search: Callable[..., dict[str, Any]] | None
    knowledge_status: Callable[..., dict[str, Any] | None] | None

    @property
    def resource_urls(self) -> ResourceUrls: ...

    @property
    def streaming(self) -> bool: ...

    def emit(self, payload: dict[str, Any]) -> None: ...

    def emit_initialization(self, payload: dict[str, Any]) -> None: ...

    def bind_command_dispatcher(self, dispatcher: Any) -> None: ...

    def close_initialization(self) -> None: ...

    def close(self) -> None: ...


@dataclass(slots=True)
class ChatLaunchOptions:
    """Parsed process options and adapters required to create a chat session."""

    args: Any
    config: Any
    translate: Callable[..., str]
    translate_bundle: Callable[..., str]
    create_asr_adapter: Callable[..., Any]
    asr_language: Callable[[Any], str]
    started_at: float
    stores: Any = None
    _stores_lock: threading.Lock = field(
        default_factory=threading.Lock,
        init=False,
        repr=False,
        compare=False,
    )

    def take_stores(self) -> Any | None:
        """Transfer ownership of unowned ``AppStores`` once."""
        with self._stores_lock:
            stores = self.stores
            self.stores = None
            return stores

    def close(self) -> None:
        """Close unowned ``AppStores`` if not yet transferred to a session."""
        close_stores_quietly(self.take_stores())


@dataclass(frozen=True, slots=True)
class ChatBootstrapEndpoints:
    """Producer endpoints available before full launch option parsing."""

    stream_endpoint: str = ""
    init_stream_endpoint: str = ""


class _ChatInitialization:
    def __init__(self, transport: ChatSessionTransport) -> None:
        self.transport = transport
        self.service = ChatInitService(transport.emit_initialization)
        self.service.start()

    @contextmanager
    def phase(self, step: str):
        started = time.perf_counter()
        phase_start, phase_end, phase_message = _CHAT_INIT_PHASES.get(
            step,
            (
                self.service.snapshot().get("progress") or 0.0,
                None,
                f"Preparing {step}.",
            ),
        )
        self.service.phase_started(step, phase_message, progress=float(phase_start))
        logger.info(
            "Chat startup step started",
            extra={"event": "chat.startup.step.started", "step": step},
        )
        try:
            yield
        except SystemExit as exc:
            if exc.code is None or exc.code == 0:
                self.service.cancelled()
            else:
                self.service.failed(
                    exc,
                    message=f"Failed while {phase_message.rstrip('.').lower()}.",
                )
            raise
        except InitChatCancelled:
            self.service.cancelled()
            raise
        except Exception as exc:
            self.service.failed(
                exc,
                message=f"Failed while {phase_message.rstrip('.').lower()}.",
            )
            logger.exception(
                "Chat startup step failed",
                extra={
                    "event": "chat.startup.step.failed",
                    "step": step,
                    "duration_ms": round(
                        (time.perf_counter() - started) * 1000,
                        2,
                    ),
                    "error_type": type(exc).__name__,
                },
            )
            raise
        else:
            self.service.phase_completed(
                step,
                phase_message,
                progress=float(phase_end) if phase_end is not None else None,
            )

    def complete(self) -> None:
        self.service.completed()
        self.transport.close_initialization()

    def fail(self, exc: BaseException | str) -> None:
        self.service.failed(exc)
        self.transport.close_initialization()

    def cancel(self) -> None:
        self.service.cancelled()
        self.transport.close_initialization()


def early_launch_option(
    argv: Sequence[str],
    cli_name: str,
    config_name: str,
    launch_config: dict[str, Any],
) -> str:
    """Resolve an early launch option from CLI flags before falling back to launch JSON."""
    cli_value: str | None = None
    for index, argument in enumerate(argv):
        if (
            argument == cli_name
            and index + 1 < len(argv)
            and not argv[index + 1].startswith("-")
        ):
            cli_value = str(argv[index + 1] or "").strip()
        prefix = f"{cli_name}="
        if argument.startswith(prefix):
            cli_value = str(argument[len(prefix) :] or "").strip()
    if cli_value is not None:
        return cli_value
    return str(launch_config.get(config_name) or "").strip()


def resolve_effective_media_selection_mode(raw_mode: Any) -> str:
    """Downgrade semantic media mode to indexed before startup when unavailable."""
    from sdk.desktop_only import is_mobile

    mode = str(raw_mode or "indexed").strip().lower() or "indexed"
    if mode != "semantic":
        return mode
    if is_mobile():
        return "indexed"
    try:
        from ai.memory import media_assets as _media_assets  # noqa: F401
    except ModuleNotFoundError as exc:
        logger.warning(
            "Semantic media indexing skipped; optional dependency unavailable: %s",
            exc,
            extra={"event": "chat.media.semantic.unavailable"},
        )
        return "indexed"
    return mode


def save_runtime_chat_history(history_argument: str, messages: list[Any]) -> bool:
    """Export all durable turns without replacing them with the model window."""
    if not history_argument:
        return True
    from application.chat.history.state import save_chat_history
    from core.chat_history.storage import chat_history_active_path

    history_file = str(chat_history_active_path(history_argument))
    return save_chat_history(history_file, messages, journaled=True)


def install_interrupt_handlers() -> Callable[[], None]:
    """Install temporary SIGINT/SIGTERM handlers on the main thread."""
    if threading.current_thread() is not threading.main_thread():
        return lambda: None
    registered: list[tuple[Any, Any]] = []

    def raise_interrupt(_signum: int, _frame: Any) -> None:
        raise KeyboardInterrupt()

    for name in ("SIGINT", "SIGTERM"):
        selected_signal = getattr(signal, name, None)
        if selected_signal is None:
            continue
        try:
            previous = signal.getsignal(selected_signal)
            signal.signal(selected_signal, raise_interrupt)
        except (OSError, RuntimeError, ValueError):
            continue
        registered.append((selected_signal, previous))

    def restore() -> None:
        for selected_signal, previous in registered:
            try:
                signal.signal(selected_signal, previous)
            except (OSError, RuntimeError, ValueError):
                continue

    return restore


def log_shutdown_error(step: str, exc: Exception) -> None:
    """Log an isolated shutdown failure without masking remaining cleanup steps."""
    logger.error(
        "chat runtime shutdown step failed",
        extra={"event": "chat.shutdown.failed", "step": step},
        exc_info=(type(exc), exc, exc.__traceback__),
    )


def import_builtin_tools() -> None:
    """Import built-in tool modules so their registrations are available."""
    from sdk.desktop_only import is_mobile

    import ai.tools.character_tools  # noqa: F401
    import ai.tools.chat_ui_tools  # noqa: F401
    import ai.tools.file_tools  # noqa: F401
    if not is_mobile():
        import ai.tools.memory_tools  # noqa: F401
    import ai.tools.reminder_tools  # noqa: F401
    import ai.tools.story_tools  # noqa: F401
    import ai.tools.tool_search  # noqa: F401


def resolve_initial_welcome_copy(
    options: ChatLaunchOptions,
    config: Any,
) -> tuple[str, str]:
    """Resolve the initial welcome HTML and starter option label for the active locale."""
    if options.asr_language(config.config.system_config) == "zh":
        return (
            options.translate_bundle("main.welcome_html", "zh_CN"),
            options.translate_bundle("main.option_start", "zh_CN"),
        )
    return (
        options.translate("main.welcome_html"),
        options.translate("main.option_start"),
    )


def apply_environment_from_system_config() -> None:
    """Apply network proxy and mirror environment variables before loading chat config."""
    from config.mirror_env import apply_mirror_environment_from_system_config
    from config.network_proxy import apply_network_proxy_environment_from_system_config

    apply_network_proxy_environment_from_system_config()
    apply_mirror_environment_from_system_config()


def close_stores_quietly(stores: Any | None) -> None:
    """Close ``stores`` if present, suppressing cleanup errors during unwind."""
    if stores is not None:
        try:
            stores.close()
        except Exception:
            pass


def take_launch_stores(options: Any) -> Any | None:
    """Consume any unowned ``AppStores`` held on ``options``."""
    take_fn = getattr(options, "take_stores", None)
    if callable(take_fn):
        return take_fn()
    return getattr(options, "stores", None)


def claim_session_stores(
    options: Any,
    startup: Any,
    *,
    stores: Any = None,
) -> Any | None:
    """Transfer pre-session store ownership from ``options``/``startup`` to a session."""
    option_stores = take_launch_stores(options)
    if stores is not None:
        return stores
    startup_stores = getattr(startup, "stores", None)
    if startup_stores is not None:
        return startup_stores
    return option_stores


def peek_launch_endpoints(argv: Sequence[str]) -> ChatBootstrapEndpoints:
    """Read early producer endpoints without consuming bridge launch config."""
    from application.chat.runtime.launch_args import peek_chat_launch_endpoints

    launch_config = peek_chat_launch_endpoints()
    return ChatBootstrapEndpoints(
        stream_endpoint=early_launch_option(
            argv, "--stream-endpoint", "stream_endpoint", launch_config
        ),
        init_stream_endpoint=early_launch_option(
            argv, "--init-stream-endpoint", "init_stream_endpoint", launch_config
        ),
    )


def parse_i18n_and_launch_args(
    initialization: _ChatInitialization,
    config: Any,
    *,
    launch_config: dict[str, Any] | None = None,
    argv: Sequence[str] | None = None,
) -> tuple[Any, Callable[..., str], Callable[..., str], Callable[..., Any], Callable[[Any], str]]:
    """Initialize i18n, parse CLI/launch args, and return runtime launch helpers."""
    with initialization.phase("i18n.import"):
        from ai.asr.asr_adapter import (
            create_default_asr_adapter,
            system_config_to_asr_lang,
        )
        from application.chat.runtime.launch_args import (
            load_chat_launch_config,
            parse_chat_args,
        )
        from i18n import init_i18n, tr, tr_in_bundle

    with initialization.phase("i18n.init"):
        init_i18n(config.config.system_config.ui_language)
    with initialization.phase("args.parse"):
        defaults = (
            dict(launch_config)
            if launch_config is not None
            else load_chat_launch_config()
        )
        args = parse_chat_args(tr, defaults=defaults, argv=argv)
    if not args.stream_endpoint and not args.headless:
        raise SystemExit(
            "The Qt chat window has been retired; launch chat through React/Tauri "
            "or pass --headless."
        )
    return args, tr, tr_in_bundle, create_default_asr_adapter, system_config_to_asr_lang


def bind_session_plugin_runtime(
    plugin_manager: Any | None,
    *,
    transport: ChatSessionTransport,
    capabilities: Any,
    args: Any,
    config: Any,
) -> None:
    """Bind plugin frontend UI events and notify capabilities once plugins load."""
    from application.chat.capabilities import PluginLoadedCapabilityContext
    from application.chat.runtime.plugin_bridge import try_bind_frontend_ui_runtime

    try_bind_frontend_ui_runtime(
        transport.emit if plugin_manager is not None and transport.streaming else None
    )
    capabilities.on_plugins_loaded(
        PluginLoadedCapabilityContext(
            args=args,
            config=config,
            plugin_manager=plugin_manager,
            hook_dispatcher=(
                plugin_manager.hook_dispatcher if plugin_manager is not None else None
            ),
            transport=transport,
        )
    )


__all__ = [
    "ChatBootstrapEndpoints",
    "ChatLaunchOptions",
    "ChatSessionTransport",
    "_CHAT_INIT_PHASES",
    "_ChatInitialization",
    "apply_environment_from_system_config",
    "bind_session_plugin_runtime",
    "claim_session_stores",
    "close_stores_quietly",
    "early_launch_option",
    "import_builtin_tools",
    "install_interrupt_handlers",
    "log_shutdown_error",
    "parse_i18n_and_launch_args",
    "peek_launch_endpoints",
    "resolve_effective_media_selection_mode",
    "resolve_initial_welcome_copy",
    "save_runtime_chat_history",
    "take_launch_stores",
]
