"""The stage director: direct a character line in a separate small request before it is voiced.

The main reply rarely writes optional cues (voice tags, voice directions, sprite motion) and a
long cue list only pushes it toward more parenthetical stage directions. So each voiced character
line gets one short request of its own before its voice is made: the line as written (its
parenthetical action notes are the best hint), the recent dialogue and, when the character has
expressions to pick from, that list with the reply's own pick as a hint go in; the engine's
emotion cue, an optional motion and the expression come back. When it runs and why it may skip a
line is decided in ``stage_director``; the model and the request itself are ``director_requests``.

Nothing here may hold up or break a line: a slow, failed, malformed or word-changing answer
leaves the line exactly as written, and an answer that arrives after the timeout is dropped.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, replace
import time
from typing import Any

from ai.llm.template.integrations.localization import resolve_template_locale
from ai.llm.template.session import (
    STAGE_CUE_INLINE_TAGS,
    STAGE_CUE_NONE,
    STAGE_CUE_TONE_SEGMENTS,
    STAGE_CUE_VOICE_INSTRUCTION,
    render_stage_cues_prompts,
)
from ai.tts.voice_tags import INLINE_VOICE_TAG_RE
from application.chat.dialog_media.director_requests import ANSWERED, AdapterFactory, DirectorRequests
from application.chat.dialog_media.stage_cue_answers import (
    MAX_TONE_SEGMENTS,
    MAX_VOICE_INSTRUCT_CHARS,
    TagGroups,
    accept_sprite,
    accept_voice_instruct,
    accept_voice_text,
    align_tone_segments,
    parse_stage_cues_json,
    sprite_key,
)
from application.chat.dialog_media.stage_director import (
    SKIP_CIRCUIT_OPEN,
    SKIP_COMPAT_MODE,
    SKIP_NOTHING_TO_DECIDE,
    SKIP_TEXT_ONLY,
    DirectorCircuitBreaker,
    adapter_cue_style,
    director_runs,
    log_stage_cues_skipped,
    stage_director_enabled,
    tag_groups_of,
)
from application.chat.dialog_media.tts_generation import API_TTS_MAX_CHARS
from application.runtime.turn_latency import STAGE_CUES_CALL_EVENT, counted
from core.messaging.dialog_tokens import NARR_ALIASES, normalize_character_name
from core.messaging.stage_effects import normalize_character_motion
from core.messaging.stage_notes import line_with_note
from sdk.host.voice_tags import strip_voice_tone_tags
from sdk.logging import get_logger
from sdk.messages import LLMDialogMessage

logger = get_logger(__name__)

STAGE_CUES_FEATURE = "stage_cues"
STAGE_CUES_TIMEOUT_SEC = 8.0


SpriteChoices = tuple[tuple[str, str], ...]
"""``(sprite id, label)`` of the expressions a line may take."""


@dataclass(frozen=True, slots=True)
class StageCuePlan:
    """What one line's request asks for."""

    cue_style: str
    tag_groups: TagGroups = ()
    include_motion: bool = False
    format_segments: Callable[[list[tuple[str, str]]], str] | None = None
    """For tone spans: the engine's way of writing ``(tone, text)`` spans into the voiced text."""
    include_expression: bool = False
    sprite_choices: SpriteChoices = ()


MoodSink = Callable[[LLMDialogMessage, Any, Any], None]
"""``sink(line, mood, intensity)`` takes the director's raw mood answer for a line."""


@dataclass(frozen=True, slots=True)
class StageCueContext:
    """What the director reads around the line; built only when a request is really sent.

    With ``mood_choices`` and ``on_mood`` the request also asks whether the line shifts the
    character's mood, and the answer goes to ``on_mood`` (never for a Novel Theater line).
    """

    recent_dialogue: tuple[tuple[str, str], ...] = ()
    character_state: str = ""
    previous_performance: str = ""
    mood_choices: tuple[str, ...] = ()
    on_mood: MoodSink | None = None


