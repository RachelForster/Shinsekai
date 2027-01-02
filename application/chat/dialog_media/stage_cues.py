"""The stage director: direct a character line in a separate small request before it is voiced.

The main reply rarely writes optional cues (voice tags, voice directions, sprite motion) and a
long cue list only pushes it toward more parenthetical stage directions. So each voiced character
line gets one short request of its own before its voice is made: the line as written (its
parenthetical action notes are the best hint) and what the registered inputs read go in; what the
registered outputs ask for comes back (the engine's emotion cue, a motion, the expression; see
``director``). When it runs and why it may skip a line is decided in ``stage_director``; the model
and the request itself are ``director_requests``.

Nothing here may hold up or break a line: a slow, failed, malformed or word-changing answer
leaves the line exactly as written, and an answer that arrives after the timeout is dropped.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass
import time
from typing import Any

from ai.llm.template.integrations.localization import resolve_template_locale
from ai.llm.template.session import DirectorPromptPart, render_stage_cues_prompts
from application.chat.dialog_media.director import (
    DirectorOutput,
    LineToDirect,
    OutputAsk,
    SpriteChoices,
    director_outputs,
)
from application.chat.dialog_media.director_requests import ANSWERED, AdapterFactory, DirectorRequests
from application.chat.dialog_media.stage_cue_answers import (
    MAX_TONE_SEGMENTS,
    MAX_VOICE_INSTRUCT_CHARS,
    accept_voice_instruct,
    accept_voice_text,
    align_tone_segments,
    parse_stage_cues_json,
)
from application.chat.dialog_media.stage_director import (
    SKIP_CIRCUIT_OPEN,
    SKIP_COMPAT_MODE,
    SKIP_NOTHING_TO_DECIDE,
    SKIP_TEXT_ONLY,
    DirectorCircuitBreaker,
    director_runs,
    log_stage_cues_skipped,
    session_director_enabled,
)
from application.runtime.latency.probe import STAGE_CUES_CALL_EVENT, counted
from core.messaging.dialog_tokens import NARR_ALIASES, normalize_character_name
from core.messaging.stage_notes import line_with_note
from sdk.host.voice_tags import strip_voice_tone_tags
from sdk.logging import get_logger
from sdk.messages import LLMDialogMessage

logger = get_logger(__name__)

STAGE_CUES_FEATURE = "stage_cues"
STAGE_CUES_TIMEOUT_SEC = 8.0


@dataclass(frozen=True, slots=True)
class StageCuePlan:
    """What one line's request asks for: each taking part output with its ask."""

    entries: tuple[tuple[DirectorOutput, OutputAsk], ...]

    def ask_of(self, output_id: str) -> OutputAsk | None:
        """The ask of the output ``output_id``, or ``None`` when it takes no part."""
        return next((ask for _output, ask in self.entries if ask.output_id == output_id), None)

    def without_speech(self) -> StageCuePlan | None:
        """The plan for a line with nothing to voice: outputs that need words drop out."""
        kept = tuple((output, ask) for output, ask in self.entries if not output.needs_speech)
        return StageCuePlan(kept) if any(output.triggers_request for output, _ask in kept) else None


@dataclass(frozen=True, slots=True)
class StageCueContext:
    """What the director reads around the line (its inputs' prompt parts); built only when a request is sent."""

    parts: tuple[DirectorPromptPart, ...] = ()


def plan_stage_cues(
    tts_adapter: Any,
    message: LLMDialogMessage,
    *,
    director_enabled: bool = False,
    sprite_choices: SpriteChoices = (),
    voice_cue_only: bool = False,
    outputs: Sequence[DirectorOutput] | None = None,
) -> StageCuePlan | None:
    """Return what to ask for this line, or ``None`` when there is nothing to ask.

    ``voice_cue_only`` asks only the outputs that serve Novel Theater lines (the engine's voice
    cue): the line keeps the motion and expression its adaptation decided.

    ``director_enabled`` is the global switch. Off, only a two-step engine is directed, for its
    voice cue and (when it says so) motion, as before the switch existed. On, any engine is; each
    output then decides what it asks (see the ``director.outputs`` modules).
    """
    two_step = getattr(tts_adapter, "two_step_emotion_cues", False) is True
    if not (two_step or director_enabled):
        return None
    line = LineToDirect(message, tts_adapter, director_enabled, tuple(sprite_choices))
    entries: list[tuple[DirectorOutput, OutputAsk]] = []
    for output in outputs if outputs is not None else director_outputs():
        if not output.triggers_request:
            continue
        if voice_cue_only and not output.serves_scripted_lines:
            continue
        ask = output.ask(line)
        if ask is not None:
            entries.append((output, ask))
    return StageCuePlan(tuple(entries)) if entries else None


