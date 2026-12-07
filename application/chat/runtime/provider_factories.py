"""Injectable default provider factories for chat startup assembly."""

from __future__ import annotations

from collections.abc import Callable
from contextlib import AbstractContextManager
from dataclasses import dataclass
import logging
from types import SimpleNamespace
from typing import TYPE_CHECKING, Any, Protocol

from application.runtime.provider_bindings import (
    configure_builtin_runtime_adapters,
    extract_model_asset_settings,
    load_host_plugins,
)

if TYPE_CHECKING:
    from ai.llm.llm_manager import LLMManager
    from ai.t2i.t2i_manager import T2IManager
    from ai.tts.tts_manager import TTSManager
    from config.config_manager import ConfigManager
    from sdk.chat_init import ChatInitService
    from sdk.manager import PluginManager


logger = logging.getLogger(__name__)


class TranslateText(Protocol):
    def __call__(self, key: str, **kwargs: object) -> str: ...


StartupPhase = Callable[[str], AbstractContextManager[None]]


class MissingLlmProviderError(RuntimeError):
    """Raised when chat cannot start because no LLM provider is configured."""


@dataclass(frozen=True, slots=True)
class ChatStartupProviders:
    """Explicit provider factories injected into ``create_chat_startup_context``."""

    prepare_runtime: Callable[[], Any]
    load_plugins: Callable[[Any, Any], Any | None]
    create_t2i: Callable[..., Any | None]
    create_tts: Callable[..., tuple[Any | None, str]]
    create_llm: Callable[..., tuple[Any, Any]]
    load_inputs: Callable[..., tuple[list[Any], str]]
    create_init_chat_context: Callable[..., Any]


def import_default_provider_runtime() -> SimpleNamespace:
    """Register built-in adapters/formats and lazily import chat provider factories."""
    from ai.llm.llm_manager import LLMAdapterFactory, LLMManager
    from ai.t2i.t2i_manager import T2IAdapterFactory, T2IManager
    from ai.tts.tts_manager import TTSAdapterFactory, TTSManager
    from application.chat.runtime.plugin_bridge import try_import_plugin_host
    from sdk.chat_init import InitChatContext

    configure_builtin_runtime_adapters()

    plugin_host = try_import_plugin_host()
    if plugin_host is not None:
        _bind_assets, ensure_plugins_loaded, PluginRuntimeBindings = plugin_host
    else:
        ensure_plugins_loaded = None
        PluginRuntimeBindings = None

    return SimpleNamespace(
        InitChatContext=InitChatContext,
        LLMAdapterFactory=LLMAdapterFactory,
        LLMManager=LLMManager,
        PluginRuntimeBindings=PluginRuntimeBindings,
        T2IAdapterFactory=T2IAdapterFactory,
        T2IManager=T2IManager,
        TTSAdapterFactory=TTSAdapterFactory,
        TTSManager=TTSManager,
        ensure_plugins_loaded=ensure_plugins_loaded,
        _use_host_plugin_loader=True,
    )


def _load_custom_runtime_plugins(config: Any, runtime: Any) -> Any | None:
    """Fallback path when tests supply a custom runtime stub instead of host bindings."""
    from ai.tools.mcp_tool_setup import register_mcp_tools_from_config
    from sdk.desktop_only import is_mobile

    ensure_plugins = getattr(runtime, "ensure_plugins_loaded", None)
    bindings_cls = getattr(runtime, "PluginRuntimeBindings", None)
    if is_mobile() or not callable(ensure_plugins) or bindings_cls is None:
        return None

    bind_fn = getattr(runtime, "bind_model_assets_runtime", None)
    create_dispatcher_fn = getattr(
        runtime, "create_plugin_model_assets_dispatcher", None
    )
    if callable(bind_fn) and callable(create_dispatcher_fn):
        get_token, get_configured_values = extract_model_asset_settings(config)
        bind_fn(
            create_dispatcher_fn(
                get_token=get_token,
                get_configured_values=get_configured_values,
            )
        )

    extra_bindings: dict[str, Any] = {}
    for runtime_attr, binding_key, legacy_factory_attr, legacy_key in (
        ("configure_registered_llm_adapters", "configure_llm_adapters", "LLMAdapterFactory", "llm_adapters"),
        ("configure_registered_tts_adapters", "configure_tts_adapters", "TTSAdapterFactory", "tts_adapters"),
        ("configure_registered_asr_adapters", "configure_asr_adapters", "ASRAdapterFactory", "asr_adapters"),
        ("configure_registered_t2i_adapters", "configure_t2i_adapters", "T2IAdapterFactory", "t2i_adapters"),
    ):
        configure_fn = getattr(runtime, runtime_attr, None)
        if callable(configure_fn):
            extra_bindings[binding_key] = configure_fn
        else:
            legacy_factory = getattr(runtime, legacy_factory_attr, None)
            if legacy_factory is not None:
                extra_bindings[legacy_key] = legacy_factory._adapters

    for runtime_attr, binding_key in (
        ("configure_registered_model_assets", "configure_model_assets"),
        ("configure_registered_dialog_formats", "configure_dialog_formats"),
    ):
        configure_fn = getattr(runtime, runtime_attr, None)
        if callable(configure_fn):
            extra_bindings[binding_key] = configure_fn

    return ensure_plugins(
        config,
        runtime_bindings=bindings_cls(
            create_tool_manager=runtime.ToolManager,
            configure_vision_fallbacks=runtime.configure_registered_fallbacks,
            configure_avatar_formats=runtime.configure_registered_formats,
            register_mcp_tools=register_mcp_tools_from_config,
            **extra_bindings,
        ),
    )


