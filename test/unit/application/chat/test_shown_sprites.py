"""The sprite a character shows: noted when a line is prepared, counted once the line came on screen."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from application.chat.capabilities.character_performance import CharacterPerformanceSessionCapability
from application.chat.dialog_media.shown_sprites import ShownSprites, presented_segments_of

pytestmark = pytest.mark.unit


def _segment(dialog_id: str) -> SimpleNamespace:
    return SimpleNamespace(key=SimpleNamespace(dialog_id=dialog_id))


def _settled(turn_id: int, *presented: str, provisional: bool = False) -> SimpleNamespace:
    return SimpleNamespace(turn_id=turn_id, segments=tuple(_segment(d) for d in presented), provisional=provisional)


def _record(on_screen: dict[int, set[str]] | None = None) -> ShownSprites:
    record = ShownSprites()
    record.bind(lambda turn_id: (on_screen or {}).get(turn_id, set()))
    return record


def _turn(record: ShownSprites, turn_id: int, *sprites: str) -> None:
    for index, sprite in enumerate(sprites, start=1):
        record.note("Ruri", sprite, turn_id=turn_id, dialog_id=f"{turn_id}-{index}")


def test_the_next_line_of_a_turn_keeps_the_one_prepared_before_it() -> None:
    record = _record()
    _turn(record, 1, "03")
    assert record.previous("Ruri", turn_id=1) == "03"  # the line before comes on screen first
    assert record.previous("Ruri", turn_id=2) == ""  # it has not come on yet
    assert record.previous("Mio", turn_id=1) == ""


def test_an_interrupted_turn_keeps_the_sprite_of_the_line_cut_off_and_forgets_the_rest() -> None:
    record = _record()
    record.shown("Ruri", "01")
    _turn(record, 1, "02", "03", "04")
    record.settle(_settled(1, "1-1", "1-2"))  # cut off during the second line

    assert record.previous("Ruri", turn_id=2) == "03"


def test_a_turn_with_nothing_on_screen_leaves_the_sprite_that_was_showing() -> None:
    record = _record()
    record.shown("Ruri", "01")
    _turn(record, 1, "02", "03")
    record.settle(_settled(1))
    assert record.previous("Ruri", turn_id=2) == "01"


def test_a_turn_still_settling_counts_the_lines_that_came_on_so_far() -> None:
    record = _record({1: {"1-1"}})
    record.shown("Ruri", "01")
    _turn(record, 1, "02", "03")
    assert record.previous("Ruri", turn_id=2) == "02"
    record.settle(_settled(1, "1-1", provisional=True))  # a snapshot changes nothing
    assert record.previous("Ruri", turn_id=2) == "02"


def test_a_line_noted_after_its_turn_settled_never_counts() -> None:
    record = _record()
    _turn(record, 1, "02")
    record.settle(_settled(1, "1-1"))
    record.note("Ruri", "05", turn_id=1, dialog_id="1-9")  # a late answer of the director
    assert record.previous("Ruri", turn_id=2) == "02"


def test_without_a_playback_to_ask_a_sprite_counts_at_once() -> None:
    record = ShownSprites()
    _turn(record, 1, "02", "03")
    assert record.previous("Ruri", turn_id=2) == "03"
    bound = _record()
    bound.note("Ruri", "04")  # a line without a turn has nothing to wait for
    assert bound.previous("Ruri", turn_id=2) == "04"


def test_new_sprites_forget_what_was_noted() -> None:
    record = _record()
    record.shown("Ruri", "01")
    _turn(record, 1, "02")
    record.forget("Ruri")
    assert record.previous("Ruri", turn_id=1) == ""
    assert record.previous("Ruri", turn_id=2) == ""


def test_the_ledger_says_which_lines_came_on() -> None:
    ledger = SimpleNamespace(turn_segments=lambda turn_id: (_segment("a"), _segment("b")) if turn_id == 1 else ())
    assert presented_segments_of(SimpleNamespace(ledger=ledger))(1) == {"a", "b"}
    assert presented_segments_of(None)(1) == ()


def test_the_session_record_hears_every_settlement_until_it_closes() -> None:
    listeners: list = []

    def subscribe(callback):
        listeners.append(callback)
        return lambda: listeners.remove(callback)

    playback = SimpleNamespace(subscribe=subscribe, ledger=SimpleNamespace(turn_segments=lambda _turn_id: ()))
    runtime = SimpleNamespace(playback=playback)
    capability = CharacterPerformanceSessionCapability()
    capability.configure_session_runtime(SimpleNamespace(app_runtime=runtime))

    assert runtime.shown_sprites is capability.shown_sprites
    _turn(runtime.shown_sprites, 1, "02", "03")
    for listener in list(listeners):
        listener(_settled(1, "1-1"))
    assert runtime.shown_sprites.previous("Ruri", turn_id=2) == "02"
    capability.on_shutdown()
    assert listeners == []


class _NoDirector:
    def direct(self, _runtime, message, **_kwargs):
        return message

    def amend(self, *_args) -> None:
        return None


def test_the_handler_keeps_the_sprite_that_came_on_and_drops_a_line_given_up(mock_app_runtime) -> None:
    from unittest.mock import MagicMock

    from application.chat.dialog_media import ResolvedSpriteAsset
    from application.chat.presentation.handlers.dialog_media import CharacterMediaHandler
    from application.runtime.turn_cancel import CancelToken, cancel_scope
    from sdk.messages import LLMDialogMessage
    import threading

    mock_app_runtime.shown_sprites = _record()
    lookup, resolver = MagicMock(), MagicMock()
    resolver.candidates.return_value = ()
    handler = CharacterMediaHandler(lookup, MagicMock(), resolver, director=_NoDirector())

    def prepare(sprite: str, turn_id: int, dialog_id: str) -> str:
        resolver.resolve.return_value = ResolvedSpriteAsset(asset_id=sprite, index=int(sprite) - 1, value=object())
        message = LLMDialogMessage(name="TestChar", text="嗯。", dialog_id=dialog_id)
        message.turn_id = turn_id
        handler.prepare(message)
        return lookup.lookup.call_args.args[0].previous_asset_id

    prepare("07", 1, "1-1")
    assert prepare("08", 1, "1-2") == "07"  # the line before it comes on first
    cancelled = threading.Event()
    cancelled.set()
    with cancel_scope(CancelToken(cancelled)):
        prepare("09", 1, "1-3")  # the director answered after the turn was cancelled
    mock_app_runtime.shown_sprites.settle(_settled(1, "1-1"))  # cut off during the first line

    assert prepare("10", 2, "2-1") == "07"
