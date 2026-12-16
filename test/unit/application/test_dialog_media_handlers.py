"""Unit tests for the application dialog-media handler chain."""

import threading
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from ai.llm.text_processor import TextProcessor
from application.chat.dialog_media.cg_prompt_director import CgPromptDirector
from application.chat.dialog_media.stage_cues import StageCuesPass
from config.models import Character
from sdk.exception.types import AppError
from sdk.messages import LLMDialogMessage
from application.chat.presentation.handlers.registry import DialogMediaDispatcher
from application.chat.presentation.handlers.dialog_media import (
    CharacterMediaHandler,
    BgmMediaHandler,
    CgMediaHandler,
    get_dialog_media_handlers,
)


class TestCharacterMediaHandler:
    def test_can_handle_any_message(self, mock_app_runtime):
        """CharacterMediaHandler is the catch-all — always returns True."""
        handler = CharacterMediaHandler()
        msg = LLMDialogMessage(name="TestChar", text="Hello", asset_id="0")
        assert handler.can_handle(msg) is True

    def test_none_asset_id_skips_sprite_update_and_continues_tts(
        self, mock_app_runtime
    ):
        runtime = mock_app_runtime
        runtime.tts_manager = MagicMock()
        runtime.tts_manager.generate_tts.return_value = "voice.wav"
        # The sample config leaves the stage director on; give it no model so no request leaves.
        no_director_model = StageCuesPass(adapter_factory=lambda _config: None)

        CharacterMediaHandler(stage_cues=no_director_model).handle(
            LLMDialogMessage(name="TestChar", text="Hello", asset_id=None)
        )

        runtime.tts_manager.generate_tts.assert_called_once()
        output = runtime.presentation_queue.get_nowait()
        assert output.name == "TestChar"
        assert output.text == "Hello"
        assert output.asset_id is None
        assert output.audio_path == "voice.wav"
        assert output.is_system_message is False
        assert output.effect == ""


class _DirectorLlm:
    def __init__(self, answer):
        self.answer = answer
        self.finished = threading.Event()

    def chat(self, _messages, stream=False, **_kwargs):
        try:
            return self.answer() if callable(self.answer) else self.answer
        finally:
            self.finished.set()

    def cancel(self):
        pass


def _directed_runtime(runtime):
    runtime.config.get_character_by_name.return_value = Character(
        name="TestChar",
        color="#ffffff",
        sprite_prefix="test",
        sprites=[{"path": "calm.png"}, {"path": "smile.png"}, {"path": "teary.png"}],
        emotion_tags="1: calm\n2: smiling\n3: teary eyes",
    )
    runtime.tts_manager = SimpleNamespace(tts_adapter=SimpleNamespace(supports_voice_instruction=True))
    runtime.text_processor = TextProcessor()
    generation = MagicMock()
    generation.generate.return_value = ["voice.wav"]
    return generation


class TestStageDirectorInTheHandler:
    def test_the_expression_the_director_picks_is_the_one_shown(self, mock_app_runtime):
        generation = _directed_runtime(mock_app_runtime)
        llm = _DirectorLlm('{"voice_instruct": "choked up", "motion": "sink", "sprite": "3"}')
        handler = CharacterMediaHandler(
            tts_generation_strategy=generation,
            stage_cues=StageCuesPass(adapter_factory=lambda _config: llm),
        )

        handler.handle(LLMDialogMessage(name="TestChar", text="(smiles) Sure, go ahead.", asset_id="2"))

        spoken = generation.generate.call_args.args[0]
        assert spoken.message.voice_instruct == "choked up"
        assert spoken.sprite.asset_id == "3" and spoken.sprite.path.endswith("teary.png")
        shown = mock_app_runtime.presentation_queue.get_nowait()
        assert shown.asset_id == "3" and shown.motion == "sink"
        assert shown.text == "Sure, go ahead."  # the note went to the director, not to the screen

    def test_a_timed_out_line_uses_the_written_voice_and_a_late_answer_changes_nothing(self, mock_app_runtime):
        generation = _directed_runtime(mock_app_runtime)
        release = threading.Event()
        llm = _DirectorLlm(lambda: release.wait(5) and '{"voice_instruct": "sobbing", "sprite": "3"}')
        handler = CharacterMediaHandler(
            tts_generation_strategy=generation,
            stage_cues=StageCuesPass(adapter_factory=lambda _config: llm, timeout=0.05),
        )

        handler.handle(LLMDialogMessage(name="TestChar", text="Sure, go ahead.", asset_id="2"))
        release.set()
        assert llm.finished.wait(5)

        generation.generate.assert_called_once()
        spoken = generation.generate.call_args.args[0]
        assert spoken.message.voice_instruct == "" and spoken.sprite.asset_id == "2"
        shown = mock_app_runtime.presentation_queue.get_nowait()
        assert shown.asset_id == "2" and shown.audio_path == "voice.wav"
        assert mock_app_runtime.presentation_queue.empty()


