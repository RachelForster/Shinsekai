"""CG items: made while the following lines play when the director is on, exactly as before when off."""

from __future__ import annotations

import json
import threading
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from application.chat.dialog_media.cg_prompt_director import CgPromptDirector
from application.chat.dialog_media.stage_cues import StageCuesPass
from application.chat.presentation.handlers.cg_media import CgMediaHandler
from application.chat.presentation.handlers.dialog_media import CharacterMediaHandler
from application.chat.presentation.handlers.registry import DialogMediaDispatcher
from config.models import Character
from sdk.messages import LLMDialogMessage

pytestmark = pytest.mark.unit

SCENE = "Ruri leans on the rooftop railing under the fireworks."


class _Llm:
    def __init__(self, answer):
        self.answer = answer
        self.requests: list[list[dict]] = []

    def chat(self, messages, stream=False, **_kwargs):
        self.requests.append(messages)
        return self.answer() if callable(self.answer) else self.answer

    def cancel(self):
        pass


class _BlockingT2i:
    """``t2i`` waits until released, so the test can act while the picture is being made."""

    def __init__(self, path: str = "cg.png"):
        self.path = path
        self.started = threading.Event()
        self.release = threading.Event()
        self.prompts: list[str] = []

    def t2i(self, prompt, prompt_processor=None):
        self.prompts.append(prompt)
        self.started.set()
        assert self.release.wait(5)
        return self.path


def _director(llm=None, **kwargs) -> CgPromptDirector:
    factory = MagicMock(side_effect=lambda _config: llm)
    director = CgPromptDirector(adapter_factory=factory, **kwargs)
    director.factory = factory  # type: ignore[attr-defined]
    return director


def _switch(runtime, enabled: bool) -> None:
    api = runtime.config.config.api_config
    runtime.config.config.api_config = api.model_copy(update={"stage_director_enabled": enabled})


def _drain(queue) -> list:
    items = []
    while not queue.empty():
        items.append(queue.get_nowait())
    return items


def _cg(text: str = SCENE, **fields) -> LLMDialogMessage:
    return LLMDialogMessage(name="CG", text=text, asset_id="-1", **fields)


def test_director_off_draws_the_reply_text_and_waits_as_before(mock_app_runtime):
    _switch(mock_app_runtime, False)
    mock_app_runtime.t2i_manager = MagicMock()
    mock_app_runtime.t2i_manager.t2i.return_value = "cg.png"
    director = _director(_Llm('{"prompt": "never asked"}'))

    CgMediaHandler(director).handle(_cg("highres, masterpiece, 1girl, rooftop"))

    mock_app_runtime.t2i_manager.t2i.assert_called_once_with(
        prompt="highres, masterpiece, 1girl, rooftop", prompt_processor=None
    )
    shown = mock_app_runtime.presentation_queue.get_nowait()  # already there: the handler waited
    assert (shown.name, shown.text, shown.audio_path) == ("CG", "highres, masterpiece, 1girl, rooftop", "cg.png")
    assert shown.is_system_message is True
    director.factory.assert_not_called()
    mock_app_runtime.ui_update_manager.post_busy_bar.assert_called_once()
    mock_app_runtime.ui_update_manager.hide_busy_bar.assert_called_once()


def test_a_novel_theater_cg_keeps_the_old_path_with_the_director_on(mock_app_runtime):
    mock_app_runtime.t2i_manager = MagicMock()
    mock_app_runtime.t2i_manager.t2i.return_value = "cg.png"
    director = _director(_Llm('{"prompt": "never asked"}'))

    CgMediaHandler(director).handle(_cg("highres, 1girl, library").as_scripted())

    mock_app_runtime.t2i_manager.t2i.assert_called_once_with(prompt="highres, 1girl, library", prompt_processor=None)
    assert mock_app_runtime.presentation_queue.get_nowait().audio_path == "cg.png"
    director.factory.assert_not_called()


def test_with_the_director_on_the_following_lines_play_while_the_picture_is_made(mock_app_runtime):
    t2i = _BlockingT2i()
    mock_app_runtime.t2i_manager = t2i
    mock_app_runtime.tts_manager = MagicMock()
    mock_app_runtime.tts_manager.generate_tts.return_value = "voice.wav"
    cg_handler = CgMediaHandler(_director(None))
    dispatcher = DialogMediaDispatcher(
        [cg_handler, CharacterMediaHandler(stage_cues=StageCuesPass(adapter_factory=lambda _config: None))]
    )

    dispatcher.dispatch(_cg())
    assert t2i.started.wait(5)
    dispatcher.dispatch(LLMDialogMessage(name="TestChar", text="Look up!", asset_id="0"))

    line = mock_app_runtime.presentation_queue.get_nowait()
    assert (line.name, line.audio_path) == ("TestChar", "voice.wav")
    assert mock_app_runtime.presentation_queue.empty()  # the picture is not there yet
    t2i.release.set()
    assert cg_handler.wait_idle(5)
    shown = _drain(mock_app_runtime.presentation_queue)
    assert [(item.name, item.text, item.audio_path) for item in shown] == [("CG", SCENE, "cg.png")]
    assert t2i.prompts == [SCENE]  # no director model: the description is drawn as it is


