"""Session capability: she writes the lines and a short action note, the stage director the rest.

While the director picks the expressions (``DirectorMode.directed_lines``), the request's copy of her
past lines is shown the way she should write now, in the format each reply was written in: a
bracket in front of a line becomes a short ``act`` note, and a character line loses its sprite (a number
or a made-up name) and motion. The player's lines keep theirs. Models copy the form of their own earlier lines much more
closely than they follow a rule, so without this the brackets and the old numbers keep coming back.
The stored history is never changed (hooks get a copy). When the system prompt does not ask for this
itself (edited by hand, or saved before), every request also carries one ``[Shinsekai:stage_notes]``
block that does.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
import logging
import re
from typing import TYPE_CHECKING, Any

from ai.llm.template.core import PROMPT_CATALOG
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
from core.chat_history.identity import CHAT_OUTPUT_FORMAT
from core.messaging.dialog_tokens import CHOICE_ALIASES, SYSTEM_HISTORY_NAMES, normalize_character_name
from core.messaging.formats import (
    detect_dialog_format,
    get_dialog_format,
    resolve_dialog_format,
    writes_directed_lines,
)
from core.messaging.stage_notes import short_note, split_leading_note
from sdk.adapters.dialog_format import DEFAULT_DIALOG_FORMAT_ID, XML_DIALOG_FORMAT_ID, DialogOutputFormat
from sdk.messages import LLMDialogMessage

if TYPE_CHECKING:
    from sdk.hooks import BeforeChatContext

logger = logging.getLogger(__name__)

_NOT_CHARACTERS = SYSTEM_HISTORY_NAMES | CHOICE_ALIASES
_LEAVE = "LEAVE"
"""The sprite value of a character who leaves the stage; it stays in her past lines."""
_XML_SAY_RE = re.compile(
    r"""<say(?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*\s*>.*?</say\s*>""",
    re.IGNORECASE | re.DOTALL,
)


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


def _directed_line(item: LLMDialogMessage, player_name: str) -> bool:
    """A character's line whose expression the director picks (not the player's, not a stage item)."""
    name = str(item.name or "").strip()
    return bool(name) and normalize_character_name(name) not in _NOT_CHARACTERS and name != player_name


def _restaged_line(item: LLMDialogMessage, player_name: str) -> LLMDialogMessage | None:
    """One past line as she would write it now; ``None`` for a line that is nothing but a note."""
    if not _directed_line(item, player_name):
        return item
    note, words = split_leading_note(item.text)
    if note and not words.strip():
        return None
    update: dict[str, Any] = {"motion": "", "stage_note": short_note(item.stage_note) or short_note(note)}
    if note:
        update["text"] = words
    if item.asset_id is not None and str(item.asset_id).strip().upper() != _LEAVE:
        update["asset_id"] = None
    return item.model_copy(update=update)


def _parsed(content: str, written_format: str) -> tuple[DialogOutputFormat | None, list[LLMDialogMessage]]:
    fmt = get_dialog_format(written_format) if written_format else None
    items = fmt.parse_complete(content) if fmt is not None else []
    if not items:
        fmt = detect_dialog_format(content)
        items = fmt.parse_complete(content) if fmt is not None else []
    return fmt, list(items or [])


def _restaged_say_tags(content: str, fmt: DialogOutputFormat, player_name: str) -> str | None:
    """XML: only the ``<say>`` tags are written again; everything else stays exactly as written."""
    changed = kept = False

    def _one(match: re.Match[str]) -> str:
        nonlocal changed, kept
        items = fmt.parse_complete(match.group(0))
        if len(items) != 1:
            kept = True
            return match.group(0)
        line = _restaged_line(items[0], player_name)
        if line is None:
            changed = True
            return ""
        kept = kept or _directed_line(line, player_name)
        if line == items[0]:
            return match.group(0)
        changed = True
        return fmt.serialize([line]) or match.group(0)

    restaged = _XML_SAY_RE.sub(_one, content)
    return restaged if changed and kept else None


def _restaged_reply(items: list[LLMDialogMessage], fmt: DialogOutputFormat, player_name: str) -> str | None:
    lines = [line for item in items if (line := _restaged_line(item, player_name)) is not None]
    if lines == items:
        return None
    if len(lines) < len(items) and not any(_directed_line(line, player_name) for line in lines):
        return None  # nothing but notes from her: no line of hers would be left
    return fmt.serialize(lines) or None


def restage_reply(content: str, *, written_format: str = "", player_name: str = "") -> str:
    """A past reply as she would write it now, in the format it was written in.

    Unchanged when nothing would change, or when nothing but notes would be left of her lines.
    """
    if not isinstance(content, str) or not content.strip():
        return content
    player = str(player_name or "").strip()
    try:
        fmt, items = _parsed(content, str(written_format or "").strip().lower())
        if fmt is None or not items:
            return content
        if fmt.format_id == XML_DIALOG_FORMAT_ID:
            restaged = _restaged_say_tags(content, fmt, player)
        else:
            restaged = _restaged_reply(items, fmt, player)
    except Exception:  # noqa: BLE001 - a reply that cannot be read again is sent as it was written
        logger.warning("Past reply not restaged", exc_info=True, extra={"event": "stage_notes.restage_failed"})
        return content
    return restaged if restaged is not None else content


def _example_line(output_format: str, character: str, locale: str) -> str:
    if not character:
        return ""
    line = LLMDialogMessage(
        name=character,
        text=PROMPT_CATALOG.translate("session.stage_note_example_words", locale=locale),
        asset_id=None,
        stage_note=PROMPT_CATALOG.translate("session.stage_note_example_note", locale=locale),
    )
    return resolve_dialog_format(output_format).serialize([line]) or ""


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
        output_format: str = DEFAULT_DIALOG_FORMAT_ID,
        player_name: str = "",
    ) -> None:
        self._config = config
        self._active = active
        self._block_needed = block_needed if block_needed is not None else active
        self._example_character = example_character
        self._output_format = output_format
        self._player_name = str(player_name or "").strip()

    def before_chat(self, context: BeforeChatContext) -> None:
        strip_system_messages_with_markers(context.messages, ALL_STAGE_NOTES_CONTEXT_MARKERS)
        if not self._active():
            return
        for message in context.messages:
            if message.get("role") != "assistant" or message.get("tool_calls"):
                continue
            if isinstance(message.get("content"), str):
                message["content"] = restage_reply(
                    message["content"],
                    written_format=str(message.get(CHAT_OUTPUT_FORMAT) or ""),
                    player_name=self._player_name,
                )
        if not self._block_needed():
            return
        locale = resolve_template_locale(self._config)
        block = STAGE_NOTES_SPEC.render_system(
            StageNotesPromptContext(
                output_format=self._output_format,
                player_name=self._player_name,
                example_line=_example_line(self._output_format, self._example_character, locale),
                locale=locale,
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
        player = str(getattr(context.args, "player_character", "") or "").strip()
        names = [str(name) for name in (context.primary_character_names or context.character_names) if name]
        self._provider = StageNotesTurnContextProvider(
            config=context.config,
            active=lambda: replies_leave_expressions_to_director(
                context.args, getattr(self._tts_manager, "tts_adapter", None), context.config
            ),
            block_needed=lambda: stage_notes_block_needed(
                context.args, getattr(self._tts_manager, "tts_adapter", None), context.config
            ),
            example_character=next((name for name in names if name != player), ""),
            output_format=str(getattr(context.args, "output_format", "") or DEFAULT_DIALOG_FORMAT_ID),
            player_name=player,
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
