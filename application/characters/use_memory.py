"""The chats' long-term memory, as the small window's character has it.

It reads with the chat's own recall in the read-only mode: what is said in the window is not
learned, and a memory that comes up here does not count as recalled. The only way in is
``remember``, and only while the words the user typed ask for it.
"""

from __future__ import annotations

import re
import threading
import time
from typing import Any

from ai.llm.template.integrations.localization import LocaleInput
from application.memory.manage_memories import check_mem0_status, resolve_memory_owner_name
from core.chat_history.models import MEMORY_MODE_INHERIT_READONLY, MEMORY_MODE_SHARED
from sdk.desktop_only import is_mobile
from sdk.hooks import BeforeChatContext
from sdk.logging import get_logger

logger = get_logger(__name__)

_CLAUSE_ENDS = re.compile(r"[，。！？；：、,.!?;:\n]+")
_DO_NOT_FORGET = re.compile(
    r"(?:别|別|不要|不许|不許|不准|不能|不可|勿).*忘|(?:忘れ|わすれ)(?:ない|ず|るな|ちゃ|たら)"
    r"|\b(?:\w+n't|dont|do not|never)\b.*\bforget\b",
    re.IGNORECASE,
)
_KEEP = re.compile(
    r"(?<![登笔筆书書标標忘])(?<!(?<!生)日)[记記](?:住|下|一|上|着|著|好|牢|清|到|进|進|入|在|个|個)|[切牢][记記]|[记記][录錄](?:下|一下)"
    r"|(?<=[别別甭要用必需])[记記](?!错|錯|混|反)|(?:帮|幫|给|給|替)我[记記]|(?:存|写|寫|加|放)(?:进|進|到|入|在).*[记記][忆憶]"
    r"|(?<![还還不没沒我])[记記]得(?!.*(?<![好以行什怎这這那])[吗嗎么麼]$)"
    r"|(?:覚え|おぼえ)(?!(?:て|てい)?(?:る|ます|ません|た))"
    r"|(?:メモ|記録|記憶)を?(?:し|取|とっ|残)|(?:記憶|メモリ)に(?:保存|入れ|残|書)"
    r"|\bremember\b|\bmemori[sz]e\b|\b(?:keep|bear)\b.*\bin mind\b|\b(?:make|take) (?:a )?(?:mental )?note\b|\b(?:write|jot|note)\b.*\bdown\b"
    r"|\b(?:save|add|put|store|write|commit|update)\b.*\bmemor(?:y|ies)\b",
    re.IGNORECASE,
)
_SPEAKS_OF_REMEMBERING = re.compile(
    r"\bI(?:'\w+)?(?:\s[\w']+){0,2}\sremember$|\b(?:do|did|does)\s(?:you|we|I)\b.*\sremember$", re.IGNORECASE
)
_NOT_TO = re.compile(
    r"别|別|甭|不要|不用|不必|不需|不想|不希望|不许|不許|不准|不能|不可|[没沒]必要|用不[着著]|[无無]需"
    r"|\b(?:\w+n't|dont|not|never|no need|without)\b",
    re.IGNORECASE,
)
_NOT_TO_JA = re.compile(r"(?<!くれ)(?<!もらえ)(?<!いただけ)(?:な[いくか]|ません)")
"""Japanese says it after the verb; "くれない？" and "くれませんか" are polite requests."""
_LOADING_SECONDS = 4.0
"""How long an answer waits for a memory that is just being opened."""
_NOT_ASKED = (
    "Not saved: the user's line does not ask for it. If the user did mean it, ask them to say it in one line "
    "that begins with 'remember', in their language; otherwise do not mention it."
)


def asks_to_remember(typed: str) -> bool:
    """Whether these words ask for something to be kept; the last clause that says so or not counts.

    What exactly is meant, the character judges. This only keeps it from saving on its own.
    """
    asked = False
    for clause in _CLAUSE_ENDS.split(typed.replace("\u2019", "'")):
        if _DO_NOT_FORGET.search(clause):
            asked = True
        elif (keep := _KEEP.search(clause)) and not _SPEAKS_OF_REMEMBERING.search(clause[: keep.end()]):
            asked = not (_NOT_TO.search(clause[: keep.start()]) or _NOT_TO_JA.search(clause[keep.end() :]))
    return asked