def test_the_director_writes_the_prompt_from_the_description_setting_and_outfit(mock_app_runtime):
    mock_app_runtime.t2i_manager = MagicMock()
    mock_app_runtime.t2i_manager.t2i.return_value = "cg.png"
    mock_app_runtime.config.get_character_by_name.side_effect = lambda name: Character(
        name=name,
        color="#fff",
        sprite_prefix="r",
        sprites=[{"path": "a.png", "group": "casual"}, {"path": "b.png", "group": "yukata"}],
        sprite_groups=["casual", "yukata"],
        character_setting="Silver hair in a low ponytail, red eyes, small.",
    )
    mock_app_runtime.outfit_controller = SimpleNamespace(
        character_names=("Ruri",), active_group_for=lambda _character: "yukata"
    )
    llm = _Llm('{"prompt": "highres, masterpiece, 1girl, Ruri, silver hair, red eyes, yukata, fireworks"}')
    handler = CgMediaHandler(_director(llm))

    handler.handle(_cg())
    assert handler.wait_idle(5)

    mock_app_runtime.t2i_manager.t2i.assert_called_once_with(
        prompt="highres, masterpiece, 1girl, Ruri, silver hair, red eyes, yukata, fireworks", prompt_processor=None
    )
    shown = mock_app_runtime.presentation_queue.get_nowait()
    assert (shown.name, shown.text, shown.audio_path) == ("CG", SCENE, "cg.png")
    system, user = (message["content"] for message in llm.requests[0])
    assert system.startswith("You write the prompt for a text-to-image model")
    assert SCENE in user
    cast = json.loads(next(line for line in user.splitlines() if line.startswith('{"name"')))
    assert cast == {"name": "Ruri", "setting": "Silver hair in a low ponytail, red eyes, small.", "outfit": "yukata"}


@pytest.mark.parametrize(
    "answer",
    [
        "not json at all",
        '{"prompt": ""}',
        '{"image": "wrong key"}',
        lambda: (_ for _ in ()).throw(RuntimeError("provider down")),
    ],
)
def test_a_failed_director_answer_draws_the_description(mock_app_runtime, answer):
    mock_app_runtime.t2i_manager = MagicMock()
    mock_app_runtime.t2i_manager.t2i.return_value = "cg.png"
    handler = CgMediaHandler(_director(_Llm(answer)))

    handler.handle(_cg())
    assert handler.wait_idle(5)

    mock_app_runtime.t2i_manager.t2i.assert_called_once_with(prompt=SCENE, prompt_processor=None)
    assert mock_app_runtime.presentation_queue.get_nowait().audio_path == "cg.png"


def test_a_slow_director_times_out_and_draws_the_description(mock_app_runtime):
    mock_app_runtime.t2i_manager = MagicMock()
    mock_app_runtime.t2i_manager.t2i.return_value = "cg.png"
    release = threading.Event()
    handler = CgMediaHandler(_director(_Llm(lambda: release.wait(5) and '{"prompt": "late"}'), timeout=0.05))

    handler.handle(_cg())
    assert handler.wait_idle(5)
    release.set()

    mock_app_runtime.t2i_manager.t2i.assert_called_once_with(prompt=SCENE, prompt_processor=None)


@pytest.mark.parametrize("ending", ["interrupted", "newer_turn"])
def test_a_picture_that_arrives_after_its_turn_is_still_shown(mock_app_runtime, ending):
    t2i = _BlockingT2i()
    mock_app_runtime.t2i_manager = t2i
    service = mock_app_runtime.chat_turn_service
    turn = service.begin_turn()
    handler = CgMediaHandler(_director(None))

    handler.handle(_cg(turn_id=turn.id))
    assert t2i.started.wait(5)
    if ending == "interrupted":
        service.interrupt()
    else:
        service.mark_generation_complete(turn)
        service.mark_idle(turn)
        service.begin_turn()
    t2i.release.set()
    assert handler.wait_idle(5)

    assert not mock_app_runtime.presentation_queue.empty()


def test_a_picture_whose_turn_the_scheduler_discarded_is_dropped(mock_app_runtime):
    t2i = _BlockingT2i()
    mock_app_runtime.t2i_manager = t2i
    turn = mock_app_runtime.chat_turn_service.begin_turn()
    handler = CgMediaHandler(_director(None))

    handler.handle(_cg(turn_id=turn.id))
    assert t2i.started.wait(5)
    turn.discarded.set()
    t2i.release.set()
    assert handler.wait_idle(5)

    assert mock_app_runtime.presentation_queue.empty()


def test_a_cg_from_an_older_turn_is_still_drawn(mock_app_runtime):
    mock_app_runtime.t2i_manager = MagicMock()
    mock_app_runtime.t2i_manager.t2i.return_value = "cg.png"
    older = mock_app_runtime.chat_turn_service.begin_turn()
    mock_app_runtime.chat_turn_service.begin_turn()
    handler = CgMediaHandler(_director(None))

    handler.handle(_cg(turn_id=older.id))
    assert handler.wait_idle(5)

    mock_app_runtime.t2i_manager.t2i.assert_called_once()
    assert not mock_app_runtime.presentation_queue.empty()


def test_one_picture_at_a_time_and_a_newer_cg_replaces_one_still_waiting(mock_app_runtime):
    t2i = _BlockingT2i()
    mock_app_runtime.t2i_manager = t2i
    handler = CgMediaHandler(_director(None))

    handler.handle(_cg("first"))
    assert t2i.started.wait(5)
    handler.handle(_cg("second"))
    handler.handle(_cg("third"))
    assert t2i.prompts == ["first"]
    t2i.release.set()
    assert handler.wait_idle(5)

    assert t2i.prompts == ["first", "third"]
    assert [item.text for item in _drain(mock_app_runtime.presentation_queue)] == ["first", "third"]