def load_plugin_manager_for_chat(
    config: ConfigManager,
    runtime: Any = None,
) -> PluginManager | None:
    """Load chat plugins via shared host bindings or an injected runtime stub."""
    if runtime is None or getattr(runtime, "_use_host_plugin_loader", False):
        return load_host_plugins(config)
    return _load_custom_runtime_plugins(config, runtime)


def build_t2i_manager(
    args: Any,
    config: ConfigManager,
    init_service: ChatInitService,
    runtime: Any = None,
    *,
    phase: StartupPhase,
) -> T2IManager | None:
    """Build the optional T2I manager, degrading gracefully on configuration/init errors."""
    if not args.t2i:
        return None
    from config.t2i_defaults import is_cloud_t2i_provider

    t2i_factory = getattr(runtime, "T2IAdapterFactory", None)
    t2i_manager_cls = getattr(runtime, "T2IManager", None)
    if t2i_factory is None or t2i_manager_cls is None:
        from ai.t2i.t2i_manager import T2IAdapterFactory, T2IManager

        t2i_factory = t2i_factory or T2IAdapterFactory
        t2i_manager_cls = t2i_manager_cls or T2IManager

    with phase("t2i.init"):
        raw = str(args.t2i or "").strip()
        adapter_name = (
            str(config.config.api_config.t2i_provider or "comfyui").strip()
            if raw.lower() == "comfyui"
            else raw
        )
        try:
            factory_kwargs = config.merged_t2i_factory_kwargs(
                adapter_name,
                {
                    "work_path": config.config.api_config.t2i_work_path,
                    "api_url": config.config.api_config.t2i_api_url,
                    "workflow_path": config.config.api_config.t2i_default_workflow_path,
                    "prompt_node_id": config.config.api_config.t2i_prompt_node_id,
                    "output_node_id": config.config.api_config.t2i_output_node_id,
                },
            )
            if is_cloud_t2i_provider(adapter_name) and not str(
                factory_kwargs.get("api_key") or ""
            ).strip():
                init_service.report(
                    phase="t2i.init",
                    message=(
                        "Cloud image generation requires an API key "
                        "(or a matching configured LLM API key)."
                    ),
                    message_key="error.t2i_cloud_api_key_required",
                    log="Cloud T2I initialization skipped: API key is not configured.",
                )
                logger.warning(
                    "Cloud T2I initialization skipped: missing API key",
                    extra={
                        "event": "t2i.init.missing_api_key",
                        "provider": adapter_name,
                    },
                )
                return None
            adapter = t2i_factory.create_adapter(
                adapter_name=adapter_name,
                **factory_kwargs,
            )
            return t2i_manager_cls(adapter)
        except Exception:
            init_service.report(
                phase="t2i.init",
                message="Image generation is unavailable; continuing without it.",
                log="Image generation initialization failed and was skipped.",
            )
            logger.exception(
                "T2I initialization failed",
                extra={"event": "t2i.init.failed"},
            )
            return None