def memory_status(config: Any) -> str:
    """``ready``, ``loading``, or ``off`` while it is switched off, not installed or broken.

    A memory that is installed is opened on its first use. Nothing is downloaded from here:
    that is asked for in the settings.
    """
    if is_mobile() or not config.config.api_config.memory_auto_enabled:
        return "off"
    found = check_mem0_status(start_loading=False)
    if found["status"] == "not_started" and found.get("modelCached"):
        found = check_mem0_status()
    if found["status"] == "loading" and found.get("modelCached"):
        return "loading"
    return "ready" if found["status"] == "ready" else "off"


class CharacterMemory:
    """What one character knows from the chats, for one conversation of the window."""

    def __init__(self, config: Any, name: str, *, locale: LocaleInput) -> None:
        self._config = config
        self._owner = resolve_memory_owner_name(name, config_manager=config)
        self._locale = locale
        self._left = threading.Event()
        self._wait_until: float | None = None
        self._typed = ""
        self._done = ""
        self._may_save = False
        self.saved = False
        """Whether this turn has saved something; it has to stay in the conversation then."""
        self._line_at = self._line_before_at = 0.0
        self._recalled: list[dict[str, Any]] | None = None

    def leave(self) -> None:
        self._left.set()

    def heard(self, typed: str | None) -> None:
        """A turn begins with what the user typed; ``None`` when the character speaks up by itself."""
        self._typed = typed or ""
        # A line that failed after it was saved stands before the next one. It is not asked for again.
        new = self._typed if self._typed == self._done else self._typed.removeprefix(self._done)
        self._may_save = asks_to_remember(new)
        self.saved = False
        self._recalled = None
        if typed is not None:
            self._done = ""
            self._line_before_at, self._line_at = self._line_at, time.time()

    def unheard(self) -> None:
        """The line got no answer; it comes again, alone or together with the next one."""
        self._done = self._typed if self.saved else ""
        self._line_at = self._line_before_at

    def is_there(self) -> bool:
        """Whether the character has a memory in this turn; waits a moment for one just being opened."""
        while (status := memory_status(self._config)) == "loading":
            now = time.monotonic()
            self._wait_until = self._wait_until or now + _LOADING_SECONDS
            if now >= self._wait_until or self._left.wait(0.05):
                break
        return status != "off"

    def before_chat(self, context: BeforeChatContext) -> None:
        """Attach what comes up for this line, also when the answer takes several requests."""
        if self._recalled is not None:
            context.messages.extend(self._recalled)
            return
        if memory_status(self._config) != "ready":
            return
        from ai.memory.hooks import MemoryAutoHooks

        # A new one for every line: the blocks are not kept in the conversation, so nothing may be
        # left out as "said a moment ago". Its learning stays unregistered and needs no model.
        known = len(context.messages)
        MemoryAutoHooks(
            llm_adapter=None,
            character_names=[self._owner],
            memory_mode=MEMORY_MODE_INHERIT_READONLY,
            last_turn_at=lambda: self._line_before_at,
            locale=self._locale,
        ).before_chat(context)
        self._recalled = context.messages[known:]

    def remember(self, content: str, *, about_user: bool, slot_key: str, kind: str) -> dict[str, Any]:
        """Save one line for every chat. The answers carry no "error" key: that would end the turn's calls."""
        if not self._may_save:
            return {"ok": False, "message": _NOT_ASKED}
        status = memory_status(self._config)
        if status == "loading":
            return {"ok": False, "message": "Not saved: the memory is still opening. Ask the user to say it again soon."}
        if status != "ready":
            return {"ok": False, "message": "Not saved: long-term memory is off or could not be opened; see its settings."}
        from ai.memory.extraction import dialogue_memory_kind
        from ai.memory.operations import memory_remember

        kept = memory_remember(
            content,
            "user" if about_user else self._owner,
            slot_key=slot_key,
            kind=dialogue_memory_kind(kind),
            memory_mode=MEMORY_MODE_SHARED,
            source_session_id="",  # the window is no save; a chat bound in this process is not meant either
        )
        if not kept.get("ok"):
            logger.warning("A line could not be remembered", extra={"event": "character_talk.remember_failed"})
            return {"ok": False, "message": "Not saved: the memory refused it."}
        self.saved = True
        return {"ok": True, "known_before": bool(kept.get("duplicate"))}


__all__ = ["CharacterMemory", "asks_to_remember", "memory_status"]