def plan_stage_cues(
    tts_adapter: Any,
    message: LLMDialogMessage,
    *,
    director_enabled: bool = False,
    sprite_choices: SpriteChoices = (),
    voice_cue_only: bool = False,
) -> StageCuePlan | None:
    """Return what to ask for this line, or ``None`` when there is nothing to ask.

    ``voice_cue_only`` asks for the engine's voice cue alone: the line keeps its own motion and
    expression (a Novel Theater line whose adaptation decided them).

    ``director_enabled`` is the global switch. Off, only a two-step engine is directed, for its
    voice cue and (when it says so) motion, as before the switch existed. On, any engine is: its
    voice cue as before, motion whenever the line has none yet, and the expression when there are
    at least two to choose from.
    """
    two_step = getattr(tts_adapter, "two_step_emotion_cues", False) is True
    if not (two_step or director_enabled):
        return None
    cue_style = adapter_cue_style(tts_adapter)
    if cue_style == STAGE_CUE_VOICE_INSTRUCTION and str(getattr(message, "voice_instruct", "") or "").strip():
        cue_style = STAGE_CUE_NONE  # a voice direction already written is kept
    if voice_cue_only:
        if cue_style == STAGE_CUE_NONE:
            return None
        return StageCuePlan(
            cue_style=cue_style,
            tag_groups=tag_groups_of(tts_adapter) if cue_style == STAGE_CUE_INLINE_TAGS else (),
            format_segments=(
                getattr(tts_adapter, "format_tone_segments", None) if cue_style == STAGE_CUE_TONE_SEGMENTS else None
            ),
        )
    has_motion = bool(normalize_character_motion(getattr(message, "motion", "")))
    if director_enabled:
        include_motion = not has_motion
    else:
        include_motion = getattr(tts_adapter, "two_step_sprite_motion", False) is True and not has_motion
    choices = tuple(sprite_choices) if director_enabled else ()
    include_expression = len(choices) >= 2
    if cue_style == STAGE_CUE_NONE and not include_motion and not include_expression:
        return None
    return StageCuePlan(
        cue_style=cue_style,
        tag_groups=tag_groups_of(tts_adapter) if cue_style == STAGE_CUE_INLINE_TAGS else (),
        include_motion=include_motion,
        format_segments=(
            getattr(tts_adapter, "format_tone_segments", None) if cue_style == STAGE_CUE_TONE_SEGMENTS else None
        ),
        include_expression=include_expression,
        sprite_choices=choices if include_expression else (),
    )


