"""Unit tests for framework-neutral presentation handlers."""

from types import SimpleNamespace
import pytest
from unittest.mock import MagicMock, patch

from sdk.messages import PresentationMessage
from application.chat.presentation.handlers.presentation import (
    ChainOfThoughtUiHandler,
    OptionsUiHandler,
    NumericUiHandler,
    SceneUiHandler,
    BgmUiHandler,
    CgUiHandler,
    SystemMiscUiHandler,
    CharacterDialogUiHandler,
    get_ui_output_handlers,
)


def _presentation_message(name, text="", audio_path="", is_system=True, asset_id="-1"):
    return PresentationMessage(
        audio_path=audio_path,
        name=name,
        text=text,
        asset_id=asset_id,
        is_system_message=is_system,
    )


class TestChainOfThoughtUiHandler:
    def test_matches_cot_system(self):
        h = ChainOfThoughtUiHandler()
        assert h.can_handle(_presentation_message("COT", is_system=True)) is True
        assert h.can_handle(_presentation_message("思维链", is_system=True)) is True

    def test_rejects_non_system(self):
        h = ChainOfThoughtUiHandler()
        assert h.can_handle(_presentation_message("COT", is_system=False)) is False

    def test_rejects_non_cot(self):
        h = ChainOfThoughtUiHandler()
        assert h.can_handle(_presentation_message("NARR", is_system=True)) is False


class TestOptionsUiHandler:
    def test_matches_choice_system(self):
        h = OptionsUiHandler()
        assert h.can_handle(_presentation_message("CHOICE", is_system=True)) is True
        assert h.can_handle(_presentation_message("选项", is_system=True)) is True

    def test_rejects_non_system(self):
        h = OptionsUiHandler()
        assert h.can_handle(_presentation_message("CHOICE", is_system=False)) is False
        assert h.can_handle(_presentation_message("选项", is_system=False)) is False

    def test_rejects_non_choice(self):
        h = OptionsUiHandler()
        assert h.can_handle(_presentation_message("NARR", is_system=True)) is False


class TestNumericUiHandler:
    def test_matches_stat_system(self):
        h = NumericUiHandler()
        assert h.can_handle(_presentation_message("STAT", is_system=True)) is True
        assert h.can_handle(_presentation_message("数值", is_system=True)) is True

    def test_rejects_non_system(self):
        h = NumericUiHandler()
        assert h.can_handle(_presentation_message("STAT", is_system=False)) is False

    def test_rejects_non_stat(self):
        h = NumericUiHandler()
        assert h.can_handle(_presentation_message("SCENE", is_system=True)) is False


class TestSceneUiHandler:
    def test_matches_scene_system(self):
        h = SceneUiHandler()
        assert h.can_handle(_presentation_message("SCENE", is_system=True)) is True
        assert h.can_handle(_presentation_message("场景", is_system=True)) is True

    def test_rejects_non_system(self):
        h = SceneUiHandler()
        assert h.can_handle(_presentation_message("SCENE", is_system=False)) is False

    def test_rejects_non_scene(self):
        h = SceneUiHandler()
        assert h.can_handle(_presentation_message("BGM", is_system=True)) is False


class TestBgmUiHandler:
    def test_matches_bgm_system(self):
        h = BgmUiHandler()
        assert h.can_handle(_presentation_message("bgm", is_system=True)) is True
        assert h.can_handle(_presentation_message("BGM", is_system=True)) is True

    def test_rejects_non_system(self):
        h = BgmUiHandler()
        assert h.can_handle(_presentation_message("bgm", is_system=False)) is False

    def test_rejects_non_bgm(self):
        h = BgmUiHandler()
        assert h.can_handle(_presentation_message("CG", is_system=True)) is False


