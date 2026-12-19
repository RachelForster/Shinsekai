"""After a reply is cut off, the next turn is told what of it the user did not hear, once."""

from __future__ import annotations

import json
import threading
from types import SimpleNamespace

import pytest

import ai.llm.formats  # noqa: F401 - registers the built-in dialog formats
from ai.llm.llm_manager import LLMManager
from ai.llm.template.session.playback import PLAYBACK_CONTEXT_MARKER
from application.chat.capabilities import build_default_session_capabilities
from application.chat.capabilities.pipeline import TurnContextPipeline
from application.chat.capabilities.playback import PlaybackNoteSessionCapability
from application.runtime.audio_playback_controller import VoicePlaybackController
from core.chat_history.identity import CHAT_TURN_ID, DialogIdentities
from core.chat_history.playback_marks import PLAYBACK_PENDING
from core.messaging.formats.registry import parse_dialog_content
from core.messaging.playback_ledger import ReplyLine, TurnSettlement
from core.messaging.turn_identity import SessionScope
from sdk.hooks import BeforeChatContext, PluginHookDispatcher
from test.mocks import MockLLMAdapter
from test.unit.application.test_playback_settlement import _Backend, _present, _segment
from test.unit.application.test_turn_schedule_workers import (  # noqa: F401 - autouse isolation
    Clock,
    _isolate_app_runtime,
    _presentation_worker,
    _runtime,
)

pytestmark = pytest.mark.unit


def _dialog(*speeches: str) -> str:
    return json.dumps({"dialog": [{"character_name": "Alice", "sprite": "0", "speech": s} for s in speeches]})


REPLY = _dialog("One. Two.", "Three.")
CONFIG = SimpleNamespace(config=SimpleNamespace(system_config=SimpleNamespace(ui_language="en")))


class _Session:
    """A real LLM manager and settlement coordinator, a scripted stage and the playback note."""

    def __init__(self, *responses: str) -> None:
        self.adapter = MockLLMAdapter(responses=list(responses))
        dispatcher = PluginHookDispatcher()
        self.manager = LLMManager(
            adapter=self.adapter, user_template="S", hook_dispatcher=dispatcher, tools_enabled=False,
        )
        self.runtime = _runtime(Clock(0.0))
        self.runtime.playback.bind(self.runtime.chat_turn_service, self.manager)
        self.backend = _Backend(self.runtime)
        controller = VoicePlaybackController(
            self.backend, interrupt_event=threading.Event(), observers=(self.runtime.playback,)
        )
        self.runtime.ui_playback.playback_controller = controller

        def dispatch(out) -> None:
            if out.audio_path:
                controller.play_and_wait(character_name=out.name, audio_path=out.audio_path)

        self.worker = _presentation_worker(self.runtime, [])
        self.worker.ui_out_dispatcher = SimpleNamespace(dispatch=dispatch)
        self.capability = PlaybackNoteSessionCapability()
        self.capability.on_llm_ready(SimpleNamespace(config=CONFIG, llm_manager=self.manager))
        self.capability.configure_session_runtime(
            SimpleNamespace(chat_turn_service=self.runtime.chat_turn_service, app_runtime=self.runtime)
        )
        TurnContextPipeline(self.capability.turn_context_providers()).register_dispatcher_hooks(dispatcher)

    def turn(self, text: str, history_turn_id: str):
        """One chat turn: its request goes out and its reply is stored pending playback."""
        handle = self.runtime.chat_turn_service.begin_turn()
        self.runtime.playback.open_turn(handle.id, history_turn_id)
        for path, clip in (("a.wav", "One."), ("b.wav", "Two."), ("c.wav", "Three.")):
            self.runtime.playback.note_clip(path, clip)
        self.manager.chat(
            text, stream=False, include_local_time=False, dialog_output_required=True,
            history_turn_id=history_turn_id,
            assistant_metadata={CHAT_TURN_ID: history_turn_id, PLAYBACK_PENDING: True},
        )
        return handle

    def play(self, handle, history_turn_id: str, *, external: bool = False) -> None:
        identities = DialogIdentities("" if external else history_turn_id)
        first, second = (
            identities.next(item.model_dump(by_alias=True)) or f"x{n}"
            for n, item in enumerate(parse_dialog_content(REPLY))
        )
        _present(self.runtime, self.worker, _segment(handle, first, 0, "a.wav", final=False),
                 _segment(handle, first, 1, "b.wav"), _segment(handle, second, 0, "c.wav"))

    def play_through(self, handle, history_turn_id: str, content: str) -> None:
        """Show every line of ``content`` (text only, so heard) and complete the turn."""
        identities = DialogIdentities(history_turn_id)
        ids = [identities.next(item.model_dump(by_alias=True)) for item in parse_dialog_content(content)]
        _present(self.runtime, self.worker, *(_segment(handle, dialog_id, 0, "") for dialog_id in ids))
        self.runtime.chat_turn_service.mark_generation_complete(handle)
        assert self.worker._finish_turn_if_drained(handle)

    def notes(self, request: int) -> list[str]:
        return [
            str(m["content"]) for m in self.adapter.call_history[request]["messages"]
            if m.get("role") == "system" and str(m.get("content") or "").startswith(PLAYBACK_CONTEXT_MARKER)
        ]


