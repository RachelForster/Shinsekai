"""Session capability: tell the next turn which lines of the last reply the user did not hear.

When the playback settlement of a chat reply (``app_runtime.playback``) finds lines the user did
not hear in full, every request of the next turn carries one ``[Shinsekai:playback]`` block: the
last line heard and the unheard lines, quoted as written. The block lives only in each request's
copy of the history (it is stripped and added again every time), so it never piles up.

The note follows the reply's latest settlement, which is the view the model reads of the reply
(H01): when the user cuts in with a new message, the superseded reply's provisional snapshot (a
line still playing counts as unheard) is published before the new turn's first request; when the
final settlement comes later, it replaces the note for the requests still to come (a request
already sent is never changed) or drops it when everything was heard in the end. A reply that
was not superseded (it played out, or the user stopped the voice) is noted from its final settlement.

The note is dropped once the next reply settles (its final settlement, or its snapshot when a newer
turn supersedes it): no turn begins before the previous reply settled or was snapshotted. A turn
that wrote no reply (rejected, expired, silent or failed before writing) leaves it in place.
Observing settlements instead of ``message_added`` keeps the history from being deep-copied for
this hook on every message.

No note is left by novel theater and other external turns (``origin="external"``, no reply), by a
reply heard in full, or by a settlement older than a later reply's; a revert, reroll or clear since
the reply's turn began (the session epoch moved on) or a change of session or branch drops it.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
import threading
from typing import TYPE_CHECKING, Any

from ai.llm.template.integrations.localization import resolve_template_locale
from ai.llm.template.session import strip_system_messages_with_markers
from ai.llm.template.session.playback import (
    ALL_PLAYBACK_CONTEXT_MARKERS,
    PLAYBACK_NOTE_SPEC,
    PlaybackNoteLine,
    PlaybackNotePromptContext,
)
from application.chat.capabilities.contracts import (
    BaseSessionCapability,
    BaseTurnContextProvider,
    SessionRuntimeCapabilityContext,
    StartupCapabilityContext,
    TurnContextProvider,
)
from sdk.logging import get_logger

if TYPE_CHECKING:
    from sdk.hooks import BeforeChatContext

logger = get_logger(__name__)


def _note_line(line: Any) -> PlaybackNoteLine:
    return PlaybackNoteLine(str(getattr(line, "speaker", "") or ""), str(getattr(line, "text", "") or ""))


class PlaybackNoteTurnContextProvider(BaseTurnContextProvider):
    """Hold the last reply's unheard lines until the next reply settles."""

    capability_id = "playback_note"

    def __init__(
        self,
        *,
        config: Any,
        epoch_now: Callable[[], int] | None = None,
        history_scope: Callable[[], tuple[str, str]] | None = None,
    ) -> None:
        self.config = config
        self.epoch_now = epoch_now
        self.history_scope = history_scope
        self._lock = threading.Lock()
        self._note: Any = None
        self._newest_reply_turn = 0

    def settled(self, settlement: Any) -> None:
        """Settlement subscriber: the newest reply's settlement sets the note (or clears it)."""
        turn_id = int(getattr(settlement, "turn_id", 0) or 0)
        if getattr(settlement, "said_content", None) is None:
            return  # no reply of this turn was found: the note stays as it is
        noted = getattr(settlement, "origin", "") == "chat" and bool(getattr(settlement, "unsaid_lines", ()))
        with self._lock:
            if turn_id < self._newest_reply_turn:
                return  # a later reply already settled: this is about an older reply
            self._newest_reply_turn = turn_id
            self._note = settlement if noted else None

    def pending_note(self) -> Any:
        with self._lock:
            return self._note

    def render_block(self) -> str:
        note = self.pending_note()
        if note is None:
            return ""
        if not self._still_current(note):
            with self._lock:
                if self._note is note:
                    self._note = None
            return ""
        tail = getattr(note, "said_tail", None)
        return PLAYBACK_NOTE_SPEC.render_system(
            PlaybackNotePromptContext(
                said_tail=_note_line(tail) if tail is not None else None,
                unsaid=tuple(_note_line(line) for line in note.unsaid_lines),
                locale=resolve_template_locale(self.config),
            )
        )

    def _still_current(self, note: Any) -> bool:
        scope = getattr(note, "session", None)
        if scope is None:
            return True
        try:
            if self.epoch_now is not None and int(self.epoch_now()) != int(scope.epoch):
                return False
            if self.history_scope is not None:
                session_id, branch_id = self.history_scope()
                if (str(session_id or ""), str(branch_id or "main")) != (scope.session_id, scope.branch_id):
                    return False
        except Exception:  # noqa: BLE001 - an unreadable scope keeps no stale note
            logger.debug("playback note scope unavailable", exc_info=True)
            return False
        return True

    def before_chat(self, context: BeforeChatContext) -> None:
        strip_system_messages_with_markers(context.messages, ALL_PLAYBACK_CONTEXT_MARKERS)
        content = self.render_block()
        if content:
            context.messages.append({"role": "system", "content": content})


class PlaybackNoteSessionCapability(BaseSessionCapability):
    """Own the playback note provider and its settlement subscription."""

    capability_id = "playback_note"

    def __init__(self) -> None:
        self._provider: PlaybackNoteTurnContextProvider | None = None
        self._stop_settlements: Callable[[], None] | None = None

    def on_llm_ready(self, context: StartupCapabilityContext) -> None:
        scope = getattr(context.llm_manager, "history_scope", None)
        self._provider = PlaybackNoteTurnContextProvider(
            config=context.config, history_scope=scope if callable(scope) else None,
        )

    def configure_session_runtime(self, context: SessionRuntimeCapabilityContext) -> None:
        if self._provider is None:
            return
        epoch = getattr(getattr(context.chat_turn_service, "epoch", None), "current", None)
        if callable(epoch):
            self._provider.epoch_now = epoch
        subscribe = getattr(getattr(context.app_runtime, "playback", None), "subscribe", None)
        if callable(subscribe) and self._stop_settlements is None:
            self._stop_settlements = subscribe(self._provider.settled)

    def turn_context_providers(self) -> Sequence[TurnContextProvider]:
        return (self._provider,) if self._provider is not None else ()

    def on_shutdown(self) -> None:
        if self._stop_settlements is not None:
            self._stop_settlements()
            self._stop_settlements = None


__all__ = ["PlaybackNoteSessionCapability", "PlaybackNoteTurnContextProvider"]