def build_tts_manager(
    args: Any,
    config: ConfigManager,
    init_service: ChatInitService,
    runtime: Any = None,
    *,
    phase: StartupPhase,
) -> tuple[TTSManager | None, str]:
    """Build the optional TTS manager and return ``(manager, adapter_name)``."""
    gsv_url, gsv_api_path, config_provider = config.get_gpt_sovits_config()
    adapter_name = str(args.tts or "").strip() or str(config_provider or "")
    if not adapter_name or adapter_name.casefold() == "none":
        return None, adapter_name
    from ai.tts.registry import resolve_tts_adapter_name
    from config.tts_cloud_defaults import (
        cloud_tts_requires_api_key,
        is_mobile_allowed_tts_provider,
    )
    from sdk.desktop_only import is_mobile

    tts_factory = getattr(runtime, "TTSAdapterFactory", None)
    tts_manager_cls = getattr(runtime, "TTSManager", None)
    if tts_factory is None or tts_manager_cls is None:
        from ai.tts.tts_manager import TTSAdapterFactory, TTSManager

        tts_factory = tts_factory or TTSAdapterFactory
        tts_manager_cls = tts_manager_cls or TTSManager

    with phase("tts.init"):
        try:
            factory_kwargs = config.merged_tts_factory_kwargs(
                adapter_name,
                {
                    "gpt_sovits_work_path": gsv_api_path,
                    "tts_server_url": gsv_url,
                },
            )
            effective_provider = resolve_tts_adapter_name(adapter_name, kwargs=factory_kwargs)
            if is_mobile() and not is_mobile_allowed_tts_provider(effective_provider):
                init_service.report(
                    phase="tts.init",
                    message="This TTS provider is not supported on mobile.",
                    message_key="error.tts_mobile_provider_unavailable",
                    log=f"Mobile TTS initialization skipped: unsupported provider '{effective_provider}'.",
                )
                logger.warning(
                    "Mobile TTS initialization skipped: unsupported provider",
                    extra={"event": "tts.init.mobile_unsupported", "provider": effective_provider},
                )
                return None, adapter_name
            api_cfg = getattr(getattr(config, "config", None), "api_config", None)
            if cloud_tts_requires_api_key(
                api_cfg,
                adapter_name,
                base_url=str(factory_kwargs.get("base_url") or ""),
            ) and not str(factory_kwargs.get("api_key") or "").strip():
                init_service.report(
                    phase="tts.init",
                    message=(
                        "Cloud voice synthesis requires an API key "
                        "(or a matching configured LLM API key)."
                    ),
                    message_key="error.tts_cloud_api_key_required",
                    log="Cloud TTS initialization skipped: API key is not configured.",
                )
                logger.warning(
                    "Cloud TTS initialization skipped: missing API key",
                    extra={
                        "event": "tts.init.missing_api_key",
                        "provider": adapter_name,
                    },
                )
                return None, adapter_name
            adapter = tts_factory.create_adapter(
                adapter_name=adapter_name,
                wait_until_ready=True,
                **factory_kwargs,
            )
            manager = tts_manager_cls(tts_server_url=gsv_url)
            manager.set_tts_adapter(adapter=adapter)
            voice_language = (
                str(config.config.system_config.voice_language or "ja").strip() or "ja"
            )
            manager.set_language(voice_language)
            return manager, adapter_name
        except Exception:
            init_service.report(
                phase="tts.init",
                message="Voice service is unavailable; continuing with text chat.",
                message_key="error.tts_init_unavailable",
                log="Voice service initialization failed and was skipped.",
            )
            logger.exception(
                "TTS initialization failed",
                extra={"event": "tts.init.failed"},
            )
            return None, adapter_name


