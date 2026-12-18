"""Chat lifecycle hooks integrating `RPInputCache` and `PerceptionGatekeeper`."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from ai.llm.template.integrations.localization import LocaleInput, resolve_dynamic_locale
from ai.llm.template.perception import (
    build_perception_translator,
    render_perception_turn_reply_suffix,
    render_proactive_collapsed_history,
)
from application.perception.privacy.log_redaction import text_fingerprint
from application.perception.strategy_wiring import wire_cache_i18n
from core.chat_history.identity import CHAT_TURN_ID
from core.chat_history.models import (
    PERCEPTION_SOURCE,
    is_compact_summary_message,
    is_synthetic_internal_message,
    is_synthetic_internal_source,
)
from core.perception.cache import PERCEPTION_CONTEXT_MARKER, RPInputCache
from core.perception.gatekeeper import PerceptionGatekeeper
from sdk.hooks import BeforeChatContext, MessageAddedContext, PluginHookDispatcher
from sdk.logging import get_logger


logger = get_logger(__name__)


class PerceptionAutoHooks:
    """Injects cached game perception into `BeforeChatContext` and tracks turn activity."""

    def __init__(
        self,
        *,
        rp_input_cache: RPInputCache,
        gatekeeper: PerceptionGatekeeper,
        is_enabled=lambda: True,
        proactive_threshold: Callable[[], float | None] = lambda: 0.0,
        ensure_freshness: Callable[[str, str], Any] | None = None,
        locale: LocaleInput = None,
    ) -> None:
        self.rp_input_cache = rp_input_cache
        self.gatekeeper = gatekeeper
        self._is_enabled = is_enabled
        self._proactive_threshold = proactive_threshold
        self._ensure_freshness = ensure_freshness
        self._locale: LocaleInput = locale
        self._turn_id = ""
        self._turn_context = ""
        self._turn_context_generation = 0
        wire_cache_i18n(self.rp_input_cache, self._active_locale)

    def _cache_context_generation(self) -> int:
        return int(getattr(self.rp_input_cache, "context_generation", 0))

    def _active_locale(self) -> str:
        return resolve_dynamic_locale(self._locale)

    def register(self, dispatcher: PluginHookDispatcher) -> None:
        dispatcher.register_before_chat(
            self.before_chat,
            label="perception_auto_before_chat",
        )
        dispatcher.register_message_added(
            self.message_added,
            label="perception_auto_message_added",
        )

    def prepare_turn(self, turn_id: str, source: str, *, user_query: str = "") -> bool:
        """Take one snapshot for the dequeued chat event, shared by every request in the turn."""
        if is_synthetic_internal_source(source) and source != PERCEPTION_SOURCE:
            self._turn_id = turn_id
            self._turn_context = ""
            return True
        proactive = source == PERCEPTION_SOURCE
        self._turn_id = turn_id
        self._turn_context = ""
        active_locale = self._active_locale()
        focus_recent_only = False
        if not proactive and callable(self._ensure_freshness) and self._is_enabled():
            try:
                plan = self._ensure_freshness(source, user_query)
                focus_recent_only = bool(getattr(plan, "focus_recent_only", False))
            except Exception:
                logger.debug("perception freshness sync failed", exc_info=True)
        if self._is_enabled() or (not proactive and self.rp_input_cache.has_context()):
            threshold = self._proactive_threshold() if proactive else 0.0
            if threshold is not None:
                self._turn_context_generation = self._cache_context_generation()
                self._turn_context = self.rp_input_cache.take_turn_context(
                    turn_id=turn_id,
                    proactive=proactive,
                    salience_threshold=threshold,
                    allow_consumed_context=not proactive,
                    translate=build_perception_translator(active_locale),
                    user_query=user_query,
                    focus_recent_only=focus_recent_only,
                )
        if proactive and self._turn_context:
            self.gatekeeper.notify_proactive_fired()
        return not proactive or bool(self._turn_context)

    def before_chat(self, context: BeforeChatContext) -> None:
        active_locale = self._active_locale()
        collapsed_marker = render_proactive_collapsed_history(locale=active_locale)
        user = next((msg for msg in reversed(context.messages) if msg.get("role") == "user"), None)
        for message in context.messages:
            if message is not user and message.get("role") == "user" and message.get("source") == "perception":
                message["content"] = collapsed_marker
        if user is None:
            return
        content = user.get("content")
        if PERCEPTION_CONTEXT_MARKER in str(content or ""):
            return
        if is_synthetic_internal_message(user) and user.get("source") != PERCEPTION_SOURCE:
            return
        turn_id = user.get(CHAT_TURN_ID)
        if turn_id:
            block = (
                self._turn_context
                if turn_id == self._turn_id
                and self._cache_context_generation() == self._turn_context_generation
                else ""
            )
        elif (self._is_enabled() or self.rp_input_cache.has_context()) and user.get("source") != "perception":
            block = self.rp_input_cache.take_turn_context(
                allow_consumed_context=True,
                translate=build_perception_translator(active_locale),
            )
        else:
            block = ""
        if not block:
            return
        reply_suffix = render_perception_turn_reply_suffix(locale=active_locale)
        block = f"{block}\n\n{reply_suffix}"
        if isinstance(content, list):
            user["content"] = [*content, {"type": "text", "text": block}]
        else:
            user["content"] = f"{content or ''}\n\n{block}"
        source = user.get("source") or "user"
        logger.info(
            "Perception context attached (source=%s, block=%s)",
            source,
            text_fingerprint(block),
            extra={
                "event": "perception.context.submitted",
                "source": source,
                "history_turn_id": turn_id or "",
            },
        )

    def message_added(self, context: MessageAddedContext) -> None:
        role = str(context.role or "")
        message: dict[str, Any] = context.message or {}
        is_real_user = (
            role == "user"
            and not is_synthetic_internal_message(message)
            and not is_compact_summary_message(message)
        )
        if role == "assistant" or is_real_user:
            self.gatekeeper.notify_conversation_activity(from_user=is_real_user)


def install_perception_hooks(
    dispatcher: PluginHookDispatcher,
    *,
    rp_input_cache: RPInputCache,
    gatekeeper: PerceptionGatekeeper | None = None,
    is_enabled=lambda: True,
    proactive_threshold: Callable[[], float | None] = lambda: 0.0,
    ensure_freshness: Callable[[str, str], Any] | None = None,
    locale: LocaleInput = None,
) -> PerceptionAutoHooks:
    """Create and register `PerceptionAutoHooks` on `dispatcher`."""
    hooks = PerceptionAutoHooks(
        rp_input_cache=rp_input_cache,
        gatekeeper=gatekeeper or PerceptionGatekeeper(),
        is_enabled=is_enabled,
        proactive_threshold=proactive_threshold,
        ensure_freshness=ensure_freshness,
        locale=locale,
    )
    hooks.register(dispatcher)
    return hooks