class TestCgUiHandler:
    def test_matches_cg_system(self):
        h = CgUiHandler()
        assert h.can_handle(_presentation_message("CG", is_system=True)) is True
        assert h.can_handle(_presentation_message("cg", is_system=True)) is True

    def test_rejects_non_system(self):
        h = CgUiHandler()
        assert h.can_handle(_presentation_message("CG", is_system=False)) is False

    def test_rejects_non_cg(self):
        h = CgUiHandler()
        assert h.can_handle(_presentation_message("bgm", is_system=True)) is False


class TestSystemMiscUiHandler:
    def test_matches_narr_system(self):
        h = SystemMiscUiHandler()
        assert h.can_handle(_presentation_message("NARR", is_system=True)) is True
        assert h.can_handle(_presentation_message("旁白", is_system=True)) is True

    def test_rejects_non_system(self):
        h = SystemMiscUiHandler()
        assert h.can_handle(_presentation_message("NARR", is_system=False)) is False

    def test_skips_system_ui_skip_members(self):
        h = SystemMiscUiHandler()
        # SYSTEM_UI_SKIP uses raw alias strings (mostly lowercase codes);
        # BgmUiHandler catches bgm before SystemMisc in the dispatcher chain.
        for name in ("COT", "思维链", "CHOICE", "选项", "STAT", "数值", "SCENE", "场景", "bgm", "cg", "CG"):
            assert h.can_handle(_presentation_message(name, is_system=True)) is False, f"Should skip {name}"

    def test_matches_unknown_system_names(self):
        h = SystemMiscUiHandler()
        assert h.can_handle(_presentation_message("SomeSystemThing", is_system=True)) is True