def test_a_cut_off_reply_is_noted_in_the_next_request_and_not_in_the_one_after():
    session = _Session(REPLY, _dialog("I was going to say: Two."), _dialog("Sure."))
    first = session.turn("hello", "h1")
    session.backend.states["b.wav"] = "stop"  # the user cuts in during the second segment
    session.play(first, "h1")
    session.runtime.playback.generation_done(first.id)

    second = session.turn("what were you going to say?", "h2")
    [note] = session.notes(1)
    assert json.loads(note.splitlines()[-1]) == {
        "said_tail": {"speaker": "Alice", "text": "One.…"},
        "unsaid": [{"speaker": "Alice", "text": "One. Two."}, {"speaker": "Alice", "text": "Three."}],
    }
    assert "One. Two." not in json.dumps(
        [m for m in session.adapter.call_history[1]["messages"] if m.get("role") == "assistant"]
    )  # the unheard lines reach the model only inside the note

    session.play_through(second, "h2", _dialog("I was going to say: Two."))
    session.turn("ok", "h3")
    assert session.notes(2) == []
    assert not any(PLAYBACK_CONTEXT_MARKER in str(m.get("content")) for m in session.manager.get_messages())


def test_a_reply_heard_in_full_leaves_no_note():
    session = _Session(REPLY, _dialog("Next."))
    first = session.turn("hello", "h1")
    session.play(first, "h1")
    session.runtime.chat_turn_service.mark_generation_complete(first)
    assert session.worker._finish_turn_if_drained(first)

    session.turn("and?", "h2")
    assert session.notes(1) == []


def test_a_novel_theater_turn_leaves_no_note():
    session = _Session(_dialog("Next."))
    beat = session.runtime.chat_turn_service.begin_turn()  # opened by the theater, not the LLM worker
    session.backend.states["b.wav"] = "stop"
    session.play(beat, "", external=True)
    session.runtime.playback.generation_done(beat.id)
    assert session.runtime.playback.settlement(beat.id).origin == "external"

    session.turn("and?", "h2")
    assert session.notes(0) == []


def test_a_revert_since_the_reply_began_drops_the_note():
    session = _Session(REPLY, _dialog("Next."))
    first = session.turn("hello", "h1")
    session.backend.states["b.wav"] = "stop"
    session.play(first, "h1")
    session.runtime.playback.generation_done(first.id)

    session.runtime.chat_turn_service.invalidate_output()  # revert, reroll or clear
    session.turn("hello again", "h2")
    assert session.notes(1) == []


