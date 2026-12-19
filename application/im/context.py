"""Automatic template binding, prompt assembly, and LLM response parsing for IM."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
import json
from pathlib import Path
import re
from typing import Any

from ai.llm.template.session.im import (
    IM_CALL_ACCEPTED_SPEC,
    IM_CONTEXT_SPEC,
    IM_PROACTIVE_SPEC,
    ImCallAcceptedPromptContext,
    ImContextPromptContext,
    ImProactivePromptContext,
)
from application.chat.templates.serialization import (
    _parse_stored_template,
    _template_dir,
)
from core.chat_history.models import build_compact_summary_message
from core.storage.stores.im_models import ImCompactCheckpoint, ImMessage, ImThread
from sdk.host.path_utils import safe_child_path
from sdk.lang import normalize_lang

_JSON_FENCE_RE = re.compile(r"```(?:json)?\s*(.*?)```", re.IGNORECASE | re.DOTALL)
_CALL_MARKER_PREFIX = "[Shinsekai:call|"
_MAX_IM_HISTORY_MESSAGES = 24


@dataclass(frozen=True, slots=True)
class ImTemplateBinding:
    """Resolved prompt template metadata automatically loaded when switching IM threads."""

    template_id: str = ""
    template_name: str = ""
    scenario: str = ""
    system: str = ""


@dataclass(frozen=True, slots=True)
class ParsedImReplyItem:
    """Normalized reply bubble produced by the LLM for an IM turn."""

    speaker: str
    text: str
    message_type: str = "text"


@dataclass(frozen=True, slots=True)
class ParsedImCallInvite:
    """Optional incoming call decision emitted alongside a reply."""

    mode: str
    caller: str
    reason: str = ""


def resolve_ui_locale(state: Any) -> str:
    """Resolve current normalized UI locale for prompt rendering."""
    cfg = getattr(getattr(state, "config_manager", None), "config", None)
    sys_cfg = getattr(cfg, "system_config", None)
    return normalize_lang(getattr(sys_cfg, "ui_language", "zh_CN"))


def resolve_thread_template_context(state: Any, thread: ImThread) -> ImTemplateBinding:
    """Load the bound chat template for ``thread`` cleanly without launching a stage runtime."""
    template_id = str(thread.template_id or "").strip()
    if not template_id:
        return ImTemplateBinding(
            template_id="",
            template_name=thread.template_name,
        )

    candidate_name = template_id if template_id.endswith(".txt") else f"{template_id}.txt"
    try:
        t_dir = _template_dir(state)
        path = safe_child_path(t_dir, candidate_name)
    except Exception:
        return ImTemplateBinding(
            template_id=template_id,
            template_name=thread.template_name or Path(template_id).stem,
        )

    if not path.is_file():
        return ImTemplateBinding(
            template_id=template_id,
            template_name=thread.template_name or path.stem,
        )

    try:
        raw = path.read_text(encoding="utf-8")
    except OSError:
        return ImTemplateBinding(
            template_id=template_id,
            template_name=thread.template_name or path.stem,
        )

    scenario, system = _parse_stored_template(raw)
    return ImTemplateBinding(
        template_id=path.name,
        template_name=thread.template_name or path.stem,
        scenario=scenario.strip(),
        system=system.strip(),
    )


def _generate_default_character_system(
    state: Any,
    *,
    characters: Sequence[str],
    player_character: str,
) -> str:
    gen = getattr(state, "template_generator", None)
    if gen is not None and characters:
        try:
            content, _warning = gen.generate_chat_template(
                list(characters),
                "",
                False,
                False,
                True,
                False,
                False,
                False,
                False,
                max_dialog_items=4,
                player_character=player_character,
                read_player_speech=False,
                allow_player_dialogue=True,
                output_format="json_v1",
            )
            if isinstance(content, str) and content.strip():
                return content.strip()
        except Exception:
            pass

    cfg_manager = getattr(state, "config_manager", None)
    getter = getattr(cfg_manager, "get_character_by_name", None)
    lines: list[str] = []
    if callable(getter):
        for name in characters:
            char = getter(name)
            setting = str(getattr(char, "setting", "") or "").strip()
            if setting:
                lines.append(f"[{name}]\n{setting}")
            else:
                lines.append(f"[{name}]")
    else:
        for name in characters:
            lines.append(f"[{name}]")
    return "\n\n".join(lines)


def _format_user_attachments(attachments: Sequence[dict[str, Any]]) -> str:
    labels = [
        f"[{str(item.get('kind') or 'file')}: {str(item.get('name') or 'attachment')}]"
        for item in attachments
        if isinstance(item, dict)
    ]
    return " ".join(labels)


def build_im_ephemeral_prompt(
    *,
    thread: ImThread,
    characters: Sequence[str],
    locale: str,
    call_accepted_mode: str = "",
    caller: str = "",
    proactive_idle_minutes: int | None = None,
    proactive_allow_calls: bool | None = None,
) -> dict[str, str] | None:
    """Build transient proactive/call-greeting user turn excluded from saved checkpoints."""
    if call_accepted_mode in {"voice", "video"}:
        prompt = IM_CALL_ACCEPTED_SPEC.render_user(
            ImCallAcceptedPromptContext(
                locale=locale,
                call_mode=call_accepted_mode,
                caller=caller or (characters[0] if characters else ""),
            )
        )
        return {"role": "user", "content": prompt} if prompt else None
    if proactive_idle_minutes is not None:
        allow_calls = (
            bool(thread.proactive_allow_calls)
            if proactive_allow_calls is None
            else bool(proactive_allow_calls)
        )
        prompt = IM_PROACTIVE_SPEC.render_user(
            ImProactivePromptContext(
                locale=locale,
                chat_type=thread.chat_type,
                character_names=tuple(characters),
                idle_minutes=max(1, int(proactive_idle_minutes)),
                allow_calls=allow_calls,
            )
        )
        return {"role": "user", "content": prompt} if prompt else None
    return None


def build_im_llm_messages(
    state: Any,
    thread: ImThread,
    history: Sequence[ImMessage],
    *,
    memory_block: str = "",
    call_status: str = "idle",
    call_mode: str = "",
    caller: str = "",
    proactive_idle_minutes: int | None = None,
    proactive_allow_calls: bool | None = None,
    call_accepted_mode: str = "",
    checkpoint: ImCompactCheckpoint | None = None,
    include_seq_metadata: bool = False,
    include_ephemeral_prompt: bool = True,
) -> tuple[list[dict[str, Any]], ImTemplateBinding]:
    """Assemble LLM chat completion messages for one stateless IM turn."""
    locale = resolve_ui_locale(state)
    binding = resolve_thread_template_context(state, thread)
    characters = tuple(thread.characters)

    base_system = str(thread.system_prompt or "").strip() or binding.system
    if not base_system:
        base_system = _generate_default_character_system(
            state,
            characters=characters,
            player_character=thread.player_character,
        )

    im_rules = IM_CONTEXT_SPEC.render_system(
        ImContextPromptContext(
            locale=locale,
            chat_type=thread.chat_type,
            character_names=characters,
            voice_frequency=thread.voice_frequency,
            proactive_allow_calls=bool(thread.proactive_allow_calls),
            call_status=call_status,
            call_mode=call_mode,
            caller=caller,
            topic=thread.topic,
        )
    )

    system_parts = [base_system]
    if binding.scenario:
        system_parts.append(binding.scenario)
    if memory_block.strip():
        system_parts.append(memory_block.strip())
    system_parts.append(im_rules.strip())

    messages: list[dict[str, Any]] = [
        {"role": "system", "content": "\n\n".join(part for part in system_parts if part)}
    ]

    if checkpoint is not None:
        messages.append(
            build_compact_summary_message(
                checkpoint.rolling_summary,
                up_to_seq=checkpoint.up_to_seq,
                locale=locale,
            )
        )
        entries = [entry for entry in history if int(entry.seq) > int(checkpoint.up_to_seq)]
    elif include_seq_metadata:
        entries = list(history)
    else:
        entries = list(history)[-_MAX_IM_HISTORY_MESSAGES:]

    for entry in entries:
        if entry.message_type == "call_record" or entry.content.startswith(_CALL_MARKER_PREFIX):
            continue
        text = str(entry.content or "").strip()
        msg_item: dict[str, Any] | None = None
        if entry.role == "user":
            att_text = _format_user_attachments(entry.attachments)
            joined = "\n".join(part for part in (text, att_text) if part).strip()
            if joined:
                msg_item = {"role": "user", "content": joined}
        elif entry.role == "assistant" and text:
            if len(characters) > 1 and entry.speaker:
                msg_item = {"role": "assistant", "content": f"[{entry.speaker}]: {text}"}
            else:
                msg_item = {"role": "assistant", "content": text}
        if msg_item is not None:
            if include_seq_metadata and int(entry.seq) > 0:
                msg_item["_turn_seq"] = int(entry.seq)
            messages.append(msg_item)

    if include_ephemeral_prompt:
        ephemeral = build_im_ephemeral_prompt(
            thread=thread,
            characters=characters,
            locale=locale,
            call_accepted_mode=call_accepted_mode,
            caller=caller,
            proactive_idle_minutes=proactive_idle_minutes,
            proactive_allow_calls=proactive_allow_calls,
        )
        if ephemeral is not None:
            messages.append(ephemeral)

    return messages, binding


def _match_allowed_speaker(candidate: str, allowed_speakers: Sequence[str]) -> str:
    clean = str(candidate or "").strip()
    if not allowed_speakers:
        return clean
    if clean in allowed_speakers:
        return clean
    low = clean.casefold()
    for name in allowed_speakers:
        if name.casefold() == low:
            return name
    return allowed_speakers[0]


def _extract_json_payload(raw_text: str) -> Any:
    stripped = str(raw_text or "").strip()
    if not stripped:
        return None
    fenced = _JSON_FENCE_RE.search(stripped)
    if fenced:
        stripped = fenced.group(1).strip()
    try:
        return json.loads(stripped)
    except ValueError:
        pass
    first_brace = stripped.find("{")
    last_brace = stripped.rfind("}")
    if first_brace != -1 and last_brace > first_brace:
        try:
            return json.loads(stripped[first_brace : last_brace + 1])
        except ValueError:
            pass
    return None


def parse_im_llm_reply(
    raw_text: str,
    *,
    allowed_speakers: Sequence[str],
    allow_calls: bool = True,
) -> tuple[list[ParsedImReplyItem], ParsedImCallInvite | None]:
    """Parse structured IM JSON response or fall back gracefully to chat text."""
    fallback_speaker = allowed_speakers[0] if allowed_speakers else "Assistant"
    payload = _extract_json_payload(raw_text)

    raw_items: list[dict[str, Any]] = []
    if isinstance(payload, dict):
        dialog = payload.get("dialog")
        if isinstance(dialog, list):
            raw_items = [row for row in dialog if isinstance(row, dict)]
        elif any(k in payload for k in ("text", "speech", "call_invite")):
            raw_items = [payload]
    elif isinstance(payload, list):
        raw_items = [row for row in payload if isinstance(row, dict)]

    parsed_items: list[ParsedImReplyItem] = []
    call_invite: ParsedImCallInvite | None = None

    for row in raw_items[:4]:
        speaker = _match_allowed_speaker(
            str(row.get("name") or row.get("character_name") or row.get("speaker") or ""),
            allowed_speakers,
        )
        raw_body = str(row.get("text") if "text" in row else row.get("speech") or "").strip()
        raw_type = str(row.get("message_type") or row.get("messageType") or "text").strip().lower()
        msg_type = "voice" if raw_type == "voice" else "text"

        if allow_calls and call_invite is None:
            raw_call = str(row.get("call_invite") or "").strip().lower()
            if raw_call in {"voice", "video"}:
                call_invite = ParsedImCallInvite(
                    mode=raw_call,
                    caller=speaker or fallback_speaker,
                    reason=str(row.get("call_reason") or "").strip()[:240],
                )

        if raw_body:
            parsed_items.append(
                ParsedImReplyItem(
                    speaker=speaker or fallback_speaker,
                    text=raw_body,
                    message_type=msg_type,
                )
            )

    if not parsed_items and call_invite is None:
        cleaned = str(raw_text or "").strip()
        if cleaned:
            parsed_items.append(
                ParsedImReplyItem(speaker=fallback_speaker, text=cleaned, message_type="text")
            )

    return parsed_items, call_invite


__all__ = [
    "ImTemplateBinding",
    "ParsedImCallInvite",
    "ParsedImReplyItem",
    "build_im_llm_messages",
    "parse_im_llm_reply",
    "resolve_thread_template_context",
    "resolve_ui_locale",
]