class StageCuesPass:
    """Directs character lines; one instance per dialog media handler, so per chat session."""

    def __init__(
        self,
        *,
        adapter_factory: AdapterFactory | None = None,
        timeout: float = STAGE_CUES_TIMEOUT_SEC,
        breaker: DirectorCircuitBreaker | None = None,
        clock: Callable[[], float] = time.monotonic,
        outputs: Sequence[DirectorOutput] | None = None,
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
        self._outputs = tuple(outputs) if outputs is not None else None

    def apply(
        self,
        runtime: Any,
        message: LLMDialogMessage,
        *,
        character_name: str,
        character_id: str = "",
        sprite_choices: SpriteChoices = (),
        context: Callable[[], StageCueContext] | None = None,
        voice_cue_only: bool = False,
    ) -> LLMDialogMessage:
        """Return ``message`` as the director wants it performed, or ``message`` itself.

        ``context`` and ride-along outputs (``triggers_request = False``) are read only when a
        request is really sent. ``voice_cue_only`` asks for the voice cue alone (see
        :func:`plan_stage_cues`).
        """
        try:
            return self._apply(
                runtime,
                message,
                character_name,
                character_id or character_name,
                tuple(sprite_choices),
                context,
                voice_cue_only,
            )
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
        character_id: str,
        sprite_choices: SpriteChoices,
        context: Callable[[], StageCueContext] | None,
        voice_cue_only: bool = False,
    ) -> LLMDialogMessage:
        if normalize_character_name(message.name) in NARR_ALIASES:
            log_stage_cues_skipped(SKIP_TEXT_ONLY)
            return message
        config = getattr(runtime, "config", None)
        tts_adapter = getattr(getattr(runtime, "tts_manager", None), "tts_adapter", None)
        enabled = session_director_enabled(runtime)
        if not director_runs(tts_adapter, None, enabled=enabled):
            log_stage_cues_skipped(SKIP_COMPAT_MODE)
            return message
        outputs = self._outputs if self._outputs is not None else director_outputs()
        plan = plan_stage_cues(
            tts_adapter,
            message,
            director_enabled=enabled,
            sprite_choices=sprite_choices,
            voice_cue_only=voice_cue_only,
            outputs=outputs,
        )
        speech = ""
        if plan is not None and tts_adapter is None:
            plan = plan.without_speech()  # nothing is voiced: only the expression and motion are asked
        elif plan is not None:
            processor = getattr(runtime, "text_processor", None)
            base = str(message.translate or "").strip() or str(message.text or "")
            unvoiced = processor.remove_parentheses(base) if processor is not None else base
            speech = strip_voice_tone_tags(unvoiced).strip()
            if not speech:
                # Only an action: nothing to voice, but the motion and expression still count.
                plan = plan.without_speech()
        if plan is None:
            log_stage_cues_skipped(SKIP_NOTHING_TO_DECIDE)
            return message
        if not self.breaker.allows():
            log_stage_cues_skipped(SKIP_CIRCUIT_OPEN)
            return message

        line = LineToDirect(
            message,
            tts_adapter,
            enabled,
            sprite_choices,
            runtime=runtime,
            character_id=character_id,
        )
        asked_plan: list[StageCuePlan] = []

        def prompts() -> tuple[str, str]:
            around = context() if context is not None else StageCueContext()
            extras: list[tuple[DirectorOutput, OutputAsk]] = []
            for output in outputs:
                if output.triggers_request:
                    continue
                if voice_cue_only and not output.serves_scripted_lines:
                    continue
                if not speech and output.needs_speech:
                    continue
                ask = output.ask(line)
                if ask is not None:
                    extras.append((output, ask))
            full_plan = (
                StageCuePlan(
                    tuple(sorted((*plan.entries, *extras), key=lambda pair: (pair[0].order, pair[0].output_id)))
                )
                if extras
                else plan
            )
            asked_plan.clear()
            asked_plan.append(full_plan)
            return render_stage_cues_prompts(
                character_name=character_name,
                line=line_with_note(message),
                speech=speech,
                parts=(*around.parts, *(part for _output, ask in full_plan.entries for part in ask.parts)),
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
        return self._applied(message, payload, asked_plan[-1] if asked_plan else plan, speech)

    @staticmethod
    def _applied(
        message: LLMDialogMessage,
        payload: dict[str, Any],
        plan: StageCuePlan,
        speech: str,
    ) -> LLMDialogMessage:
        update: dict[str, Any] = {}
        for output, ask in plan.entries:
            update.update(output.apply(ask, payload, message, speech))
        return message.model_copy(update=update) if update else message


__all__ = [
    "MAX_VOICE_INSTRUCT_CHARS",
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
