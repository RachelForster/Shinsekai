"""Create chat providers and startup dependencies outside the process entry point."""

from __future__ import annotations

from collections.abc import Callable
from contextlib import AbstractContextManager, nullcontext
from dataclasses import dataclass
import json
import logging
from pathlib import Path
from types import SimpleNamespace
from typing import TYPE_CHECKING, Any, Protocol

from ai.llm.template.integrations.localization import resolve_template_locale
from application.chat.capabilities import (
    SessionCapabilitySet,
    StartupCapabilityContext,
    build_default_session_capabilities,
)
from config.t2i_defaults import is_cloud_t2i_provider
from config.tts_cloud_defaults import cloud_tts_requires_api_key
from core.chat_history.storage import chat_history_active_path, chat_history_db_path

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


class MissingLlmProviderError(RuntimeError):
    """Raised when chat cannot start because no LLM provider is configured."""


def load_chat_config() -> ConfigManager:
    """Load chat configuration without exposing its concrete constructor to main."""
    import atexit

    from config.config_manager import ConfigManager
    from core.storage.layout import StorageLayout

    layout = StorageLayout.from_env()
    existing_manager = ConfigManager._instance
    if (
        (existing_manager is None or existing_manager.active_backend is None)
        and (
            layout.main_db_path.is_file()
            or layout.config_file("characters.yaml").is_file()
        )
    ):
        from application.runtime.stores import build_app_stores

        stores = build_app_stores(layout.project_root)
        atexit.register(stores.close)

    return ConfigManager()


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
) -> ChatStartupContext:
    """Create providers, managers, restored messages, and startup hooks."""

    startup_phase = phase or (lambda _step: nullcontext())
    active_capabilities = (
        capabilities
        if capabilities is not None
        else build_default_session_capabilities()
    )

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

    character_names = _session_character_names(args, config)
    primary_character_names = _session_primary_character_names(args)
    with startup_phase("llm.init"):
        llm_adapter = runtime.LLMAdapterFactory.create_adapter(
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
        llm_manager = runtime.LLMManager(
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
                "repetition_penalty": float(
                    config.config.api_config.repetition_penalty
                ),
                "presence_penalty": float(config.config.api_config.presence_penalty),
                "frequency_penalty": float(config.config.api_config.frequency_penalty),
                "max_tokens": 4096,
            },
            history_file=(
                str(chat_history_active_path(args.history)) if args.history else ""
            ),
            hook_dispatcher=(
                plugin_manager.hook_dispatcher if plugin_manager is not None else None
            ),
            media_selection_mode=str(
                getattr(args, "media_selection_mode", "indexed") or "indexed"
            ),
            output_format=str(
                getattr(args, "output_format", "json_v1") or "json_v1"
            ),
            locale=lambda: resolve_template_locale(config),
            **({"use_current_template_for_history": True} if getattr(args, "use_current_template_for_history", False) else {}),
        )
        active_capabilities.on_llm_ready(
            StartupCapabilityContext(
                args=args,
                config=config,
                llm_adapter=llm_adapter,
                llm_manager=llm_manager,
                plugin_manager=plugin_manager,
                hook_dispatcher=(
                    plugin_manager.hook_dispatcher
                    if plugin_manager is not None
                    else None
                ),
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
            init_context = runtime.InitChatContext(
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
                metadata={"workflowPath": str(args.workflow or ""), "historyPath": str(args.history or "")},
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
    )


def _import_provider_runtime() -> SimpleNamespace:
    from ai.asr.asr_manager import ASRAdapterFactory
    from ai.asr.registry import (
        configure_builtin_asr_adapters,
        configure_registered_asr_adapters,
    )
    from ai.llm.llm_manager import LLMAdapterFactory, LLMManager
    from ai.llm.registry import (
        configure_builtin_llm_adapters,
        configure_registered_llm_adapters,
    )
    from ai.t2i.registry import (
        configure_builtin_t2i_adapters,
        configure_registered_t2i_adapters,
    )
    from ai.t2i.t2i_manager import T2IAdapterFactory, T2IManager
    from ai.tools.tool_manager import ToolManager
    from ai.tts.registry import (
        configure_builtin_tts_adapters,
        configure_registered_tts_adapters,
    )
    from ai.tts.tts_manager import TTSAdapterFactory, TTSManager
    from ai.vision.fallback_registry import configure_registered_fallbacks
    from application.model_assets.download_model import (
        configure_registered_model_assets,
        create_plugin_model_assets_dispatcher,
    )
    from core.media.avatar.registry import (
        configure_registered_formats,
        configure_builtin_formats,
    )
    from ai.llm.formats import (
        configure_builtin_dialog_formats,
        configure_registered_dialog_formats,
    )
    configure_builtin_llm_adapters()
    configure_builtin_tts_adapters()
    configure_builtin_asr_adapters()
    configure_builtin_t2i_adapters()
    configure_builtin_formats()
    configure_builtin_dialog_formats()
    from application.chat.runtime.plugin_bridge import try_import_plugin_host
    from sdk.chat_init import InitChatContext

    plugin_host = try_import_plugin_host()
    if plugin_host is not None:
        bind_model_assets_runtime, ensure_plugins_loaded, PluginRuntimeBindings = (
            plugin_host
        )
    else:
        bind_model_assets_runtime = None
        ensure_plugins_loaded = None
        PluginRuntimeBindings = None

    return SimpleNamespace(
        ASRAdapterFactory=ASRAdapterFactory,
        InitChatContext=InitChatContext,
        LLMAdapterFactory=LLMAdapterFactory,
        LLMManager=LLMManager,
        PluginRuntimeBindings=PluginRuntimeBindings,
        T2IAdapterFactory=T2IAdapterFactory,
        T2IManager=T2IManager,
        TTSAdapterFactory=TTSAdapterFactory,
        TTSManager=TTSManager,
        ToolManager=ToolManager,
        bind_model_assets_runtime=bind_model_assets_runtime,
        configure_registered_asr_adapters=configure_registered_asr_adapters,
        configure_registered_fallbacks=configure_registered_fallbacks,
        configure_registered_formats=configure_registered_formats,
        configure_registered_dialog_formats=configure_registered_dialog_formats,
        configure_registered_llm_adapters=configure_registered_llm_adapters,
        configure_registered_model_assets=configure_registered_model_assets,
        configure_registered_t2i_adapters=configure_registered_t2i_adapters,
        configure_registered_tts_adapters=configure_registered_tts_adapters,
        create_plugin_model_assets_dispatcher=create_plugin_model_assets_dispatcher,
        ensure_plugins_loaded=ensure_plugins_loaded,
    )


def _load_plugin_manager(
    config: ConfigManager, runtime: SimpleNamespace
) -> PluginManager | None:
    from sdk.desktop_only import is_mobile

    ensure_plugins = getattr(runtime, "ensure_plugins_loaded", None)
    bindings_cls = getattr(runtime, "PluginRuntimeBindings", None)
    if is_mobile() or not callable(ensure_plugins) or bindings_cls is None:
        return None

    def register_mcp_tools(tool_manager: Any) -> None:
        from ai.tools.mcp_tool_setup import register_mcp_tools_from_config

        register_mcp_tools_from_config(tool_manager)

    bind_fn = getattr(runtime, "bind_model_assets_runtime", None)
    create_dispatcher_fn = getattr(
        runtime, "create_plugin_model_assets_dispatcher", None
    )
    if callable(bind_fn) and callable(create_dispatcher_fn):
        from application.model_assets.registry import (
            ASR_FASTER_WHISPER_ASSET_ID,
            PERCEPTION_VLM_ASSET_ID,
        )
        from config.perception import DEFAULT_PERCEPTION_MODEL

        bind_fn(
            create_dispatcher_fn(
                get_token=lambda: str(
                    getattr(
                        getattr(getattr(config, "config", None), "api_config", None),
                        "hugging_face_access_token",
                        "",
                    )
                    or ""
                ).strip(),
                get_configured_values=lambda: {
                    ASR_FASTER_WHISPER_ASSET_ID: str(
                        getattr(
                            getattr(
                                getattr(config, "config", None),
                                "system_config",
                                None,
                            ),
                            "asr_whisper_model_size",
                            "",
                        )
                        or "small"
                    ).strip()
                    or "small",
                    PERCEPTION_VLM_ASSET_ID: str(
                        getattr(
                            getattr(config, "config", None), "api_config", None
                        )
                        and getattr(
                            config.config.api_config,
                            "perception_model",
                            DEFAULT_PERCEPTION_MODEL,
                        )
                        or DEFAULT_PERCEPTION_MODEL
                    ).strip()
                    or DEFAULT_PERCEPTION_MODEL,
                },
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

    configure_assets_fn = getattr(runtime, "configure_registered_model_assets", None)
    if callable(configure_assets_fn):
        extra_bindings["configure_model_assets"] = configure_assets_fn
    configure_dialog_formats_fn = getattr(
        runtime, "configure_registered_dialog_formats", None
    )
    if callable(configure_dialog_formats_fn):
        extra_bindings["configure_dialog_formats"] = configure_dialog_formats_fn
    builtin_plugins = getattr(runtime, "builtin_plugins", ())
    if builtin_plugins:
        extra_bindings["builtin_plugins"] = tuple(builtin_plugins)

    return runtime.ensure_plugins_loaded(
        config,
        runtime_bindings=runtime.PluginRuntimeBindings(
            create_tool_manager=runtime.ToolManager,
            configure_vision_fallbacks=runtime.configure_registered_fallbacks,
            configure_avatar_formats=runtime.configure_registered_formats,
            register_mcp_tools=register_mcp_tools,
            **extra_bindings,
        ),
    )


def _initialize_t2i(
    args: Any,
    config: ConfigManager,
    init_service: ChatInitService,
    runtime: SimpleNamespace,
    *,
    phase: StartupPhase,
) -> T2IManager | None:
    if not args.t2i:
        return None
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
            adapter = runtime.T2IAdapterFactory.create_adapter(
                adapter_name=adapter_name,
                **factory_kwargs,
            )
            return runtime.T2IManager(adapter)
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


def _initialize_tts(
    args: Any,
    config: ConfigManager,
    init_service: ChatInitService,
    runtime: SimpleNamespace,
    *,
    phase: StartupPhase,
) -> tuple[TTSManager | None, str]:
    gsv_url, gsv_api_path, config_provider = config.get_gpt_sovits_config()
    adapter_name = str(args.tts or "").strip() or str(config_provider or "")
    if not adapter_name or adapter_name.casefold() == "none":
        return None, adapter_name
    with phase("tts.init"):
        try:
            factory_kwargs = config.merged_tts_factory_kwargs(
                adapter_name,
                {
                    "gpt_sovits_work_path": gsv_api_path,
                    "tts_server_url": gsv_url,
                },
            )
            api_cfg = getattr(getattr(config, "config", None), "api_config", None)
            if cloud_tts_requires_api_key(
                api_cfg,
                adapter_name,
                base_url=str(factory_kwargs.get("base_url") or ""),
            ) and not str(
                factory_kwargs.get("api_key") or ""
            ).strip():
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
            adapter = runtime.TTSAdapterFactory.create_adapter(
                adapter_name=adapter_name,
                wait_until_ready=True,
                **factory_kwargs,
            )
            manager = runtime.TTSManager(tts_server_url=gsv_url)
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


def _load_chat_inputs(
    args: Any,
    *,
    translate: TranslateText,
    output: Callable[[str], None],
) -> tuple[list[Any], str]:
    from application.chat.history.state import chat_history, load_chat_history
    from core.storage.layout import StorageLayout

    messages: list[Any] = []
    if args.history:
        output(translate("main.print_load_history", path=args.history))
        messages = load_chat_history(str(chat_history_active_path(args.history)))
    else:
        chat_history.clear()

    template_path = (
        StorageLayout.from_env().data_dir / "character_templates" / f"{args.template}.txt"
    )
    return messages, template_path.read_text(encoding="utf-8")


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