def _settlement(**overrides) -> TurnSettlement:
    values = {
        "session": SessionScope("", "main", 0), "turn_id": 1, "history_turn_id": "h1", "outcome": "interrupted",
        "said_content": "x", "said_tail": ReplyLine("Alice", "One.…"), "unsaid_lines": (ReplyLine("Alice", "Two."),),
        **overrides,
    }
    return TurnSettlement(**values)


def _provider():
    capability = PlaybackNoteSessionCapability()
    capability.on_llm_ready(SimpleNamespace(config=CONFIG, llm_manager=SimpleNamespace()))
    [provider] = capability.turn_context_providers()
    return provider


def _blocks(provider, messages: list[dict]) -> list[str]:
    provider.before_chat(BeforeChatContext(messages=messages, tools=None, generation_kwargs={}, stream=False))
    return [m["content"] for m in messages if str(m.get("content") or "").startswith(PLAYBACK_CONTEXT_MARKER)]


@pytest.mark.parametrize(
    "overrides",
    [{"origin": "external"}, {"unsaid_lines": (), "said_tail": None}, {"said_content": None}],
    ids=["external", "all-heard", "reply-gone"],
)
def test_only_a_chat_settlement_with_unheard_lines_leaves_a_note(overrides):
    provider = _provider()
    provider.settled(_settlement(**overrides))
    assert _blocks(provider, [{"role": "user", "content": "hi"}]) == []


def test_the_note_stays_one_block_until_a_later_reply_settles():
    provider = _provider()
    provider.settled(_settlement())
    messages = [{"role": "system", "content": f"{PLAYBACK_CONTEXT_MARKER}\nstale"}, {"role": "user", "content": "hi"}]
    assert len(_blocks(provider, messages)) == 1
    assert len(_blocks(provider, messages)) == 1 and len(messages) == 2  # a tool round: stripped, added again

    provider.settled(_settlement(turn_id=2, said_content=None, unsaid_lines=()))  # expired before any reply
    assert len(_blocks(provider, messages)) == 1
    provider.settled(_settlement(turn_id=3, said_content="", provisional=True, unsaid_lines=()))  # next reply
    assert _blocks(provider, messages) == [] and messages == [{"role": "user", "content": "hi"}]


def test_the_latest_settlement_of_the_reply_sets_its_note():
    provider = _provider()
    provider.settled(_settlement(provisional=True))  # snapshot of a reply the user cut in on
    [snapshot] = _blocks(provider, [{"role": "user", "content": "hi"}])
    assert json.loads(snapshot.splitlines()[-1])["unsaid"] == [{"speaker": "Alice", "text": "Two."}]

    provider.settled(_settlement(unsaid_lines=(ReplyLine("Alice", "Three."),)))  # its final settlement
    [final] = _blocks(provider, [{"role": "user", "content": "hi"}])
    assert json.loads(final.splitlines()[-1])["unsaid"] == [{"speaker": "Alice", "text": "Three."}]
    provider.settled(_settlement(unsaid_lines=(), said_tail=None))  # heard in the end after all
    assert _blocks(provider, [{"role": "user", "content": "hi"}]) == []


def test_a_settlement_older_than_a_later_reply_leaves_no_note():
    provider = _provider()
    provider.settled(_settlement(turn_id=2, history_turn_id="h2", unsaid_lines=()))
    provider.settled(_settlement(turn_id=1))  # a superseded turn settled after the next reply did
    assert _blocks(provider, [{"role": "user", "content": "hi"}]) == []

    provider.settled(_settlement(
        turn_id=3, history_turn_id="h3", provisional=True, unsaid_lines=(ReplyLine("Alice", "Four."),),
    ))
    provider.settled(_settlement(turn_id=2, history_turn_id="h2"))  # an older final: the newer note stays
    [note] = _blocks(provider, [{"role": "user", "content": "hi"}])
    assert json.loads(note.splitlines()[-1])["unsaid"] == [{"speaker": "Alice", "text": "Four."}]


def test_the_note_is_part_of_every_chat_session():
    capabilities = build_default_session_capabilities()
    assert any(isinstance(c, PlaybackNoteSessionCapability) for c in capabilities.capabilities())