class TestSpecializedHandlers:
    def test_bgm_handler_matches_bgm(self, mock_app_runtime):
        handler = BgmMediaHandler()
        msg = LLMDialogMessage(name="BGM", text="...", asset_id="0")
        assert handler.can_handle(msg) is True

    def test_cg_handler_matches_cg(self, mock_app_runtime):
        handler = CgMediaHandler()
        msg = LLMDialogMessage(name="CG", text="...", asset_id="0")
        assert handler.can_handle(msg) is True

    def test_handler_chain_has_default_last(self):
        handlers = list(get_dialog_media_handlers())
        assert len(handlers) > 0
        assert isinstance(handlers[-1], CharacterMediaHandler)

    def test_cg_handler_emits_localized_notice_when_t2i_unavailable(self, mock_app_runtime):
        runtime = mock_app_runtime
        runtime.t2i_manager = None

        CgMediaHandler().handle(LLMDialogMessage(name="CG", text="starlit rooftop", asset_id="-1"))

        output = runtime.presentation_queue.get_nowait()
        assert output.name == "SYSTEM"
        assert output.is_system_message is True
        assert output.audio_path == ""
        assert output.text
        assert output.message_key == "chat.cg.unavailable"
        assert output.record_history is False
        runtime.ui_update_manager.hide_busy_bar.assert_called_once()

    def test_cg_handler_emits_localized_error_notice_and_redacts_secrets(self, mock_app_runtime):
        runtime = mock_app_runtime
        runtime.t2i_manager = MagicMock()
        runtime.t2i_manager.t2i.side_effect = AppError(
            "t2i_auth_failed",
            params={"provider": "OpenAI", "status": 401},
            fallback_message="OpenAI T2I authentication failed (HTTP 401).",
            http_status=502,
        )
        # The sample config leaves the stage director on: the CG is made in the background, and
        # with no director model the reply's description goes to the image model as it is.
        handler = CgMediaHandler(CgPromptDirector(adapter_factory=lambda _config: None))

        def handle_and_wait(msg: LLMDialogMessage) -> None:
            handler.handle(msg)
            assert handler.wait_idle(5)

        handle_and_wait(LLMDialogMessage(name="CG", text="starlit rooftop", asset_id="-1"))

        runtime.t2i_manager.t2i.assert_called_with(prompt="starlit rooftop", prompt_processor=None)
        output = runtime.presentation_queue.get_nowait()
        assert output.name == "SYSTEM"
        assert output.is_system_message is True
        assert output.audio_path == ""
        assert output.message_key == "chat.cg.generateFailedDetail"
        assert output.error_code == "t2i_auth_failed"
        assert output.error_params == {"provider": "OpenAI", "status": 401}
        assert output.record_history is False
        assert "OpenAI" in output.text
        assert "401" in output.text
        runtime.ui_update_manager.hide_busy_bar.assert_called_once()

        # Unstructured error never embeds raw exception details in user UI
        runtime.t2i_manager.t2i.side_effect = RuntimeError("Bearer sk-secret-value-12345")
        handle_and_wait(LLMDialogMessage(name="CG", text="starlit rooftop", asset_id="-1"))
        unstructured_output = runtime.presentation_queue.get_nowait()
        assert unstructured_output.name == "SYSTEM"
        assert unstructured_output.message_key == "chat.cg.generateFailed"
        assert unstructured_output.error_code == ""
        assert unstructured_output.record_history is False
        assert "sk-secret-value-12345" not in unstructured_output.text

        # Empty CG result also emits structured failure key without recording history
        runtime.t2i_manager.t2i.side_effect = None
        runtime.t2i_manager.t2i.return_value = ""
        handle_and_wait(LLMDialogMessage(name="CG", text="starlit rooftop", asset_id="-1"))
        empty_output = runtime.presentation_queue.get_nowait()
        assert empty_output.name == "SYSTEM"
        assert empty_output.message_key == "chat.cg.generateFailed"
        assert empty_output.record_history is False


class TestDialogMediaDispatcher:
    def test_dispatcher_requires_at_least_one_handler(self):
        with pytest.raises(ValueError, match="至少需要一个"):
            DialogMediaDispatcher([])

    def test_dispatcher_calls_first_matching_handler(self):
        handler1 = MagicMock()
        handler1.can_handle.return_value = True
        handler2 = MagicMock()
        handler2.can_handle.return_value = True

        dispatcher = DialogMediaDispatcher([handler1, handler2])
        msg = LLMDialogMessage(name="Test", text="Hi", asset_id="0")
        dispatcher.dispatch(msg)

        handler1.pre_process.assert_called_once()
        handler1.handle.assert_called_once()
        handler1.post_process.assert_called_once()
        # handler2 should NOT be called since handler1 matched first
        handler2.handle.assert_not_called()

    def test_dispatcher_skips_non_matching(self):
        handler1 = MagicMock()
        handler1.can_handle.return_value = False
        handler2 = MagicMock()
        handler2.can_handle.return_value = True

        dispatcher = DialogMediaDispatcher([handler1, handler2])
        msg = LLMDialogMessage(name="Test", text="Hi", asset_id="0")
        dispatcher.dispatch(msg)

        handler1.handle.assert_not_called()
        handler2.handle.assert_called_once()

    def test_dispatcher_raises_when_no_handler_matches(self):
        handler = MagicMock()
        handler.can_handle.return_value = False
        dispatcher = DialogMediaDispatcher([handler])
        msg = LLMDialogMessage(name="Test", text="Hi", asset_id="0")

        with pytest.raises(RuntimeError, match="无 dialog media handler 匹配"):
            dispatcher.dispatch(msg)

    def test_init_handlers_called_on_all(self):
        handler1 = MagicMock()
        handler2 = MagicMock()
        dispatcher = DialogMediaDispatcher([handler1, handler2])
        dispatcher.init_handlers()
        handler1.init.assert_called_once()
        handler2.init.assert_called_once()
