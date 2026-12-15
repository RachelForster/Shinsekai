"""Session capability and turn context provider for automatic long-term memory."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
import inspect
import os
from typing import TYPE_CHECKING, Any

from ai.llm.template.integrations.localization import resolve_template_locale
from config.models import (
    SELF_PERSONA_ID,
    find_self_persona,
    is_self_persona_id,
    is_self_persona_name,
)
from application.chat.capabilities.contracts import (
    BaseSessionCapability,
    BaseTurnContextProvider,
    SessionRuntimeCapabilityContext,
    StartupCapabilityContext,
    TurnContextProvider,
)
from core.chat_history.models import (
    is_real_user_turn_message,
    is_synthetic_internal_source,
    normalize_memory_mode,
    rollback_memory_for_timeline,
)
from core.chat_history.storage import (
    legacy_active_history_branch,
    open_session_store,
    peek_open_session_store,
    session_id_for_history_path,
)
from sdk.desktop_only import is_mobile
from sdk.logging import get_logger

if TYPE_CHECKING:
    from sdk.hooks import BeforeChatContext, MessageAddedContext

logger = get_logger(__name__)


def is_memory_auto_enabled() -> bool:
    """Return whether automatic long-term memory is enabled via environment."""
    if is_mobile():
        return False
    return str(
        os.environ.get("SHINSEKAI_MEMORY_AUTO_ENABLED") or "1"
    ).strip().lower() not in {
        "0",
        "false",
        "no",
        "off",
    }


def _resolve_self_persona_name(config: Any) -> str:
    if config is None:
        return ""
    stores = getattr(config, "stores", None)
    chars_catalog = getattr(stores, "characters", None) if stores is not None else None
    if chars_catalog is not None and hasattr(chars_catalog, "list_all"):
        found = find_self_persona(chars_catalog.list_all())
        if found is not None:
            return str(getattr(found, "name", "") or "").strip()
    getter_self = getattr(config, "get_self_persona", None)
    if callable(getter_self):
        found = getter_self()
        if found is not None:
            return str(getattr(found, "name", "") or "").strip()
    chars = getattr(getattr(config, "config", None), "characters", None)
    if chars is not None:
        found = find_self_persona(chars)
        if found is not None:
            return str(getattr(found, "name", "") or "").strip()
    return ""


def _accepts_kwarg(fn: Any, kw: str) -> bool:
    try:
        params = inspect.signature(fn).parameters
    except (TypeError, ValueError):
        return False
    return kw in params or any(
        p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values()
    )


def _last_dialogue_turn_at(history_path: str) -> float:
    store = peek_open_session_store(history_path)
    if store is None:
        return 0.0
    branch = legacy_active_history_branch(history_path)
    for turn in reversed(store.list_turns(branch_id=branch)):
        raw = turn.raw_message
        if not turn.created_at_ms or is_synthetic_internal_source(turn.source) or not raw.get("content"):
            continue
        if is_real_user_turn_message(raw) or (turn.role == "assistant" and not raw.get("tool_calls")):
            return turn.created_at_ms / 1000.0
    return 0.0


class MemoryTurnContextProvider(BaseTurnContextProvider):
    """Adapt `MemoryAutoHooks` to the `TurnContextProvider` contract."""

    capability_id = "memory"
    delegates_to_hook_dispatcher = True

    def __init__(self, hooks: Any) -> None:
        self.hooks = hooks

    def before_chat(self, context: BeforeChatContext) -> None:
        before_fn = getattr(self.hooks, "before_chat", None)
        if callable(before_fn):
            before_fn(context)

    def message_added(self, context: MessageAddedContext) -> None:
        added_fn = getattr(self.hooks, "message_added", None)
        if callable(added_fn):
            added_fn(context)


class MemorySessionCapability(BaseSessionCapability):
    """Wire long-term memory hooks during session startup without coupling `startup.py`."""

    capability_id = "memory"

    def __init__(self) -> None:
        self._provider: MemoryTurnContextProvider | None = None
        self._hooks: Any | None = None
        self._tool_ctx_token: Any | None = None
        self._history_arg: str = ""
        self._session_id: str = ""
        self._memory_mode: str = "shared"
        self._memory_available: bool = False
        self._transport: Any | None = None
        self._stop_settlements: Callable[[], None] | None = None

    def init_chat_flags(self) -> Mapping[str, Any]:
        return {"memory_enabled": is_memory_auto_enabled()}

    def on_llm_ready(self, context: StartupCapabilityContext) -> None:
        history_arg = str(getattr(context.args, "history", "") or "")
        resolved_session_id = session_id_for_history_path(history_arg) if history_arg else ""
        raw_player = str(getattr(context.args, "player_character", "") or "").strip()
        self_persona_name = _resolve_self_persona_name(context.config)
        if raw_player and (
            is_self_persona_id(raw_player)
            or is_self_persona_name(raw_player)
            or (self_persona_name and raw_player.casefold() == self_persona_name.casefold())
        ):
            player_character = SELF_PERSONA_ID
        else:
            player_character = raw_player
        raw_arg_mode = str(getattr(context.args, "memory_mode", "") or "").strip()
        open_store = peek_open_session_store(history_arg) if history_arg else None
        if raw_arg_mode:
            resolved_memory_mode = normalize_memory_mode(raw_arg_mode)
            if history_arg:
                open_store = open_session_store(history_arg)
                open_store.set_memory_mode(resolved_memory_mode)
        elif open_store is not None:
            resolved_memory_mode = open_store.get_memory_mode()
        else:
            resolved_memory_mode = ""

        self._history_arg = history_arg
        self._session_id = resolved_session_id
        self._memory_mode = resolved_memory_mode or "shared"
        self._memory_available = False

        if is_mobile():
            return

        try:
            from ai.memory.operations import (
                bind_memory_tool_context,
                memory_rollback_count,
            )
        except ModuleNotFoundError as exc:
            logger.warning(
                "Long-term memory skipped; optional dependency unavailable: %s",
                exc,
                extra={"event": "chat.memory.unavailable"},
            )
            return

        from core.chat_history.sqlite_session_store import (
            set_default_shared_memory_rollback,
        )

        self._memory_available = True

        bind_kwargs: dict[str, Any] = {
            "session_id": resolved_session_id,
            "memory_mode": resolved_memory_mode,
            "player_character": player_character,
        }
        if self_persona_name and _accepts_kwarg(bind_memory_tool_context, "self_persona_name"):
            bind_kwargs["self_persona_name"] = self_persona_name
        self._tool_ctx_token = bind_memory_tool_context(**bind_kwargs)

        if context.hook_dispatcher is None:
            set_default_shared_memory_rollback(memory_rollback_count)
            return
        installer = getattr(context.runtime_imports, "install_memory_hooks", None)
        if not callable(installer):
            from ai.memory.hooks import install_memory_hooks

            installer = install_memory_hooks

        try:
            params = inspect.signature(installer).parameters
        except (TypeError, ValueError):
            params = {}
        has_var_kw = any(
            p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values()
        )
        candidate_kwargs: dict[str, Any] = {}
        if resolved_session_id:
            candidate_kwargs["session_id"] = resolved_session_id
            candidate_kwargs["last_turn_at"] = lambda: _last_dialogue_turn_at(history_arg)
        if resolved_memory_mode:
            candidate_kwargs["memory_mode"] = resolved_memory_mode
        read_mode_boundary = getattr(open_store, "get_memory_mode_start_seq", None)
        if callable(read_mode_boundary) and (boundary := read_mode_boundary()) is not None:
            candidate_kwargs["memory_mode_start_seq"] = boundary
        if player_character:
            candidate_kwargs["player_character"] = player_character
        if self_persona_name:
            candidate_kwargs["self_persona_name"] = self_persona_name
        if (
            getattr(context.config, "stores", None) is not None
            or getattr(context.config, "system_settings", None) is not None
            or getattr(context.config, "ui_language", None) is not None
            or getattr(getattr(context.config, "config", None), "system_config", None)
            is not None
        ):
            cfg_ref = context.config
            candidate_kwargs["locale"] = lambda: resolve_template_locale(cfg_ref)
        extra_kwargs = {
            k: v for k, v in candidate_kwargs.items() if has_var_kw or k in params
        }

        from application.chat.runtime.feature_llm_adapters import create_feature_llm_adapter

        memory_adapter = create_feature_llm_adapter(context.config, "memory") or context.llm_adapter
        hooks = installer(
            context.hook_dispatcher,
            llm_adapter=memory_adapter,
            character_names=list(context.character_names),
            **extra_kwargs,
        )
        self._hooks = hooks
        if hooks is not None:
            self._provider = MemoryTurnContextProvider(hooks)

        def _cascade_rollback(
            sid: str, turn_seq: int, *, protected_turn_seqs: Sequence[int] = (),
        ) -> int:
            removed_pending = 0
            hook_rb = getattr(self._hooks, "rollback_after_turn", None)
            if callable(hook_rb):
                removed_pending = rollback_memory_for_timeline(hook_rb, sid, turn_seq, protected_turn_seqs)
            return removed_pending + rollback_memory_for_timeline(
                memory_rollback_count, sid, turn_seq, protected_turn_seqs
            )

        set_default_shared_memory_rollback(_cascade_rollback)

    def configure_session_runtime(
        self,
        context: SessionRuntimeCapabilityContext,
    ) -> None:
        self._transport = context.transport
        playback = getattr(context.app_runtime, "playback", None)
        if self._hooks is not None and playback is not None and self._stop_settlements is None:
            self._stop_settlements = playback.subscribe(self._learn_settled_reply)
        if (
            self._memory_available
            and context.mode == "stream"
            and hasattr(context.transport, "emit")
        ):
            context.transport.emit(
                {"type": "memory.mode", "memoryMode": self._memory_mode}
            )

    def _learn_settled_reply(self, settlement: Any) -> None:
        """Memory learns a reply only as heard, once its turn settled (H01).

        A reply compaction folded away while pending (``reply_folded``) is learned all the same.
        """
        said = getattr(settlement, "said_content", None)
        learn = getattr(self._hooks, "playback_settled", None)
        if getattr(settlement, "provisional", False) or not said or not callable(learn):
            return
        folded = {"folded": True} if getattr(settlement, "reply_folded", False) else {}
        learn(getattr(settlement, "reply_turn_seq", None), {"role": "assistant", "content": said}, **folded)

    def command_handlers(self) -> Mapping[str, Callable[[object], None]]:
        return {"set-memory-mode": self._handle_set_memory_mode}

    def _handle_set_memory_mode(self, payload: object) -> None:
        raw = (
            payload.get("memoryMode")
            if isinstance(payload, Mapping)
            else payload
        )
        mode_text = str(raw or "").strip().lower()
        if mode_text not in {"isolated", "shared", "inherit_readonly"}:
            raise ValueError(
                "memoryMode must be 'isolated', 'shared', or 'inherit_readonly'"
            )
        mode = normalize_memory_mode(mode_text)
        last_seq = 0
        if self._history_arg:
            store = open_session_store(self._history_arg)
            store.set_memory_mode(mode)
            read_mode_boundary = getattr(store, "get_memory_mode_start_seq", None)
            if callable(read_mode_boundary):
                last_seq = read_mode_boundary() or 0
        self._memory_mode = mode
        set_hook_mode = getattr(self._hooks, "set_memory_mode", None)
        if callable(set_hook_mode):
            set_hook_mode(mode, up_to_seq=last_seq)
        elif self._hooks is not None:
            self._hooks.memory_mode = mode
        if not is_mobile():
            try:
                from ai.memory.operations import update_memory_tool_context_mode
            except ModuleNotFoundError:
                pass
            else:
                update_memory_tool_context_mode(self._session_id, mode)
        if self._transport is not None and hasattr(self._transport, "emit"):
            self._transport.emit({"type": "memory.mode", "memoryMode": mode})

    def on_shutdown(self) -> None:
        if not is_mobile():
            try:
                from ai.memory.operations import reset_memory_tool_context
            except ModuleNotFoundError:
                pass
            else:
                reset_memory_tool_context(self._tool_ctx_token)
        self._tool_ctx_token = None
        self._transport = None
        if self._stop_settlements is not None:
            self._stop_settlements()
            self._stop_settlements = None

    def turn_context_providers(self) -> Sequence[TurnContextProvider]:
        return (self._provider,) if self._provider is not None else ()
