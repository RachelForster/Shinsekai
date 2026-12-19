"""A chat session with a real playback ledger, session database and character state capability.

Scenario tests drive whole turns through it: the LLM worker's admission, the main reply's
context, the director's mood answers, the presentation of each segment with a scripted voice
backend, and the turn's end. What a turn leaves behind is read the way the next turn reads it:
from the ``[Shinsekai:state]`` block injected into its request.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import json
import threading
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

from application.chat.capabilities.character_state import CharacterStateSessionCapability, SessionCharacterStates
from application.chat.capabilities.contracts import TurnAdmissionRequest
from application.runtime.audio_playback_controller import VoicePlaybackController
from core.chat_history.character_state_store import CharacterStateStore
from core.chat_history.playback_marks import SettledReply
from core.chat_history.storage import close_session_store, open_session_store
from sdk.hooks import BeforeChatContext, MessageAddedContext
from sdk.messages import LLMDialogMessage, PresentationMessage
from test.unit.application.test_turn_schedule_workers import Clock, _presentation_worker, _runtime

STATE_MARKER = "[Shinsekai:state]"
T0_MS = 1_800_000_000_000


class _Replies:
    """The LLM history as the settlement sees it: each turn's reply row, unless it was reverted."""

    def __init__(self, stage: Stage) -> None:
        self.stage = stage
        self.seqs: dict[str, int] = {}
        self.reverted: set[str] = set()

    def history_scope(self) -> tuple[str, str]:
        return ("session", self.stage.branch)

    def settle_pending_reply(self, history_turn_id: str, said: Any, *, final: bool = True) -> SettledReply | None:
        if history_turn_id in self.reverted or history_turn_id not in self.seqs:
            return None
        text = said("", "json_v1")
        return SettledReply(turn_seq=self.seqs[history_turn_id], said_content=text, message={})


class _Backend:
    """Plays each clip to the state scripted for its path; "stop" acts like the user interrupting."""

    def __init__(self, runtime: Any) -> None:
        self.runtime = runtime
        self.states: dict[str, str] = {}

    def start(self, request: Any, signal: Any) -> None:
        state = self.states.get(request.audio_path, "finished")
        if state == "stop":
            self.runtime.chat_turn_service.interrupt()
            self.runtime.ui_playback.playback_controller.interrupt()
        else:
            signal(request.playback_id, state)

    def stop(self, request: Any) -> None:
        pass


@dataclass
class Turn:
    handle: Any
    history_turn_id: str
    block: str
    user_seq: int = 0
    reply_seq: int = 0
    lines: dict[str, str] = field(default_factory=dict)


