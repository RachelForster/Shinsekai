"""Strategies for synthesizing or retrieving character speech audio."""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Iterable, Iterator
from pathlib import Path
from urllib.parse import urlparse

from ai.tts.model_session import tts_model_session
from ai.tts.voice_tags import split_tts_sentences_preserving_tags
from sdk.host.voice_tags import (
    extract_leading_voice_tone_tag,
    normalize_voice_trigger_tag,
    split_voice_tone_segments,
)
from .models import TtsGenerationRequest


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
            yield self._fallback_audio_path(request)
            return

        sprite = request.sprite
        if not (sprite.voice_type == "preset" and sprite.voice_path) and not (
            str(request.message.text or "").strip()
            or str(request.message.translate or "").strip()
        ):
            yield ""
            return

        character = request.character
        manager.switch_model(
            {
                "character_name": request.character_name,
                "sovits_model_path": self._absolute(character.sovits_model_path),
                "gpt_model_path": self._absolute(character.gpt_model_path),
            }
        )

        if sprite.voice_type == "preset" and sprite.voice_path:
            yield self._absolute(sprite.voice_path)
            return

        speech_text, text_processor = self._speech_input(request)
        default_ref_audio = self._absolute(character.refer_audio_path)
        default_prompt_text = character.prompt_text
        default_prompt_lang = character.prompt_lang
        if self._can_use_sprite_reference(request):
            default_ref_audio = self._absolute(sprite.voice_path)
            default_prompt_text = sprite.voice_text

        voice_instruct = str(getattr(request.message, "voice_instruct", "") or "").strip()
        extra_tts_kwargs = {"voice_instruct": voice_instruct} if voice_instruct else {}

        voice_ref_by_tag = self._voice_references_by_tag(
            request,
            default_prompt_text=default_prompt_text,
            default_prompt_lang=default_prompt_lang,
        )
        has_configured_voice_refs = bool(getattr(character, "voice_references", None))

        if has_configured_voice_refs or voice_ref_by_tag:
            raw_segments = split_voice_tone_segments(speech_text)
            if (
                request.message.translate
                and raw_segments
                and all(tag is None for tag, _ in raw_segments)
            ):
                leading_tag = extract_leading_voice_tone_tag(request.message.text or "")
                if leading_tag and leading_tag in voice_ref_by_tag:
                    raw_segments = [(leading_tag, seg) for _t, seg in raw_segments]

            calls: list[tuple[str, str, str | None, str | None]] = []
            for tone_tag, seg_text in raw_segments:
                clean_seg = (
                    text_processor.remove_parentheses(seg_text)
                    if text_processor
                    else seg_text
                )
                if not str(clean_seg or "").strip():
                    continue
                if tone_tag and tone_tag in voice_ref_by_tag:
                    seg_ref, seg_prompt, seg_lang = voice_ref_by_tag[tone_tag]
                else:
                    seg_ref, seg_prompt, seg_lang = (
                        default_ref_audio,
                        default_prompt_text,
                        default_prompt_lang,
                    )
                sub_sentences = self._sentences(request, clean_seg) or [clean_seg]
                for sentence in sub_sentences:
                    calls.append((sentence, seg_ref, seg_prompt, seg_lang))

            if not calls:
                yield ""
                return
            if len(calls) == 1:
                sentence, seg_ref, seg_prompt, seg_lang = calls[0]
                audio_path = manager.generate_tts(
                    sentence,
                    text_processor=text_processor,
                    ref_audio_path=seg_ref,
                    prompt_text=seg_prompt,
                    prompt_lang=seg_lang,
                    character_name=request.character_name,
                    speed_factor=character.speech_speed,
                    **extra_tts_kwargs,
                )
                yield audio_path or ""
                return
            for sentence, seg_ref, seg_prompt, seg_lang in calls:
                audio_path = manager.generate_tts(
                    sentence,
                    text_processor=text_processor,
                    ref_audio_path=seg_ref,
                    prompt_text=seg_prompt,
                    prompt_lang=seg_lang,
                    character_name=request.character_name,
                    speed_factor=character.speech_speed,
                    **extra_tts_kwargs,
                )
                if not self._is_audio_file(audio_path):
                    yield ""
                    return
                yield audio_path
            return

        if text_processor:
            speech_text = text_processor.remove_parentheses(speech_text)

        sentences = self._sentences(request, speech_text)
        if len(sentences) <= 1:
            audio_path = manager.generate_tts(
                speech_text,
                text_processor=text_processor,
                ref_audio_path=default_ref_audio,
                prompt_text=default_prompt_text,
                prompt_lang=default_prompt_lang,
                character_name=request.character_name,
                speed_factor=character.speech_speed,
                **extra_tts_kwargs,
            )
            yield audio_path or ""
            return

        for sentence in sentences:
            audio_path = manager.generate_tts(
                sentence,
                text_processor=text_processor,
                ref_audio_path=default_ref_audio,
                prompt_text=default_prompt_text,
                prompt_lang=default_prompt_lang,
                character_name=request.character_name,
                speed_factor=character.speech_speed,
                **extra_tts_kwargs,
            )
            if not self._is_audio_file(audio_path):
                yield ""
                return
            yield audio_path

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
        provider = str(getattr(api_config, "tts_provider", "") or "").strip().lower()
        host = (
            urlparse(str(getattr(api_config, "gpt_sovits_url", "") or "")).hostname
            or ""
        ).lower()
        return provider == "kaggle-gpt-sovits" or (
            provider == "gpt-sovits"
            and host not in {"", "127.0.0.1", "localhost", "0.0.0.0", "::1"}
        )

    @staticmethod
    def _absolute(path: str | Path | None) -> str:
        if not path:
            return ""
        if str(path).startswith("/kaggle/"):
            return str(path)
        return Path(path).resolve().as_posix()

    @classmethod
    def _voice_references_by_tag(
        cls,
        request: TtsGenerationRequest,
        *,
        default_prompt_text: str | None,
        default_prompt_lang: str | None,
    ) -> dict[str, tuple[str, str | None, str | None]]:
        raw_refs = getattr(request.character, "voice_references", None) or ()
        is_remote = cls._is_remote_gpt_sovits(request)
        resolved: dict[str, tuple[str, str | None, str | None]] = {}
        for ref in raw_refs:
            raw_tag = (
                ref.get("trigger_tag")
                if isinstance(ref, dict)
                else getattr(ref, "trigger_tag", "")
            )
            tag = normalize_voice_trigger_tag(raw_tag, coerce=True)
            raw_path = (
                ref.get("path")
                if isinstance(ref, dict)
                else getattr(ref, "path", "")
            )
            raw_path_str = str(raw_path or "").strip()
            if not tag or not raw_path_str:
                continue
            if is_remote and not raw_path_str.startswith("/kaggle/"):
                continue
            abs_path = cls._absolute(raw_path_str)
            if not abs_path:
                continue
            if not abs_path.startswith("/kaggle/") and not Path(abs_path).is_file():
                continue
            ref_text = (
                ref.get("text")
                if isinstance(ref, dict)
                else getattr(ref, "text", "")
            )
            ref_lang = (
                ref.get("lang")
                if isinstance(ref, dict)
                else getattr(ref, "lang", "")
            )
            resolved[tag] = (
                abs_path,
                str(ref_text or "").strip() or default_prompt_text,
                str(ref_lang or "").strip() or default_prompt_lang,
            )
        return resolved

    @staticmethod
    def _is_audio_file(path: str | None) -> bool:
        return bool(path and Path(path).is_file() and Path(path).stat().st_size > 0)
