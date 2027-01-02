"""Orchestrate chat startup phases using injectable provider factories."""

from __future__ import annotations

from collections.abc import Callable
from contextlib import nullcontext
from dataclasses import dataclass
import json
import logging
from typing import TYPE_CHECKING, Any

from application.chat.capabilities import (
    SessionCapabilitySet,
    StartupCapabilityContext,
    build_default_session_capabilities,
)
from application.chat.dialog_media.director_mode import decide_director_mode
from application.chat.runtime.provider_factories import (
    ChatStartupProviders,
    MissingLlmProviderError,
    StartupPhase,
    TranslateText,
    build_default_startup_providers,
    build_llm_manager,
    build_t2i_manager,
    build_tts_manager,
    import_default_provider_runtime,
    load_chat_inputs,
    load_plugin_manager_for_chat,
)
from core.chat_history.storage import chat_history_active_path, chat_history_db_path

if TYPE_CHECKING:
    from ai.llm.llm_manager import LLMManager
    from ai.t2i.t2i_manager import T2IManager
    from ai.tts.tts_manager import TTSManager
    from config.config_manager import ConfigManager
    from sdk.chat_init import ChatInitService
    from sdk.manager import PluginManager


logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class ChatStartupContext:
    """Dependencies created while preparing one chat runtime."""

    config: ConfigManager
    llm_manager: LLMManager
    tts_manager: TTSManager | None
    t2i_manager: T2IManager | None
    plugin_manager: PluginManager | None
    messages: list[Any]
    character_names: tuple[str, ...]
    stores: Any = None


def load_chat_config_with_stores() -> tuple[ConfigManager, Any | None]:
    """Load chat configuration and return any newly opened ``AppStores`` for explicit cleanup."""
    from config.config_manager import ConfigManager
    from core.storage.layout import StorageLayout

    layout = StorageLayout.from_env()
    existing_manager = ConfigManager._instance
    stores: Any | None = None
    if (
        (existing_manager is None or existing_manager.active_backend is None)
        and (
            layout.main_db_path.is_file()
            or layout.config_file("characters.yaml").is_file()
        )
    ):
        from application.runtime.stores import build_app_stores

        stores = build_app_stores(layout.project_root)

    try:
        return ConfigManager(), stores
    except BaseException:
        if stores is not None:
            stores.close()
        raise


def load_chat_config() -> ConfigManager:
    """Load chat configuration without exposing its concrete constructor to main."""
    import atexit

    config, stores = load_chat_config_with_stores()
    if stores is not None:
        atexit.register(stores.close)
    return config


def chat_history_is_present(history_argument: str) -> bool:
    """Return whether the active history file or SQLite session store exists."""
    if not str(history_argument or "").strip():
        return False
    if chat_history_db_path(history_argument).is_file():
        return True
    active_path = chat_history_active_path(history_argument)
    try:
        return isinstance(json.loads(active_path.read_text(encoding="utf-8")), list)
    except (OSError, json.JSONDecodeError):
        return False