def build_llm_manager(
    args: Any,
    config: ConfigManager,
    *,
    user_template: str,
    hook_dispatcher: Any | None,
    runtime: Any = None,
    history_active_path_fn: Callable[[str], Any] | None = None,
) -> tuple[Any, LLMManager]:
    """Validate LLM configuration and construct ``(llm_adapter, llm_manager)``."""
    from ai.llm.template.integrations.localization import resolve_template_locale

    resolve_active_path = history_active_path_fn
    if resolve_active_path is None:
        from core.chat_history.storage import chat_history_active_path

        resolve_active_path = chat_history_active_path

    llm_factory = getattr(runtime, "LLMAdapterFactory", None)
    llm_manager_cls = getattr(runtime, "LLMManager", None)
    if llm_factory is None or llm_manager_cls is None:
        from ai.llm.llm_manager import LLMAdapterFactory, LLMManager

        llm_factory = llm_factory or LLMAdapterFactory
        llm_manager_cls = llm_manager_cls or LLMManager

    llm_provider, llm_model, base_url, api_key = config.get_llm_api_config()
    logger.info(
        "LLM configuration selected",
        extra={
            "event": "llm.config.selected",
            "provider": llm_provider,
            "model": llm_model,
            "custom_base_url": bool(base_url),
            "auth_configured": bool(api_key),
        },
    )
    if not llm_provider:
        raise MissingLlmProviderError("No language model provider is configured.")

    llm_adapter = llm_factory.create_adapter(
        **config.merged_llm_factory_kwargs(
            llm_provider,
            {
                "llm_provider": llm_provider,
                "api_key": api_key,
                "base_url": base_url,
                "model": llm_model,
            },
        )
    )
    llm_manager = llm_manager_cls(
        adapter=llm_adapter,
        user_template=user_template,
        max_tokens=int(config.config.api_config.max_context_tokens),
        compact_threshold=float(config.config.api_config.compact_threshold),
        compact_target_ratio=float(config.config.api_config.compact_target_ratio),
        history_recent_messages=int(
            config.config.api_config.history_recent_messages
        ),
        max_tool_result_chars=int(config.config.api_config.max_tool_result_chars),
        max_active_tool_groups=int(config.config.api_config.max_active_tool_groups),
        generation_config={
            "temperature": float(config.config.api_config.temperature),
            "repetition_penalty": float(config.config.api_config.repetition_penalty),
            "presence_penalty": float(config.config.api_config.presence_penalty),
            "frequency_penalty": float(config.config.api_config.frequency_penalty),
            "max_tokens": 4096,
        },
        history_file=(
            str(resolve_active_path(args.history)) if args.history else ""
        ),
        hook_dispatcher=hook_dispatcher,
        media_selection_mode=str(
            getattr(args, "media_selection_mode", "indexed") or "indexed"
        ),
        output_format=str(getattr(args, "output_format", "json_v1") or "json_v1"),
        locale=lambda: resolve_template_locale(config),
        **(
            {"use_current_template_for_history": True}
            if getattr(args, "use_current_template_for_history", False)
            else {}
        ),
    )
    return llm_adapter, llm_manager


def load_chat_inputs(
    args: Any,
    *,
    translate: TranslateText,
    output: Callable[[str], None],
    history_active_path_fn: Callable[[str], Any] | None = None,
) -> tuple[list[Any], str]:
    """Load persisted history messages (if configured) and the session prompt template."""
    from application.chat.history.state import chat_history, load_chat_history
    from core.storage.layout import StorageLayout

    resolve_active_path = history_active_path_fn
    if resolve_active_path is None:
        from core.chat_history.storage import chat_history_active_path

        resolve_active_path = chat_history_active_path

    messages: list[Any] = []
    if args.history:
        output(translate("main.print_load_history", path=args.history))
        messages = load_chat_history(str(resolve_active_path(args.history)))
    else:
        chat_history.clear()

    template_path = (
        StorageLayout.from_env().data_dir / "character_templates" / f"{args.template}.txt"
    )
    return messages, template_path.read_text(encoding="utf-8")


def _create_init_chat_context(**kwargs: Any) -> Any:
    from sdk.chat_init import InitChatContext

    return InitChatContext(**kwargs)


def build_default_startup_providers() -> ChatStartupProviders:
    """Return the default lazy provider factory bundle for chat startup."""
    return ChatStartupProviders(
        prepare_runtime=import_default_provider_runtime,
        load_plugins=load_plugin_manager_for_chat,
        create_t2i=build_t2i_manager,
        create_tts=build_tts_manager,
        create_llm=build_llm_manager,
        load_inputs=load_chat_inputs,
        create_init_chat_context=_create_init_chat_context,
    )


__all__ = [
    "ChatStartupProviders",
    "MissingLlmProviderError",
    "StartupPhase",
    "TranslateText",
    "build_default_startup_providers",
    "build_llm_manager",
    "build_t2i_manager",
    "build_tts_manager",
    "import_default_provider_runtime",
    "load_chat_inputs",
    "load_plugin_manager_for_chat",
]
