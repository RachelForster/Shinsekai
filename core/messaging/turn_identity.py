"""The six identifiers that name what one chat session says and plays.

From widest to narrowest. Each is made by one owner, is fixed from the moment named here and is
never renumbered; the ones that already existed are reused as they are.

==================  ============================================  ==================================
identifier          made by, fixed from                           carried by
==================  ============================================  ==================================
session             ``session_id_for_history_path(history_dir)``  :class:`SessionScope`; the CG
                    (SHA-256 of the session directory): fixed     request (:class:`SessionEpoch`
                    for the directory, across restarts. The       ``epoch``)
                    in-memory :class:`SessionEpoch` moves on
                    whenever close, revert, reroll or clear
                    makes earlier output stale
branch              the active history branch                     :class:`SessionScope`
                    (``legacy_active_history_branch``,
                    usually ``"main"``): fixed until a revert
                    or clear, which also moves the epoch on
turn                ``ChatTurnService.begin_turn`` → int          ``TurnHandle.id``;
                    ``TurnHandle.id`` (one per pipeline turn,     ``LLMDialogMessage.turn_id``,
                    counted from 1 per service, i.e. per          ``PresentationMessage.turn_id``,
                    session start); the LLM worker pairs it       CG request; the durable twin is
                    with the durable ``history_turn_id``          the ``_chatTurnId`` history field
                    (``uuid4().hex``) when it admits the turn
dialog item         ``DialogIdentities(history_turn_id).next``    ``LLMDialogMessage.dialog_id``,
                    = SHA-256 of turn, content and occurrence:    ``PresentationMessage.dialog_id``,
                    fixed when the LLM worker queues the line;    the ``dialog_id`` of
                    rebuilt identically from saved history        ``dialog.update`` events
segment             the media worker's turn output queue          ``PresentationMessage
                    (``TurnOutputQueue``): the k-th message       .segment_index`` (with its
                    (k from 0) emitted with the dialog item's     ``turn_id`` and ``dialog_id``)
                    ``dialog_id`` while that item is prepared;
                    fixed when it is queued for presentation
playback attempt    ``VoicePlaybackController.play_and_wait``     ``tts.play`` / ``playbackId``;
                    → ``playbackId = uuid4().hex``, one per try   ``audio-playback-signal``
                    to play one segment's voice; fixed when the   receipts; ``PlaybackResult``
                    play request is sent
==================  ============================================  ==================================

Phase 3's "which segment really finished playing" settlement is keyed by :class:`SegmentKey`
(session, branch, turn, dialog item, segment index) and accepts receipts by ``playbackId``
(:class:`PlaybackAttemptRef`): one segment may have several attempts, only one of which settles.
Phase 6c keeps its own ``dedupe_key`` for the turn it delivers and maps it to the turn identifier
when the turn begins; it does not add a second turn numbering.
"""

from __future__ import annotations

from dataclasses import dataclass
import threading


@dataclass(frozen=True, slots=True)
class SessionScope:
    """Which conversation output belongs to: directory, branch and invalidation epoch."""

    session_id: str
    branch_id: str = "main"
    epoch: int = 0


@dataclass(frozen=True, slots=True)
class TurnRef:
    """One pipeline turn: its in-memory number and, once admitted, its durable history id."""

    turn_id: int
    history_turn_id: str = ""


@dataclass(frozen=True, slots=True)
class SegmentKey:
    """One presentation segment of one dialog item; the playback ledger settles by this key."""

    session: SessionScope
    turn_id: int
    dialog_id: str
    segment_index: int


@dataclass(frozen=True, slots=True)
class PlaybackAttemptRef:
    """One try to play a segment's voice, named by the ``playbackId`` its receipts carry."""

    segment: SegmentKey
    playback_id: str


class SessionEpoch:
    """A counter that moves on whenever the session's earlier output must no longer appear.

    Close, revert, reroll and clear advance it. Work that outlives its turn on purpose (a CG
    picture) records the value when it starts and is shown only if the value is unchanged.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._value = 0

    def current(self) -> int:
        with self._lock:
            return self._value

    def advance(self) -> int:
        with self._lock:
            self._value += 1
            return self._value


__all__ = [
    "PlaybackAttemptRef",
    "SegmentKey",
    "SessionEpoch",
    "SessionScope",
    "TurnRef",
]
