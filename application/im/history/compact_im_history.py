"""Rolling history compaction bridge for Instant Messaging via ``CompactManager``."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from typing import Any

from ai.llm.compact_manager import CompactManager
from application.ai_gateway.run_llm import complete_gateway_llm
from application.chat.runtime.feature_llm_adapters import create_feature_llm_adapter
from config.providers.llm_features import feature_uses_dedicated_llm
from core.storage.stores.im_store import SqliteImStore
from sdk.hooks import BeforeCompactContext, PluginHookDispatcher
from sdk.lang import normalize_lang

DEFAULT_IM_MAX_CONTEXT_TOKENS = 128000
DEFAULT_IM_COMPACT_THRESHOLD = 0.4
DEFAULT_IM_COMPACT_TARGET_RATIO = 0.3
DEFAULT_IM_RECENT_MESSAGES = 20


class GatewayLlmAdapter:
    """Thin LLM adapter delegating stateless gateway calls via ``complete_gateway_llm``."""

    def __init__(self, config_manager: Any, complete_fn: Callable[..., Any]) -> None:
        self._config = config_manager
        self._complete_fn = complete_fn

    def chat(
        self,
        messages: Sequence[Mapping[str, Any]],
        *,
        stream: bool = False,
        response_format: Mapping[str, Any] | None = None,
        **kwargs: Any,
    ) -> Any:
        del stream, kwargs
        extra = {"response_format": dict(response_format)} if response_format is not None else None
        if extra is not None:
            return self._complete_fn(
                config=self._config,
                messages=list(messages),
                extra_params=extra,
            )
        return self._complete_fn(
            config=self._config,
            messages=list(messages),
        )


def _resolve_compaction_settings(state: Any) -> tuple[int, float, float, int, str]:
    cfg = getattr(getattr(state, "config_manager", None), "config", None)
    api_cfg = getattr(cfg, "api_config", None)
    sys_cfg = getattr(cfg, "system_config", None)

    raw_max = getattr(api_cfg, "max_context_tokens", None)
    raw_threshold = getattr(api_cfg, "compact_threshold", None)
    raw_target = getattr(api_cfg, "compact_target_ratio", None)
    raw_recent = getattr(api_cfg, "history_recent_messages", None)

    max_tokens = (
        int(raw_max)
        if isinstance(raw_max, (int, float)) and int(raw_max) > 0
        else DEFAULT_IM_MAX_CONTEXT_TOKENS
    )
    compact_threshold = (
        float(raw_threshold)
        if isinstance(raw_threshold, (int, float)) and 0.0 < float(raw_threshold) <= 1.0
        else DEFAULT_IM_COMPACT_THRESHOLD
    )
    compact_target_ratio = (
        float(raw_target)
        if isinstance(raw_target, (int, float)) and 0.0 < float(raw_target) <= 1.0
        else DEFAULT_IM_COMPACT_TARGET_RATIO
    )
    recent_limit = (
        max(1, int(raw_recent))
        if isinstance(raw_recent, (int, float)) and int(raw_recent) >= 1
        else DEFAULT_IM_RECENT_MESSAGES
    )
    locale = normalize_lang(getattr(sys_cfg, "ui_language", "zh_CN"))
    return max_tokens, compact_threshold, compact_target_ratio, recent_limit, locale


def _resolve_compact_adapter(config_manager: Any, complete_fn: Callable[..., Any]) -> Any:
    if (
        complete_fn is complete_gateway_llm
        and callable(getattr(config_manager, "merged_llm_factory_kwargs", None))
        and feature_uses_dedicated_llm(config_manager, "compact")
    ):
        dedicated = create_feature_llm_adapter(config_manager, "compact")
        if dedicated is not None:
            return dedicated
    return GatewayLlmAdapter(config_manager, complete_fn)


def compact_im_messages_if_needed(
    state: Any,
    *,
    store: SqliteImStore,
    thread_id: str,
    messages: Sequence[Mapping[str, Any]],
    llm_complete: Callable[..., Any] | None = None,
    on_before_compact: Callable[[BeforeCompactContext], None] | None = None,
) -> tuple[list[dict[str, Any]], bool]:
    """Run ``CompactManager`` on IM messages and persist any new checkpoint."""
    complete_fn = llm_complete or complete_gateway_llm
    config_manager = getattr(state, "config_manager", None)
    max_tokens, compact_threshold, compact_target_ratio, recent_limit, locale = (
        _resolve_compaction_settings(state)
    )
    adapter = _resolve_compact_adapter(config_manager, complete_fn)
    hook_dispatcher: PluginHookDispatcher | None = None
    if callable(on_before_compact):
        hook_dispatcher = PluginHookDispatcher()
        hook_dispatcher.register_before_compact(
            on_before_compact,
            label="im_memory_before_compact",
        )
    compacted_flag = False

    def _on_checkpoint(up_to_seq: int, rolling_summary: str) -> None:
        nonlocal compacted_flag
        clean_summary = str(rolling_summary or "").strip()
        if int(up_to_seq) > 0 and clean_summary:
            store.save_compact_checkpoint(
                thread_id,
                up_to_seq=int(up_to_seq),
                rolling_summary=clean_summary,
            )
            compacted_flag = True

    manager = CompactManager(
        adapter,
        max_tokens=max_tokens,
        compact_threshold=compact_threshold,
        compact_target_ratio=compact_target_ratio,
        recent_message_limit=recent_limit,
        hook_dispatcher=hook_dispatcher,
        session_id=thread_id,
        on_checkpoint=_on_checkpoint,
        locale=locale,
    )
    working = [dict(item) for item in messages]
    compacted = manager.auto_compact_if_needed(working)
    return compacted, compacted_flag


def sanitize_im_llm_payload(messages: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """Strip internal compaction bookkeeping keys before calling gateway LLM adapters."""
    clean: list[dict[str, Any]] = []
    for item in messages:
        role = str(item.get("role") or "").strip()
        if not role:
            continue
        clean.append({"role": role, "content": item.get("content", "")})
    return clean


__all__ = [
    "GatewayLlmAdapter",
    "compact_im_messages_if_needed",
    "sanitize_im_llm_payload",
]