def create_chat_startup_context(
    args: Any,
    *,
    config: ConfigManager,
    init_service: ChatInitService,
    translate: TranslateText,
    phase: StartupPhase | None = None,
    output: Callable[[str], None] = print,
    on_plugins_loaded: Callable[[PluginManager | None], None] | None = None,
    capabilities: SessionCapabilitySet | None = None,
    providers: ChatStartupProviders | None = None,
    stores: Any = None,
) -> ChatStartupContext:
    """Create providers, managers, restored messages, and startup hooks."""
    startup_phase = phase or (lambda _step: nullcontext())
    active_capabilities = (
        capabilities
        if capabilities is not None
        else build_default_session_capabilities()
    )

    if providers is None:
        with startup_phase("plugins.import"):
            runtime = _import_provider_runtime()
        with startup_phase("plugins.load"):
            plugin_manager = _load_plugin_manager(config, runtime)
        if on_plugins_loaded is not None:
            on_plugins_loaded(plugin_manager)
        t2i_manager = _initialize_t2i(
            args,
            config,
            init_service,
            runtime,
            phase=startup_phase,
        )
        tts_manager, tts_provider = _initialize_tts(
            args,
            config,
            init_service,
            runtime,
            phase=startup_phase,
        )
        output(translate("main.print_load_template", a=args))
        with startup_phase("template.load"):
            messages, user_template = _load_chat_inputs(
                args, translate=translate, output=output
            )
    else:
        with startup_phase("plugins.import"):
            runtime = providers.prepare_runtime()
        with startup_phase("plugins.load"):
            plugin_manager = providers.load_plugins(config, runtime)
        if on_plugins_loaded is not None:
            on_plugins_loaded(plugin_manager)
        t2i_manager = providers.create_t2i(
            args,
            config,
            init_service,
            runtime,
            phase=startup_phase,
        )
        tts_manager, tts_provider = providers.create_tts(
            args,
            config,
            init_service,
            runtime,
            phase=startup_phase,
        )
        output(translate("main.print_load_template", a=args))
        with startup_phase("template.load"):
            messages, user_template = providers.load_inputs(
                args, translate=translate, output=output
            )

    args.director_mode = decide_director_mode(
        config,
        user_template,
        output_format=getattr(args, "output_format", None),
        media_selection_mode=getattr(args, "media_selection_mode", None),
    )
    character_names = _session_character_names(args, config)
    primary_character_names = _session_primary_character_names(args)
    hook_dispatcher = (
        plugin_manager.hook_dispatcher if plugin_manager is not None else None
    )

    with startup_phase("llm.init"):
        if providers is None:
            llm_adapter, llm_manager = build_llm_manager(
                args,
                config,
                user_template=user_template,
                hook_dispatcher=hook_dispatcher,
                runtime=runtime,
                history_active_path_fn=chat_history_active_path,
            )
        else:
            llm_adapter, llm_manager = providers.create_llm(
                args,
                config,
                user_template=user_template,
                hook_dispatcher=hook_dispatcher,
                runtime=runtime,
            )
        active_capabilities.on_llm_ready(
            StartupCapabilityContext(
                args=args,
                config=config,
                llm_adapter=llm_adapter,
                llm_manager=llm_manager,
                plugin_manager=plugin_manager,
                hook_dispatcher=hook_dispatcher,
                character_names=tuple(character_names),
                primary_character_names=primary_character_names,
                runtime_imports=runtime,
                tts_manager=tts_manager,
            )
        )

    from application.story.prompt_runtime import install_story_prompt_hooks

    install_story_prompt_hooks(llm_manager, config, str(args.history or ""))
    story_hooks = getattr(llm_manager, "story_prompt_hooks", None)
    if story_hooks is not None and story_hooks.journal.load() is not None:
        story_hooks.recover_pending()
        # Recovery can restore a reply whose append was interrupted. Reload it
        # before the UI consumes startup history.
        from application.chat.history.state import load_chat_history

        messages = load_chat_history(str(chat_history_active_path(args.history)))

    with startup_phase("chat.init_hooks"):
        if plugin_manager is not None:
            init_ctx_factory = (
                providers.create_init_chat_context
                if providers is not None
                else getattr(runtime, "InitChatContext", None)
            )
            if init_ctx_factory is None:
                from sdk.chat_init import InitChatContext

                init_ctx_factory = InitChatContext
            init_context = init_ctx_factory(
                service=init_service,
                character_names=tuple(character_names),
                tts_provider=tts_provider,
                voice_language=str(config.config.system_config.voice_language or "ja"),
                runtime_mode=(
                    "react"
                    if args.stream_endpoint
                    else "headless" if args.headless else "native"
                ),
                headless=bool(args.headless),
                metadata={
                    "workflowPath": str(args.workflow or ""),
                    "historyPath": str(args.history or ""),
                },
                **active_capabilities.collect_init_chat_flags(),
            ).scaled(0.68, 0.82)
            plugin_manager.hook_dispatcher.dispatch_init_chat(init_context)

    if messages:
        llm_manager.set_messages(messages)

    return ChatStartupContext(
        config=config,
        llm_manager=llm_manager,
        tts_manager=tts_manager,
        t2i_manager=t2i_manager,
        plugin_manager=plugin_manager,
        messages=messages,
        character_names=tuple(character_names),
        stores=stores,
    )


def _import_provider_runtime() -> Any:
    return import_default_provider_runtime()


def _load_plugin_manager(config: ConfigManager, runtime: Any) -> PluginManager | None:
    return load_plugin_manager_for_chat(config, runtime)


def _initialize_t2i(
    args: Any,
    config: ConfigManager,
    init_service: ChatInitService,
    runtime: Any,
    *,
    phase: StartupPhase,
) -> T2IManager | None:
    return build_t2i_manager(args, config, init_service, runtime, phase=phase)


def _initialize_tts(
    args: Any,
    config: ConfigManager,
    init_service: ChatInitService,
    runtime: Any,
    *,
    phase: StartupPhase,
) -> tuple[TTSManager | None, str]:
    return build_tts_manager(args, config, init_service, runtime, phase=phase)


def _load_chat_inputs(
    args: Any,
    *,
    translate: TranslateText,
    output: Callable[[str], None],
) -> tuple[list[Any], str]:
    return load_chat_inputs(
        args,
        translate=translate,
        output=output,
        history_active_path_fn=chat_history_active_path,
    )


def _parse_character_names(raw: str) -> list[str]:
    text = str(raw or "").strip()
    if not text:
        return []
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        parsed = [part.strip() for part in text.split(",")]
    if not isinstance(parsed, list):
        return []
    return [str(item).strip() for item in parsed if str(item).strip()]


def _session_primary_character_names(args: Any) -> tuple[str, ...] | None:
    raw = getattr(args, "primary_characters", None)
    if raw is None:
        return None
    text = str(raw).strip()
    if not text:
        return None
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        parts = tuple(part.strip() for part in text.split(",") if part.strip())
        return parts or None
    if not isinstance(parsed, list):
        return None
    return tuple(str(item).strip() for item in parsed if str(item).strip())


def _session_character_names(args: Any, config: ConfigManager) -> list[str]:
    from application.chat.presentation.initial_sprite import find_character_sprite_by_path

    names = _parse_character_names(getattr(args, "characters", ""))
    if names:
        return names
    init_sprite_path = str(getattr(args, "init_sprite_path", "") or "")
    if not init_sprite_path:
        return []
    try:
        matched = find_character_sprite_by_path(config, init_sprite_path)
    except OSError:
        logger.warning(
            "Failed to resolve session character from initial sprite path",
            extra={
                "event": "chat.character.resolve_failed",
                "sprite_path": init_sprite_path,
            },
            exc_info=True,
        )
        return []
    return [matched[0]] if matched is not None else []


__all__ = [
    "ChatStartupContext",
    "ChatStartupProviders",
    "MissingLlmProviderError",
    "StartupPhase",
    "TranslateText",
    "build_default_startup_providers",
    "chat_history_is_present",
    "create_chat_startup_context",
    "load_chat_config",
    "load_chat_config_with_stores",
]