class TestCharacterDialogUiHandler:
    def test_matches_non_system_messages(self):
        h = CharacterDialogUiHandler()
        assert h.can_handle(_presentation_message("Alice", is_system=False)) is True
        assert h.can_handle(_presentation_message("Bob", is_system=False)) is True

    def test_rejects_system_messages(self):
        h = CharacterDialogUiHandler()
        assert h.can_handle(_presentation_message("Alice", is_system=True)) is False
        assert h.can_handle(_presentation_message("NARR", is_system=True)) is False

    def test_empty_speech_still_triggers_its_effect(self):
        ui = MagicMock()
        controller = MagicMock()
        playback = SimpleNamespace(
            task_done_requested=SimpleNamespace(
                is_set=lambda: False,
                wait=lambda timeout=None: False,
            ),
            playback_controller=controller,
        )
        runtime = SimpleNamespace(ui_update_manager=ui, ui_playback=playback)
        out = PresentationMessage(
            audio_path="",
            name="Alice",
            text="",
            asset_id="1",
            effect="狼的印记",
            is_system_message=False,
        )

        with patch(
            "application.chat.presentation.handlers.presentation.get_app_runtime",
            return_value=runtime,
        ), patch(
            "application.chat.presentation.handlers.presentation.get_character_by_name",
            return_value=None,
        ):
            CharacterDialogUiHandler().handle(out)

        ui.resolve_effect.assert_called_once_with(
            effect="狼的印记",
            args={"character_name": "Alice"},
            after_dialog=False,
        )
        ui.update_dialog.assert_not_called()

    def test_delegates_blocking_playback_to_shared_controller(self, tmp_path):
        audio_path = tmp_path / "alice.wav"
        audio_path.write_bytes(b"wav")

        ui = MagicMock()
        controller = MagicMock()

        def play_and_wait(**kwargs):
            kwargs["on_started"]()
            return SimpleNamespace(error="")

        controller.play_and_wait.side_effect = play_and_wait
        playback = SimpleNamespace(
            task_done_requested=SimpleNamespace(
                is_set=lambda: False,
                wait=lambda timeout=None: False,
            ),
            dialog_channel=MagicMock(),
            current_audio_path=None,
            playback_controller=controller,
        )
        runtime = SimpleNamespace(ui_update_manager=ui, ui_playback=playback)

        class _Character:
            color = "#abcdef"
            speech_volume = 0.8

        handler = CharacterDialogUiHandler()
        out = PresentationMessage(
            audio_path=audio_path.as_posix(),
            name="Alice",
            text="Hello",
            asset_id="1",
            is_system_message=False,
            is_final_segment=True,
        )

        with patch(
            "application.chat.presentation.handlers.presentation.get_app_runtime",
            return_value=runtime,
        ), patch(
            "application.chat.presentation.handlers.presentation.get_character_by_name",
            return_value=_Character(),
        ), patch(
            "application.chat.presentation.handlers.presentation.get_asr_log",
            return_value=MagicMock(),
        ), patch(
            "sdk.logging.timing.tracker.stop_cross", return_value=None
        ):
            handler.handle(out)

        ui.hide_busy_bar.assert_called_once_with()
        ui.post_pause_asr.assert_called_once_with()
        ui.post_llm_reply_finished.assert_not_called()
        controller.play_and_wait.assert_called_once()
        playback_call = controller.play_and_wait.call_args.kwargs
        assert playback_call["character_name"] == "Alice"
        assert playback_call["audio_path"] == audio_path.as_posix()
        assert playback_call["volume"] == 0.8
        assert playback_call["minimum_duration_seconds"] == pytest.approx(0.625)

    @pytest.mark.parametrize("has_audio", [True, False])
    def test_react_runtime_preserves_dialog_identity_with_or_without_audio(self, tmp_path, has_audio):
        audio_path = tmp_path / "alice.wav"
        audio_path.write_bytes(b"wav")

        ui = MagicMock()
        ui.audio_playback_owner = "frontend"
        controller = MagicMock()

        def play_and_wait(**kwargs):
            kwargs["on_started"]()
            return SimpleNamespace(error="")

        controller.play_and_wait.side_effect = play_and_wait
        playback = SimpleNamespace(
            task_done_requested=SimpleNamespace(
                is_set=lambda: False,
                wait=lambda timeout=None: False,
            ),
            dialog_channel=None,
            current_audio_path=None,
            playback_controller=controller,
        )
        runtime = SimpleNamespace(ui_update_manager=ui, ui_playback=playback)

        class _Character:
            color = "#abcdef"
            speech_volume = 0.8

        handler = CharacterDialogUiHandler()
        out = PresentationMessage(
            audio_path=audio_path.as_posix() if has_audio else "",
            dialog_id="a" * 64,
            name="Alice",
            text="Hello",
            asset_id="1",
            is_system_message=False,
            is_final_segment=True,
        )

        with patch(
            "application.chat.presentation.handlers.presentation.get_app_runtime",
            return_value=runtime,
        ), patch(
            "application.chat.presentation.handlers.presentation.get_character_by_name",
            return_value=_Character(),
        ), patch(
            "application.chat.presentation.handlers.presentation.get_asr_log",
            return_value=MagicMock(),
        ), patch("sdk.logging.timing.tracker.stop_cross", return_value=None):
            handler.handle(out)

        ui.update_dialog.assert_called_once_with("Alice", "Hello", "#abcdef", is_system=False, dialog_id="a" * 64)
        if has_audio:
            ui.post_pause_asr.assert_called_once_with()
            controller.play_and_wait.assert_called_once()
        else:
            ui.post_pause_asr.assert_not_called()
            controller.play_and_wait.assert_not_called()