class Stage:
    """One chat session; :meth:`restart` replaces the runtime as an app restart would."""

    def __init__(self, tmp_path: Any, characters: tuple[tuple[str, str], ...] = (("Alice", "Alice"),)) -> None:
        self.history = str(tmp_path / "chat_session")
        (tmp_path / "chat_session").mkdir(exist_ok=True)
        self.session = open_session_store(self.history)
        self.characters = [SimpleNamespace(id=cid, name=name) for cid, name in characters]
        self.cast = tuple(name for _cid, name in characters)
        self.branch = "main"
        self.now_ms = T0_MS
        self.capability: Any = None
        self.start()

    # -- session lifecycle --------------------------------------------------------------
    def start(self) -> None:
        self.runtime = _runtime(Clock(0.0))
        self.replies = _Replies(self)
        self.runtime.playback.bind(self.runtime.chat_turn_service, self.replies)
        self.backend = _Backend(self.runtime)
        controller = VoicePlaybackController(
            self.backend, interrupt_event=threading.Event(), observers=(self.runtime.playback,)
        )
        self.runtime.ui_playback.playback_controller = controller

        def dispatch(out: Any) -> None:
            if out.audio_path:
                controller.play_and_wait(character_name=out.name, audio_path=out.audio_path)

        self.worker = _presentation_worker(self.runtime, [])
        self.worker.ui_out_dispatcher = SimpleNamespace(dispatch=dispatch)
        config = SimpleNamespace(
            config=SimpleNamespace(characters=self.characters, system_config=SimpleNamespace(ui_language="en")),
            get_character_by_name=lambda name: next((c for c in self.characters if c.name == name), None),
        )
        capability = CharacterStateSessionCapability()
        capability.clock_ms = lambda: self.now_ms
        capability.on_llm_ready(
            SimpleNamespace(args=SimpleNamespace(history=self.history), config=config, character_names=self.cast)
        )
        capability.configure_session_runtime(
            SimpleNamespace(chat_turn_service=self.runtime.chat_turn_service, app_runtime=self.runtime)
        )
        self.capability = capability
        [self.provider] = capability.turn_context_providers()

    def restart(self) -> None:
        self.runtime.chat_turn_service.close()
        self.capability.on_shutdown()
        close_session_store(self.history)
        self.session = open_session_store(self.history)
        self.start()

    def close(self) -> None:
        self.capability.on_shutdown()
        close_session_store(self.history)

    # -- one turn -----------------------------------------------------------------------
    def begin(self) -> Turn:
        handle = self.runtime.chat_turn_service.begin_turn()
        history_turn_id = uuid4().hex
        self.provider.admit_turn(
            TurnAdmissionRequest(history_turn_id=history_turn_id, turn_id=handle.id, runtime=self.runtime)
        )
        self.runtime.playback.open_turn(handle.id, history_turn_id)
        messages: list[dict[str, Any]] = [{"role": "user", "content": "hi"}]
        self.provider.before_chat(BeforeChatContext(messages=messages, tools=None, generation_kwargs={}, stream=False))
        block = next((m["content"] for m in messages if m["role"] == "system"), "")
        turn = Turn(handle, history_turn_id, block)
        turn.user_seq = self.session.append_raw_message({"role": "user", "content": "hi"}, branch_id=self.branch).seq
        reply = {"role": "assistant", "content": "...", "_chatTurnId": history_turn_id}
        turn.reply_seq = self.session.append_raw_message(reply, branch_id=self.branch).seq
        self.replies.seqs[history_turn_id] = turn.reply_seq
        self.provider.message_added(
            MessageAddedContext(role="assistant", message=reply, messages=[], turn_seq=turn.reply_seq)
        )
        return turn

    def direct(self, turn: Turn, dialog_id: str, mood: str, intensity: float = 0.9, *, character: str = "Alice") -> None:
        """The director answers the mood question for line ``dialog_id`` of ``character`` (an id)."""
        question = self.runtime.character_state.mood_question(character)
        assert question is not None, "the director was not asked about the mood"
        _moods, sink = question
        name = next((c.name for c in self.characters if c.id == character), character)
        sink(LLMDialogMessage(name=name, text="(line)", dialog_id=dialog_id, turn_id=turn.handle.id), mood, intensity)

    def present(self, turn: Turn, dialog_id: str, clip: str, *, index: int = 0, final: bool = True) -> None:
        """Show segment ``index`` of the line and play its clip as the backend is scripted to."""
        out = PresentationMessage(
            audio_path=clip, name="Alice", text="", asset_id="0", dialog_id=dialog_id, turn_id=turn.handle.id,
            segment_index=index, is_final_segment=final,
        )
        self.runtime.playback.note_clip(clip, f"spoken {dialog_id}:{index}")
        controller = self.runtime.ui_playback.playback_controller
        controller.prepare_next()
        if self.worker._may_present(self.runtime.chat_turn_service.current_turn(), out):
            self.worker._dispatch_settled(out)

    def complete(self, turn: Turn) -> None:
        """Generation is done and the stage drained: the turn ends as completed."""
        self.runtime.chat_turn_service.mark_generation_complete(turn.handle)
        assert self.worker._finish_turn_if_drained(turn.handle)

    def generation_done(self, turn: Turn) -> None:
        """The LLM worker's ``finally`` of an interrupted turn."""
        self.runtime.chat_turn_service.mark_generation_complete(turn.handle)
        self.runtime.playback.generation_done(turn.handle.id)

    def revert_to_before(self, turn: Turn) -> None:
        """Roll the chat back to just before ``turn``'s user message, as a revert does."""
        self.session.truncate_after(turn.user_seq - 1, branch_id=self.branch)
        self.replies.reverted.add(turn.history_turn_id)
        self.runtime.chat_turn_service.invalidate_output()

    # -- reading ------------------------------------------------------------------------
    def moods(self) -> dict[str, tuple[str, float]]:
        """``{name: (mood, intensity)}`` as the next turn's request would be told."""
        turn = self.begin()
        self.complete(turn)
        return block_moods(turn.block)

    def stored(self, branch: str = "main") -> dict[str, Any]:
        return dict(CharacterStateStore(self.session).read_states(branch))


def block_moods(block: str) -> dict[str, tuple[str, float]]:
    if not block:
        return {}
    assert block.startswith(STATE_MARKER)
    entries = [json.loads(line) for line in block.splitlines() if line.startswith("{")]
    return {entry["character"]: (entry["mood"], entry["intensity"]) for entry in entries}


def pin_branch(monkeypatch: Any, stage: Stage) -> None:
    """Make the session's active branch ``stage.branch`` (the session starts again to read it)."""
    monkeypatch.setattr(SessionCharacterStates, "branch", lambda _self: stage.branch)
    stage.restart()


__all__ = ["STATE_MARKER", "Stage", "T0_MS", "Turn", "block_moods", "pin_branch"]
