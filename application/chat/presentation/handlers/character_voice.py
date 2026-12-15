"""The voice step of a character line: synthesize it, keep the clips and put it on the stage.

:class:`~application.chat.presentation.handlers.character_media.CharacterMediaHandler` looks the
line's sprite up and has the director perform it first; what it settled on is a
:class:`DirectedLine`. :func:`voice_and_show` makes the voice from it (nothing for a silent player
line), records each clip in the session's voice archive, posts later clips of a split line for
prefetch and emits one ``PresentationMessage`` per clip. The cancel token is read when this step
runs, so an interrupt that comes after the line was prepared still stops its synthesis.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass
import traceback
from typing import Any
import uuid

from application.chat.dialog_media import ResolvedSpriteAsset, TtsGenerationRequest, TtsGenerationStrategy
from application.chat.voice_archive import VoiceArchive
from application.runtime.turn_cancel import current_cancel_token
from core.messaging.stage_effects import normalize_character_motion
from sdk.host.voice_tags import strip_voice_tone_tags
from sdk.messages import LLMDialogMessage, PresentationMessage


@dataclass(frozen=True)
class DirectedLine:
    """A character line as it will be performed, ready to be voiced."""

    runtime: Any
    message: LLMDialogMessage
    sprite: ResolvedSpriteAsset
    """The sprite whose voice settings the synthesis uses (a player line never plays a recording)."""
    character: Any
    character_name: str
    display_name: str = ""
    silent: bool = False
    """A player line that is not read aloud: shown without a voice."""


def audio_segments(audio_paths: Iterable[str]) -> Iterator[tuple[str, bool]]:
    """Each clip with whether it is the line's last; one empty clip when there is none."""
    iterator = iter(audio_paths)
    try:
        current = next(iterator)
    except StopIteration:
        yield "", True
        return

    for following in iterator:
        yield current, False
        current = following
    yield current, True


def presentation_messages(
    *,
    character_name: str,
    display_name: str = "",
    message: LLMDialogMessage,
    sprite: ResolvedSpriteAsset,
    audio_paths: Iterable[str],
    voice_id: str = "",
    strip_tone_tags: bool = True,
    voice_failed: Callable[[], bool] | None = None,
) -> Iterator[PresentationMessage]:
    """One presentation message per clip; the text, motion and effect go with the first one."""
    speech = message.text or ""
    if sprite.voice_type == "preset" and sprite.voice_path:
        speech = sprite.voice_text or speech
    elif strip_tone_tags and speech:
        speech = strip_voice_tone_tags(speech)

    for index, (audio_path, is_final) in enumerate(audio_segments(audio_paths)):
        first = index == 0
        yield PresentationMessage(
            audio_path=audio_path or "",
            voice_id=voice_id,
            dialog_id=message.dialog_id,
            name=character_name,
            display_name=display_name,
            text=speech if first else "",
            asset_id=sprite.asset_id,
            effect=(message.effect or "") if (
                is_final if str(message.effect or "").strip().upper() == "LEAVE" else first
            ) else "",
            motion=normalize_character_motion(getattr(message, "motion", "")) if first else "",
            is_system_message=False,
            is_final_segment=is_final,
            timeout=None if first else 0,
            voice_failed=bool(not audio_path and voice_failed is not None and voice_failed()),
        )


def _voice_archive(rt: Any) -> VoiceArchive | None:
    archive = getattr(rt.ui_update_manager, "voice_archive", None)
    return archive if isinstance(archive, VoiceArchive) else None


def voice_and_show(line: DirectedLine, generation: TtsGenerationStrategy) -> None:
    """Voice ``line`` and emit its presentation messages as each clip is ready."""
    rt = line.runtime
    # Marked on the clip that came out empty; the presenter says so when that clip's turn comes.
    tts_failed: list[bool] = []
    cancel = current_cancel_token()
    audio_paths = (
        ("",) if line.silent
        else generation.generate(
            TtsGenerationRequest(
                runtime=rt,
                character=line.character,
                character_name=line.character_name,
                message=line.message,
                sprite=line.sprite,
                on_failed=lambda: tts_failed.append(True),
                cancelled=cancel.is_set,
            )
        )
    )
    archive = _voice_archive(rt)
    voice_id = uuid.uuid4().hex if archive is not None else ""
    prefetch = getattr(rt.ui_update_manager, "post_tts_prefetch", None)

    def track_audio() -> Iterator[str]:
        all_recorded = True
        for index, path in enumerate(audio_paths):
            # Later clips of a split line go to the stage as soon as they exist; it downloads them
            # while the earlier ones play. The first one plays right away and needs no head start.
            if index > 0 and path and callable(prefetch) and not cancel.is_set():
                prefetch(path)
            if archive is not None and path:
                try:
                    all_recorded = archive.record(voice_id, path, dialog_id=line.message.dialog_id) and all_recorded
                except OSError:
                    all_recorded = False
                    traceback.print_exc()
            elif archive is not None:
                all_recorded = False
            yield path
        if archive is not None and all_recorded:
            try:
                archive.complete(voice_id)
            except OSError:
                traceback.print_exc()
            else:
                rt.ui_update_manager.sync_history_entries()

    for output in presentation_messages(
        character_name=line.character_name,
        display_name=line.display_name,
        message=line.message,
        sprite=line.sprite,
        audio_paths=track_audio(),
        voice_id=voice_id,
        strip_tone_tags=True,
        voice_failed=lambda: bool(tts_failed),
    ):
        rt.presentation_queue.put(output)


__all__ = ["DirectedLine", "audio_segments", "presentation_messages", "voice_and_show"]
