"""Session capability: she writes the lines and a short action note, the stage director the rest.

While the director picks the expressions (``DirectorMode.directed_lines``), the request's copy of her
past lines is shown the way she should write now: a bracket in front of a line becomes a short
``act`` note, and the sprite number ``-1``. Models copy the form of their own earlier lines much more
closely than they follow a rule, so without this the brackets and the old numbers keep coming back.
The stored history is never changed (hooks get a copy). When the system prompt does not ask for this
itself (edited by hand, or saved before), every request also carries one ``[Shinsekai:stage_notes]``
block that does.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
import html
import re
from typing import TYPE_CHECKING, Any

from ai.llm.template.integrations.localization import resolve_template_locale
from ai.llm.template.session import strip_system_messages_with_markers
from ai.llm.template.session.stage_notes import (
    ALL_STAGE_NOTES_CONTEXT_MARKERS,
    STAGE_NOTES_SPEC,
    StageNotesPromptContext,
)
from application.chat.capabilities.contracts import (
    BaseSessionCapability,
    BaseTurnContextProvider,
    SessionRuntimeCapabilityContext,
    StartupCapabilityContext,
    TurnContextProvider,
)
from application.chat.dialog_media.director_mode import director_mode_of
from application.chat.dialog_media.stage_director import director_picks_expressions
from core.messaging.stage_notes import short_note, split_leading_note
from core.messaging.formats import writes_directed_lines
from sdk.adapters.dialog_format import DEFAULT_DIALOG_FORMAT_ID

if TYPE_CHECKING:
    from sdk.hooks import BeforeChatContext

_SAY_RE = re.compile(
    r"""<say(?P<attrs>(?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*>(?P<words>.*?)</say\s*>""",
    re.IGNORECASE | re.DOTALL,
)
_SPRITE_RE = re.compile(r"""(\ssprite\s*=\s*)(?:"\s*\d+\s*"|'\s*\d+\s*')""", re.IGNORECASE)
_ACT_RE = re.compile(r"""\s+act\s*=\s*(?:"([^"]*)"|'([^']*)')""", re.IGNORECASE)


def replies_leave_expressions_to_director(args: Any, tts_adapter: Any, config: Any) -> bool:
    """Whether this session's replies use action notes and leave the sprite number to the director.

    The session decided it when it started (``DirectorMode``); without that, from the switch as it is.
    """
    mode = director_mode_of(args)
    if mode is not None:
        return mode.directed_lines
    return writes_directed_lines(
        director_enabled=director_picks_expressions(tts_adapter, config),
        output_format=str(getattr(args, "output_format", "") or DEFAULT_DIALOG_FORMAT_ID),
        media_selection_mode=str(getattr(args, "media_selection_mode", "") or "indexed"),
    )


def stage_notes_block_needed(args: Any, tts_adapter: Any, config: Any) -> bool:
    """Whether each request must say how to write lines: the system prompt does not say it itself."""
    mode = director_mode_of(args)
    if mode is not None:
        return mode.needs_prompt_block
    return replies_leave_expressions_to_director(args, tts_adapter, config)


def _restaged(line: re.Match[str]) -> str:
    """One past line in the current form; ``""`` for a line that is nothing but a note."""
    attrs = _SPRITE_RE.sub(r'\1"-1"', line["attrs"])
    act = _ACT_RE.search(attrs)
    written = (act.group(1) or act.group(2) or "") if act is not None else ""
    note, words = split_leading_note(line["words"])
    if note and not words.strip():
        return ""
    short = short_note(html.unescape(written)) or short_note(html.unescape(note))
    attrs = _ACT_RE.sub("", attrs)
    if short:
        attrs += f' act="{html.escape(short)}"'
    return f"<say{attrs}>{words}</say>"


def restage_reply(content: str) -> str:
    """A past reply as she would write it now; unchanged when it is nothing but notes."""
    if "<say" not in content:
        return content
    restaged = _SAY_RE.sub(_restaged, content)
    return restaged if "<say" in restaged else content


class StageNotesTurnContextProvider(BaseTurnContextProvider):
    """Add the writing rule and restage past lines in each request's copy of the history."""

    capability_id = "stage_notes"

    def __init__(
        self,
        *,
        config: Any,
        active: Callable[[], bool],
        example_character: str = "",
        block_needed: Callable[[], bool] | None = None,
    ) -> None:
        self._config = config
        self._active = active
        self._block_needed = block_needed if block_needed is not None else active
        self._example_character = example_character

    def before_chat(self, context: BeforeChatContext) -> None:
        strip_system_messages_with_markers(context.messages, ALL_STAGE_NOTES_CONTEXT_MARKERS)
        if not self._active():
            return
        for message in context.messages:
            if message.get("role") == "assistant" and isinstance(message.get("content"), str):
                message["content"] = restage_reply(message["content"])
        if not self._block_needed():
            return
        block = STAGE_NOTES_SPEC.render_system(
            StageNotesPromptContext(
                example_character=self._example_character,
                locale=resolve_template_locale(self._config),
            )
        )
        context.messages.append({"role": "system", "content": block})


class StageNotesSessionCapability(BaseSessionCapability):
    """Own the stage-notes provider of one chat session."""

    capability_id = "stage_notes"

    def __init__(self) -> None:
        self._tts_manager: Any = None
        self._provider: StageNotesTurnContextProvider | None = None

    def on_llm_ready(self, context: StartupCapabilityContext) -> None:
        self._tts_manager = getattr(context, "tts_manager", None)
        names = context.primary_character_names or context.character_names
        self._provider = StageNotesTurnContextProvider(
            config=context.config,
            active=lambda: replies_leave_expressions_to_director(
                context.args, getattr(self._tts_manager, "tts_adapter", None), context.config
            ),
            block_needed=lambda: stage_notes_block_needed(
                context.args, getattr(self._tts_manager, "tts_adapter", None), context.config
            ),
            example_character=str(names[0]) if names else "",
        )

    def configure_session_runtime(self, context: SessionRuntimeCapabilityContext) -> None:
        if self._tts_manager is None:
            self._tts_manager = getattr(context.runtime, "tts_manager", None)

    def turn_context_providers(self) -> Sequence[TurnContextProvider]:
        return (self._provider,) if self._provider is not None else ()


__all__ = [
    "StageNotesSessionCapability",
    "StageNotesTurnContextProvider",
    "replies_leave_expressions_to_director",
    "restage_reply",
    "stage_notes_block_needed",
]
