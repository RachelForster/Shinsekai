"""Session capability: each character's mood and activity, kept across turns and restarts.

The state lives in the session's ``history.db`` (``CharacterStateStore``), keyed by the character's
stable id and tied to the turns it follows, so rolling the chat back rolls the state back too.
Each main-chat turn is pinned and given one faded snapshot when the LLM worker admits it
(``CharacterStateKeeper.admit``); the main reply gets it as a ``[Shinsekai:state]`` block and the
stage director reads the same snapshot through ``app_runtime.character_state``.

Only the stage director's suggestions move the mood, and only for lines the playback settlement
confirms were heard (``app_runtime.playback``); the character's settings are never changed. A
session bound to a session behavior (Novel Theater and the like) keeps no state: the companion is
acting a part there and its feelings are not theirs.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from typing import TYPE_CHECKING, Any

from ai.llm.template.integrations.localization import resolve_template_locale
from ai.llm.template.session import (
    ALL_STATE_CONTEXT_MARKERS,
    CHARACTER_STATE_CONTEXT_SPEC,
    CharacterStateContextPromptContext,
    strip_system_messages_with_markers,
)
from application.chat.capabilities.character_mood import CharacterStateKeeper, state_entry
from application.chat.capabilities.character_performance import said_segments_of
from application.chat.capabilities.contracts import (
    BaseSessionCapability,
    BaseTurnContextProvider,
    SessionRuntimeCapabilityContext,
    StartupCapabilityContext,
    TurnAdmissionDecision,
    TurnAdmissionRequest,
    TurnContextProvider,
)
from core.chat_history.behavior_state_store import read_latest_behavior_id_readonly
from core.chat_history.character_state_store import CharacterStatePort, CharacterStateStore
from core.chat_history.sqlite_session_store import SqliteSessionStore
from core.chat_history.storage import (
    chat_history_db_path,
    chat_history_session_dir,
    legacy_active_history_branch,
    open_session_store,
    peek_open_session_store,
)

if TYPE_CHECKING:
    from sdk.hooks import BeforeChatContext, MessageAddedContext


class CharacterStateTurnContextProvider(BaseTurnContextProvider):
    """Pin each admitted turn, inject its character state and note where its reply was saved."""

    capability_id = "character_state"

    def __init__(self, keeper: CharacterStateKeeper, *, config: Any) -> None:
        self.keeper = keeper
        self.config = config

    def admit_turn(self, request: TurnAdmissionRequest) -> TurnAdmissionDecision | None:
        if isinstance(request.turn_id, int):
            self.keeper.admit(request.turn_id, request.history_turn_id)
        return None

    def render_block(self) -> str:
        snapshot = self.keeper.snapshot()
        if not snapshot:
            return ""
        return CHARACTER_STATE_CONTEXT_SPEC.render_system(
            CharacterStateContextPromptContext(
                entries=tuple(state_entry(state) for state in snapshot),
                locale=resolve_template_locale(self.config),
            )
        )

    def before_chat(self, context: BeforeChatContext) -> None:
        strip_system_messages_with_markers(context.messages, ALL_STATE_CONTEXT_MARKERS)
        content = self.render_block()
        if content:
            context.messages.append({"role": "system", "content": content})

    def message_added(self, context: MessageAddedContext) -> None:
        if context.role == "assistant":
            self.keeper.note_reply(context.turn_seq)


class SessionCharacterStates:
    """Open the character state of one chat history: its store, active branch and binding."""

    def __init__(self, history: str) -> None:
        self.history = history
        self._session_store: Any = None
        self._store: CharacterStateStore | None = None

    def store(self) -> CharacterStatePort | None:
        session_store = peek_open_session_store(self.history)
        if session_store is None and chat_history_db_path(self.history).is_file():
            session_store = open_session_store(self.history)
        if not isinstance(session_store, SqliteSessionStore):
            return None
        if session_store is not self._session_store:
            self._store = CharacterStateStore(session_store)
            self._session_store = session_store
        return self._store

    def branch(self) -> str:
        return legacy_active_history_branch(self.history)

    def behavior_bound(self) -> bool:
        session_dir = chat_history_session_dir(self.history)
        return bool(read_latest_behavior_id_readonly(session_dir, branch_id=self.branch()))


class SessionCast:
    """Which configured characters this session shows state for, and their current names."""

    def __init__(self, config: Any, character_names: Sequence[str] = ()) -> None:
        self.config = config
        self.names = tuple(str(name).strip() for name in character_names if str(name).strip())

    def _characters(self) -> tuple[Any, ...] | None:
        characters = getattr(getattr(self.config, "config", None), "characters", None)
        return tuple(characters) if isinstance(characters, (list, tuple)) else None

    def _cast_ids(self) -> set[str]:
        lookup = getattr(self.config, "get_character_by_name", None)
        if not callable(lookup):
            return set()
        return {str(getattr(lookup(name), "id", "") or "") for name in self.names} - {""}

    def name_of(self, character_id: str) -> str | None:
        """The current name; ``None`` for a deleted character or one outside the session's cast."""
        characters = self._characters()
        if characters is None:
            return ""  # no catalog to ask: keep the stored name
        for character in characters:
            if str(getattr(character, "id", "") or "") == character_id:
                cast = self._cast_ids()
                return str(getattr(character, "name", "") or "") if not cast or character_id in cast else None
        return None


class CharacterStateSessionCapability(BaseSessionCapability):
    """Own the session's ``CharacterStateKeeper``, its turn context provider and settlement feed."""

    capability_id = "character_state"
    clock_ms: Callable[[], int] | None = None
    """The wall clock the mood fades by; replaced only by tests."""

    def __init__(self) -> None:
        self.keeper: CharacterStateKeeper | None = None
        self._provider: CharacterStateTurnContextProvider | None = None
        self._stop_settlements: Callable[[], None] | None = None

    def on_llm_ready(self, context: StartupCapabilityContext) -> None:
        history = str(getattr(context.args, "history", "") or "").strip()
        if not history:
            self.keeper, self._provider = None, None  # nowhere to keep it
            return
        states = SessionCharacterStates(history)
        cast = SessionCast(context.config, getattr(context, "character_names", ()) or ())
        options: dict[str, Any] = {"clock_ms": self.clock_ms} if self.clock_ms is not None else {}
        self.keeper = CharacterStateKeeper(
            store=states.store,
            branch=states.branch,
            behavior_bound=states.behavior_bound,
            name_of=cast.name_of,
            **options,
        )
        self._provider = CharacterStateTurnContextProvider(self.keeper, config=context.config)

    def configure_session_runtime(self, context: SessionRuntimeCapabilityContext) -> None:
        if self.keeper is None:
            return
        playback = getattr(context.app_runtime, "playback", None)
        subscribe = getattr(playback, "subscribe", None)
        if callable(subscribe) and self._stop_settlements is None:
            self._stop_settlements = subscribe(self.keeper.settle)
        self.keeper.performances.bind(said_segments_of(playback))
        if context.app_runtime is not None:
            try:
                context.app_runtime.character_state = self.keeper
            except Exception:  # noqa: BLE001 - a frozen runtime view simply goes without
                pass

    def turn_context_providers(self) -> Sequence[TurnContextProvider]:
        return (self._provider,) if self._provider is not None else ()

    def on_shutdown(self) -> None:
        if self._stop_settlements is not None:
            self._stop_settlements()
            self._stop_settlements = None
        if self.keeper is not None:
            self.keeper.close()


__all__ = [
    "CharacterStateSessionCapability",
    "CharacterStateTurnContextProvider",
    "SessionCast",
    "SessionCharacterStates",
]
