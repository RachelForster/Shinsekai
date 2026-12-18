"""Strategies for synthesizing or retrieving character speech audio."""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Iterable, Iterator
from pathlib import Path

from ai.tts.model_session import tts_model_session
from ai.tts.voice_tags import split_tts_sentences_preserving_tags
from application.runtime.turn_cancel import current_cancel_token
from sdk.host.voice_tags import extract_leading_voice_tone_tag
from sdk.logging import get_logger
from .models import TtsGenerationRequest
from .tts_plan import (
    build_character_model_payload,
    execute_tts_plan,
    plan_character_tts,
)
from .voice_routing import is_remote_gpt_sovits

logger = get_logger(__name__)


class TtsGenerationStrategy(ABC):
    """Resolve the audio paths for one character dialog message."""

    @abstractmethod
    def generate(self, request: TtsGenerationRequest) -> Iterable[str]:
        """Return audio paths in playback order."""


class DefaultTtsGenerationStrategy(TtsGenerationStrategy):
    """Use configured fixed audio when available, otherwise synthesize speech."""

    def generate(self, request: TtsGenerationRequest) -> Iterator[str]:
        manager = request.runtime.tts_manager
        adapter = getattr(manager, "tts_adapter", None)
        if adapter is None:
            yield from self._generate(request)
            return
        config = getattr(request.runtime, "config", None)
        api = getattr(getattr(config, "config", None), "api_config", None)
        endpoint = str(getattr(api, "gpt_sovits_url", "") or "")
        get_config = getattr(config, "get_gpt_sovits_config", None)
        if callable(get_config):
            endpoint = str(get_config()[0])
        with tts_model_session(adapter, endpoint):
            yield from self._generate(request)

    def _generate(self, request: TtsGenerationRequest) -> Iterator[str]:
        manager = request.runtime.tts_manager
        if manager is None:
            audio_path = self._fallback_audio_path(request)
            self._note_clip(request, audio_path, self._recorded_text(request))
            yield audio_path
            return

        sprite = request.sprite
        if not (sprite.voice_type == "preset" and sprite.voice_path) and not (
            str(request.message.text or "").strip()
            or str(request.message.translate or "").strip()
        ):
            yield ""
            return

        character = request.character
        if sprite.voice_type == "preset" and sprite.voice_path:
            manager.switch_model(
                build_character_model_payload(
                    character,
                    request.character_name,
                    path_resolver=self._absolute,
                )
            )
            audio_path = self._absolute(sprite.voice_path)
            self._note_clip(request, audio_path, self._recorded_text(request))
            yield audio_path
            return

        speech_text, text_processor = self._speech_input(request)
        default_ref_audio = self._absolute(character.refer_audio_path)
        default_prompt_text = character.prompt_text
        default_prompt_lang = character.prompt_lang
        if self._can_use_sprite_reference(request):
            default_ref_audio = self._absolute(sprite.voice_path)
            default_prompt_text = sprite.voice_text

        fallback_tag = (
            extract_leading_voice_tone_tag(request.message.text or "")
            if request.message.translate
            else None
        )
        plan = plan_character_tts(
            character=character,
            character_name=request.character_name,
            speech_text=speech_text,
            path_resolver=self._absolute,
            is_remote=self._is_remote_gpt_sovits(request),
            default_ref_audio=default_ref_audio,
            default_prompt_text=default_prompt_text,
            default_prompt_lang=default_prompt_lang,
            voice_instruct=str(getattr(request.message, "voice_instruct", "") or "").strip(),
            fallback_leading_tag=fallback_tag,
            remove_parentheses=(
                text_processor.remove_parentheses if text_processor else None
            ),
            split_sentences=lambda chunk: self._sentences(request, chunk),
        )
        if not plan.segments:
            manager.switch_model(plan.model_switch_payload)
            yield ""
            return

        cancelled = request.cancelled or current_cancel_token().is_set
        segment_paths = execute_tts_plan(
            plan,
            manager=manager,
            manage_session=False,
            text_processor=text_processor,
            pass_text_processor=True,
            cancelled=cancelled,
        )
        if len(plan.segments) <= 1:
            audio_path = next(segment_paths, "")
            if not audio_path and not cancelled():
                self._report_failure(request)
            self._note_clip(request, audio_path, plan.segments[0].text)
            yield audio_path
            return
        # A clip that failed is marked and skipped; the rest of the line is still voiced.
        reported = False
        for segment, audio_path in zip(plan.segments, segment_paths):
            if not self._is_audio_file(audio_path):
                if not reported and not cancelled():
                    self._report_failure(request)
                    reported = True
                yield ""
                continue
            self._note_clip(request, audio_path, segment.text)
            yield audio_path

    @staticmethod
    def _note_clip(request: TtsGenerationRequest, audio_path: str, text: str) -> None:
        """Tell the playback ledger which text this clip says (a partial line quotes only these)."""
        note = getattr(getattr(request.runtime, "playback", None), "note_clip", None)
        if audio_path and callable(note):
            note(audio_path, text)

    @staticmethod
    def _recorded_text(request: TtsGenerationRequest) -> str:
        """What a fixed recording says: its own line for a preset (as the stage shows), else the message."""
        sprite = request.sprite
        if sprite.voice_type == "preset" and sprite.voice_path and sprite.voice_text:
            return sprite.voice_text
        return str(request.message.text or "")

    @staticmethod
    def _report_failure(request: TtsGenerationRequest) -> None:
        if request.on_failed is None:
            return
        try:
            request.on_failed()
        except Exception:  # noqa: BLE001 - a failed notice must not stop the line
            logger.exception("Reporting a failed voice line raised")

    def _fallback_audio_path(self, request: TtsGenerationRequest) -> str:
        sprite = request.sprite
        if sprite.voice_type in {"fallback", "preset"} and sprite.voice_path:
            return self._absolute(sprite.voice_path)
        return ""

    @staticmethod
    def _speech_input(request: TtsGenerationRequest):
        speech = request.message.text or ""
        text_processor = request.runtime.text_processor
        if not request.message.translate:
            return speech, text_processor
        translated = text_processor.remove_parentheses(request.message.translate)
        return text_processor.replace_names(translated), None

    @staticmethod
    def _sentences(request: TtsGenerationRequest, speech_text: str) -> list[str]:
        api_config = request.runtime.config.config.api_config
        if not getattr(api_config, "tts_split_enabled", False):
            return []
        max_length = getattr(api_config, "tts_max_sentence_length", 15)
        return split_tts_sentences_preserving_tags(speech_text, max_length)

    @staticmethod
    def _can_use_sprite_reference(request: TtsGenerationRequest) -> bool:
        sprite = request.sprite
        if not sprite.voice_path or not sprite.voice_text:
            return False
        if sprite.voice_type not in {None, "reference"}:
            return False
        if not DefaultTtsGenerationStrategy._is_remote_gpt_sovits(request):
            return True
        return sprite.voice_path.strip().startswith("/kaggle/")

    @staticmethod
    def _is_remote_gpt_sovits(request: TtsGenerationRequest) -> bool:
        api_config = request.runtime.config.config.api_config
        return is_remote_gpt_sovits(
            getattr(api_config, "tts_provider", ""),
            getattr(api_config, "gpt_sovits_url", ""),
        )

    @staticmethod
    def _absolute(path: str | Path | None) -> str:
        if not path:
            return ""
        if str(path).startswith("/kaggle/"):
            return str(path)
        return Path(path).resolve().as_posix()

    @staticmethod
    def _is_audio_file(path: str | None) -> bool:
        return bool(path and Path(path).is_file() and Path(path).stat().st_size > 0)