class TestHandlerChainAssembly:
    def test_get_ui_output_handlers_returns_all_eight(self):
        handlers = list(get_ui_output_handlers())
        assert len(handlers) == 8

    def test_specialized_handlers_before_generic(self):
        """Specialized handlers must come before catch-all handlers (SystemMisc, CharacterDialog)."""
        handlers = list(get_ui_output_handlers())
        # Check that no catch-all appears before specialized ones
        types = [type(h) for h in handlers]
        misc_idx = types.index(SystemMiscUiHandler)
        char_idx = types.index(CharacterDialogUiHandler)
        # OptionsUiHandler (specialized) should be before SystemMiscUiHandler (generic)
        opt_idx = types.index(OptionsUiHandler)
        assert opt_idx < misc_idx
        assert opt_idx < char_idx

    def test_character_dialog_handler_is_last(self):
        handlers = list(get_ui_output_handlers())
        assert isinstance(handlers[-1], CharacterDialogUiHandler)

    def test_plugin_ui_handler_failure_falls_through_and_replay_skips_plugin(self):
        from application.chat.presentation.handlers.registry import UiOutputMessageDispatcher
        from application.chat.presentation.replay import ReplayPresentationMessage
        from sdk.handlers import UIOutputMessageHandler

        seen: list[str] = []

        class _BrokenPluginHandler(UIOutputMessageHandler):
            def can_handle(self, out: PresentationMessage) -> bool:
                seen.append("plugin_can_handle")
                return True

            def handle(self, out: PresentationMessage) -> None:
                raise ModuleNotFoundError("No module named 'core.handlers.ui_message_handler'")

        class _BuiltinFallbackHandler(UIOutputMessageHandler):
            def can_handle(self, out: PresentationMessage) -> bool:
                seen.append("builtin_can_handle")
                return True

            def handle(self, out: PresentationMessage) -> None:
                seen.append(f"builtin_handle:{out.name}:{out.text}")

        dispatcher = UiOutputMessageDispatcher(
            [_BrokenPluginHandler(), _BuiltinFallbackHandler()],
            live_only=1,
        )
        dispatcher.dispatch(
            PresentationMessage(audio_path="", name="NARR", text="Hello", is_system_message=True)
        )
        assert seen == ["plugin_can_handle", "builtin_can_handle", "builtin_handle:NARR:Hello"]

        seen.clear()
        dispatcher.dispatch(
            ReplayPresentationMessage(
                replay_id="r1",
                epoch=1,
                index=0,
                audio_path="",
                name="Alice",
                text="Hi",
                is_system_message=False,
            )
        )
        assert seen == ["builtin_can_handle", "builtin_handle:Alice:Hi"]


def test_system_misc_handler_streams_structured_i18n_fields_without_polluting_history():
    from application.chat.presentation.handlers.presentation import SystemMiscUiHandler
    from application.chat.presentation.updates import StreamingUIUpdateManager
    from application.media.resource_urls import UnconfiguredResourceUrls

    events: list[dict] = []
    history: list[str] = []
    sink = SimpleNamespace(emit=events.append)
    presenter = StreamingUIUpdateManager(
        sink=sink,
        chat_history=history,
        resource_urls=UnconfiguredResourceUrls(),
    )
    playback = SimpleNamespace(
        task_done_requested=SimpleNamespace(is_set=lambda: True, wait=lambda timeout=None: True)
    )
    runtime = SimpleNamespace(ui_update_manager=presenter, ui_playback=playback)
    out = PresentationMessage(
        audio_path="",
        name="SYSTEM",
        text="Failed to generate CG: OpenAI T2I authentication failed (HTTP 401).",
        asset_id="-1",
        is_system_message=True,
        message_key="chat.cg.generateFailedDetail",
        error_code="t2i_auth_failed",
        error_params={"provider": "OpenAI", "status": 401},
        record_history=False,
    )

    with patch(
        "application.chat.presentation.handlers.presentation.get_app_runtime",
        return_value=runtime,
    ):
        SystemMiscUiHandler().handle(out)

    assert history == []
    dialog_events = [event for event in events if event.get("type") == "dialog.end"]
    assert len(dialog_events) == 1
    assert dialog_events[0]["messageKey"] == "chat.cg.generateFailedDetail"
    assert dialog_events[0]["errorCode"] == "t2i_auth_failed"
    assert dialog_events[0]["errorParams"] == {"provider": "OpenAI", "status": 401}
    assert all(event.get("type") != "history.replace" for event in events)