class StageCuesPass:
    """Directs character lines; one instance per dialog media handler, so per chat session."""

    def __init__(
        self,
        *,
        adapter_factory: AdapterFactory | None = None,
        timeout: float = STAGE_CUES_TIMEOUT_SEC,
        breaker: DirectorCircuitBreaker | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.requests = DirectorRequests(
            name=STAGE_CUES_FEATURE,
            feature=STAGE_CUES_FEATURE,
            call_event=STAGE_CUES_CALL_EVENT,
            timeout=timeout,
            adapter_factory=adapter_factory,
            clock=clock,
        )
        self.breaker = breaker or DirectorCircuitBreaker()

    def apply(
        self,
        runtime: Any,
        message: LLMDialogMessage,
        *,
        character_name: str,
        sprite_choices: SpriteChoices = (),
        context: Callable[[], StageCueContext] | None = None,
        voice_cue_only: bool = False,
    ) -> LLMDialogMessage:
        """Return ``message`` as the director wants it performed, or ``message`` itself.

        ``context`` is read only when a request is really sent. ``voice_cue_only`` asks for the
        voice cue alone (see :func:`plan_stage_cues`).
        """
        try:
            return self._apply(runtime, message, character_name, tuple(sprite_choices), context, voice_cue_only)
        except Exception:
            logger.warning(
                "Stage cues failed; the line is kept as written",
                exc_info=True,
                extra={"event": "stage_cues.failed"},
            )
            return message

    def _apply(
        self,
        runtime: Any,
        message: LLMDialogMessage,
        character_name: str,
        sprite_choices: SpriteChoices,
        context: Callable[[], StageCueContext] | None,
        voice_cue_only: bool = False,
    ) -> LLMDialogMessage:
        if normalize_character_name(message.name) in NARR_ALIASES:
            log_stage_cues_skipped(SKIP_TEXT_ONLY)
            return message
        config = getattr(runtime, "config", None)
        tts_adapter = getattr(getattr(runtime, "tts_manager", None), "tts_adapter", None)
        if not director_runs(tts_adapter, config):
            log_stage_cues_skipped(SKIP_COMPAT_MODE)
            return message
        plan = plan_stage_cues(
            tts_adapter,
            message,
            director_enabled=stage_director_enabled(config),
            sprite_choices=sprite_choices,
            voice_cue_only=voice_cue_only,
        )
        speech = ""
        if plan is not None:
            processor = getattr(runtime, "text_processor", None)
            base = str(message.translate or "").strip() or str(message.text or "")
            unvoiced = processor.remove_parentheses(base) if processor is not None else base
            speech = strip_voice_tone_tags(unvoiced).strip()
            if not speech:
                # Only an action: nothing to voice, but the motion and expression still count.
                plan = (
                    replace(plan, cue_style=STAGE_CUE_NONE, tag_groups=(), format_segments=None)
                    if plan.include_motion or plan.include_expression
                    else None
                )
        if plan is None:
            log_stage_cues_skipped(SKIP_NOTHING_TO_DECIDE)
            return message
        if not self.breaker.allows():
            log_stage_cues_skipped(SKIP_CIRCUIT_OPEN)
            return message

        asked: list[tuple[StageCueContext, tuple[str, ...]]] = []

        def prompts() -> tuple[str, str]:
            around = context() if context is not None else StageCueContext()
            moods = () if message.scripted or around.on_mood is None else around.mood_choices
            asked.append((around, moods))
            hint = sprite_key(message.asset_id)
            return render_stage_cues_prompts(
                character_name=character_name,
                line=line_with_note(message),
                speech=speech,
                cue_style=plan.cue_style,
                inline_voice_tag_groups=plan.tag_groups,
                include_motion=plan.include_motion,
                include_expression=plan.include_expression,
                sprite_choices=plan.sprite_choices,
                sprite_hint=next((sprite for sprite, _ in plan.sprite_choices if sprite_key(sprite) == hint), ""),
                recent_dialogue=around.recent_dialogue,
                character_state=around.character_state,
                previous_performance=around.previous_performance,
                mood_choices=moods,
                locale=resolve_template_locale(config),
            )

        answer = self.requests.ask(config, prompts)
        if answer.timed:
            self.breaker.record(answer.outcome)
        if answer.outcome != ANSWERED:
            return message
        payload = parse_stage_cues_json(answer.text)
        if payload is None:
            logger.warning(
                "Stage cue answer was not a JSON object; the line is kept as written",
                extra=counted("stage_cues.bad_json"),
            )
            return message
        around, moods = asked[-1] if asked else (StageCueContext(), ())
        if moods and around.on_mood is not None:
            around.on_mood(message, payload.get("mood"), payload.get("intensity"))
        return self._applied(message, payload, plan, speech)

    @staticmethod
    def _applied(
        message: LLMDialogMessage,
        payload: dict[str, Any],
        plan: StageCuePlan,
        speech: str,
    ) -> LLMDialogMessage:
        update: dict[str, Any] = {}
        if plan.cue_style == STAGE_CUE_INLINE_TAGS:
            voice_text = accept_voice_text(payload.get("voice_text"), speech, plan.tag_groups)
            if voice_text is None and payload.get("voice_text"):
                logger.warning(
                    "Stage cue answer changed the spoken words; the line is voiced untagged",
                    extra=counted("stage_cues.text_rejected"),
                )
            elif voice_text and INLINE_VOICE_TAG_RE.search(voice_text):
                update["voice_text"] = voice_text
        elif plan.cue_style == STAGE_CUE_TONE_SEGMENTS and plan.format_segments is not None:
            segments = align_tone_segments(payload.get("segments"), speech)
            if segments is None and payload.get("segments"):
                logger.warning(
                    "Stage cue answer changed the spoken words; the line is voiced without tones",
                    extra=counted("stage_cues.text_rejected"),
                )
            elif segments and any(tone for tone, _text in segments):
                voice_text = plan.format_segments(segments)
                if len(voice_text) <= API_TTS_MAX_CHARS:
                    update["voice_text"] = voice_text
        elif plan.cue_style == STAGE_CUE_VOICE_INSTRUCTION:
            voice_instruct = accept_voice_instruct(payload.get("voice_instruct"))
            if voice_instruct:
                update["voice_instruct"] = voice_instruct
        if plan.include_motion:
            motion = normalize_character_motion(payload.get("motion"))
            if motion:
                update["motion"] = motion
        if plan.include_expression and sprite_key(payload.get("sprite")) not in ("", "-1"):
            sprite = accept_sprite(payload.get("sprite"), plan.sprite_choices)
            if sprite is None:
                logger.warning(
                    "Stage director picked an expression that was not offered; the reply's choice is kept",
                    extra=counted("stage_cues.sprite_rejected", reason="not_offered"),
                )
            elif sprite_key(sprite) != sprite_key(message.asset_id):
                update["asset_id"] = sprite
        return message.model_copy(update=update) if update else message


__all__ = [
    "MAX_VOICE_INSTRUCT_CHARS",
    "MoodSink",
    "STAGE_CUES_FEATURE",
    "STAGE_CUES_TIMEOUT_SEC",
    "SpriteChoices",
    "StageCueContext",
    "StageCuePlan",
    "MAX_TONE_SEGMENTS",
    "StageCuesPass",
    "accept_voice_instruct",
    "align_tone_segments",
    "accept_voice_text",
    "parse_stage_cues_json",
    "plan_stage_cues",
]
