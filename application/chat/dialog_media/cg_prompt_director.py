"""The stage director's per-turn task that writes a CG's image prompt.

With the stage director on, the reply describes the CG it wants in one or two plain sentences
(``r_cg_scene``). Before the picture is made, this task turns that description into one image
prompt: the cast's looks come from each character's setting and what they wear now from the
active outfit group, so the picture matches the characters. It runs once per CG item, apart from
the per-line director, on the ``stage_cues`` model, and only ever in the background CG job.

It can never stop a CG: no model, a slow, failed or malformed answer all give back the reply's
own description, which then goes to the image model as it is. The model and the request itself
are ``director_requests``, shared with the per-line director.
"""

from __future__ import annotations

from collections.abc import Callable
import time
from typing import Any

from ai.llm.template.session.cg_prompt import CgCastEntry, render_cg_prompt_prompts
from application.chat.dialog_media.director_requests import ANSWERED, AdapterFactory, DirectorRequests
from application.chat.dialog_media.stage_cue_answers import parse_stage_cues_json
from application.chat.dialog_media.stage_cues import STAGE_CUES_FEATURE
from application.chat.history.recent_dialogue import RecentDialogueReader, read_recent_dialogue
from config.models.common import DEFAULT_SPRITE_GROUP
from config.sprites.groups import has_multiple_sprite_groups
from sdk.logging import get_logger

logger = get_logger(__name__)

CG_PROMPT_TASK = "cg_prompt"
"""The task's name in its log events (``cg_prompt.*``)."""
CG_PROMPT_CALL_EVENT = "cg_prompt.call"
CG_PROMPT_TIMEOUT_SEC = 15.0
MAX_CAST = 4
"""Characters whose settings go into one request."""
MAX_SETTING_CHARS = 1200
MAX_PROMPT_CHARS = 2000

CastReader = Callable[[Any], tuple[CgCastEntry, ...]]
"""``reader(runtime) -> cast`` of the session."""


def _clipped(text: Any, limit: int) -> str:
    clean = str(text or "").strip()
    return clean if len(clean) <= limit else clean[: limit - 1].rstrip() + "…"


def read_cg_cast(runtime: Any) -> tuple[CgCastEntry, ...]:
    """The session's characters with their settings and current outfit; ``()`` when unknown."""
    controller = getattr(runtime, "outfit_controller", None)
    names = tuple(getattr(controller, "character_names", ()) or ())
    lookup = getattr(getattr(runtime, "config", None), "get_character_by_name", None)
    if not callable(lookup):
        return ()
    cast: list[CgCastEntry] = []
    for name in names:
        character = lookup(name)
        if character is None:
            continue
        brief = str(getattr(character, "character_brief", "") or "").strip()
        setting = str(getattr(character, "character_setting", "") or "").strip()
        outfit = ""
        active_group = getattr(controller, "active_group_for", None)
        if callable(active_group) and has_multiple_sprite_groups(character):
            group = str(active_group(character) or "").strip()
            outfit = "" if group == DEFAULT_SPRITE_GROUP else group
        cast.append(
            CgCastEntry(
                name=str(getattr(character, "name", "") or name),
                setting=_clipped("\n".join(part for part in (brief, setting) if part), MAX_SETTING_CHARS),
                outfit=outfit,
            )
        )
        if len(cast) >= MAX_CAST:
            break
    return tuple(cast)


class CgPromptDirector:
    """Writes CG image prompts; one instance per CG handler, so per chat session."""

    def __init__(
        self,
        *,
        adapter_factory: AdapterFactory | None = None,
        timeout: float = CG_PROMPT_TIMEOUT_SEC,
        cast: CastReader = read_cg_cast,
        recent_dialogue: RecentDialogueReader = read_recent_dialogue,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.requests = DirectorRequests(
            name=CG_PROMPT_TASK,
            feature=STAGE_CUES_FEATURE,
            call_event=CG_PROMPT_CALL_EVENT,
            timeout=timeout,
            adapter_factory=adapter_factory,
            clock=clock,
        )
        self._cast = cast
        self._recent_dialogue = recent_dialogue

    def write_prompt(self, runtime: Any, description: str) -> str:
        """The image prompt for ``description``, or ``description`` itself when none comes back."""
        scene = str(description or "").strip()
        if not scene:
            return description
        try:
            prompt = self._write(runtime, scene)
        except Exception:
            logger.warning(
                "CG prompt director failed; the reply's description is drawn as it is",
                exc_info=True,
                extra={"event": "cg_prompt.failed"},
            )
            return description
        return prompt or description

    def _write(self, runtime: Any, scene: str) -> str:
        answer = self.requests.ask(
            getattr(runtime, "config", None),
            lambda: render_cg_prompt_prompts(
                scene=scene,
                cast=tuple(self._cast(runtime)),
                recent_dialogue=tuple(self._recent_dialogue(runtime)),
            ),
        )
        if answer.outcome != ANSWERED:
            return ""
        payload = parse_stage_cues_json(answer.text)
        prompt = payload.get("prompt") if payload is not None else None
        if not isinstance(prompt, str) or not prompt.strip():
            logger.warning(
                "CG prompt answer had no prompt; the reply's description is drawn as it is",
                extra={"event": "cg_prompt.bad_answer"},
            )
            return ""
        return _clipped(" ".join(prompt.split()), MAX_PROMPT_CHARS)


__all__ = [
    "CG_PROMPT_CALL_EVENT",
    "CG_PROMPT_TASK",
    "CG_PROMPT_TIMEOUT_SEC",
    "CgPromptDirector",
    "MAX_CAST",
    "MAX_PROMPT_CHARS",
    "MAX_SETTING_CHARS",
    "read_cg_cast",
]
