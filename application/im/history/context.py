"""Automatic template binding, prompt assembly, and XML history formatting for IM."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
import html
from pathlib import Path
from typing import Any

from ai.llm.template.integrations.localization import (
    _target_voice_display_name,
    _ui_voice_same_lang,
    translate_template,
)
from ai.llm.template.session.im import (
    IM_CALL_ACCEPTED_SPEC,
    IM_CALL_DECLINED_SPEC,
    IM_CONTEXT_SPEC,
    IM_PROACTIVE_SPEC,
    ImCallAcceptedPromptContext,
    ImCallDeclinedPromptContext,
    ImContextPromptContext,
    ImProactivePromptContext,
)
from application.chat.templates.serialization import (
    _parse_stored_template,
    _template_dir,
)
from application.im.protocol.xml_protocol import (
    ParsedImCallInvite,
    ParsedImReplyItem,
    parse_im_llm_reply,
)
from core.chat_history.models import build_compact_summary_message
from core.storage.stores.im_models import ImCompactCheckpoint, ImMessage, ImThread
from core.storage.stores.im_segments import (
    derive_alt_message,
    find_forward_segment,
    find_voice_segment,
    format_forward_for_llm,
    is_call_record_segments,
    is_voice_only_segments,
    normalize_onebot_segments,
)
from sdk.host.path_utils import safe_child_path
from sdk.lang import normalize_lang

_CALL_MARKER_PREFIX = "[Shinsekai:call|"
_MAX_IM_HISTORY_MESSAGES = 24


@dataclass(frozen=True, slots=True)
class ImTemplateBinding:
    """Resolved prompt template metadata automatically loaded when switching IM threads."""

    template_id: str = ""
    template_name: str = ""
    scenario: str = ""
    system: str = ""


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
                output_format="xml_v1",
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
            lines.append(f"[{name}]\n{setting}" if setting else f"[{name}]")
    else:
        for name in characters:
            lines.append(f"[{name}]")
    return "\n\n".join(lines)


def _escape_xml_text(value: str) -> str:
    return (
        str(value or "")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )


def _resolve_im_voice_translation_context(
    state: Any,
    characters: Sequence[str],
    locale: str,
) -> tuple[bool, str]:
    cfg_mgr = getattr(state, "config_manager", None)
    cfg = getattr(cfg_mgr, "config", None)
    if cfg_mgr is None or cfg is None:
        return False, ""
    getter = getattr(cfg_mgr, "get_character_by_name", None)
    char_pairs = [
        (name, getter(name) if callable(getter) else None)
        for name in characters
    ]
    if _ui_voice_same_lang(cfg_mgr, char_pairs):
        return False, ""
    target_name = _target_voice_display_name(
        cfg_mgr,
        lambda key, **kw: translate_template(key, locale=locale, **kw),
        char_pairs,
    )
    return bool(target_name), str(target_name or "")


def _segments_to_xml_body(entry: ImMessage) -> tuple[bool, str]:
    segs = normalize_onebot_segments(entry.segments)
    voice_seg = find_voice_segment(segs)
    voice_data = voice_seg.get("data") if isinstance(voice_seg, Mapping) else {}
    tr_text = (
        str(voice_data.get("translate") or "").strip()
        if isinstance(voice_data, Mapping)
        else ""
    )
    tr_suffix = f"<tr>{_escape_xml_text(tr_text)}</tr>" if tr_text else ""

    if is_voice_only_segments(segs) or entry.message_type == "voice":
        voice_text = (
            str(voice_data.get("text") or "").strip()
            if isinstance(voice_data, Mapping)
            else ""
        )
        spoken = voice_text or derive_alt_message(segs) or str(entry.content or "").strip()
        return (True, f"{_escape_xml_text(spoken)}{tr_suffix}") if spoken else (True, "")

    if segs:
        parts: list[str] = []
        for seg in segs:
            seg_type = seg.get("type")
            data = seg.get("data") if isinstance(seg.get("data"), Mapping) else {}
            if seg_type == "text":
                parts.append(_escape_xml_text(str(data.get("text") or "")))
            elif seg_type == "mention":
                target = str(data.get("name") or data.get("user_id") or "").strip()
                if target:
                    parts.append(f'<at target="{html.escape(target, quote=True)}"/>')
            elif seg_type == "mention_all":
                parts.append("<mention_all/>")
        joined = "".join(parts).strip()
        if joined:
            return False, f"{joined}{tr_suffix}"

    body_text = _escape_xml_text(str(entry.content or "").strip())
    return (False, f"{body_text}{tr_suffix}") if body_text else (False, "")


def format_im_assistant_history_xml(
    entries: Sequence[ImMessage],
    *,
    default_speaker: str = "Assistant",
) -> str:
    """Serialize consecutive assistant IM messages into clean ``<say>`` XML."""
    lines: list[str] = []
    for entry in entries:
        is_voice, xml_body = _segments_to_xml_body(entry)
        if not xml_body:
            continue
        speaker = html.escape(
            str(entry.speaker or default_speaker or "Assistant").strip(),
            quote=True,
        )
        voice_attr = ' voice="true"' if is_voice else ""
        lines.append(f'<say from="{speaker}"{voice_attr}>{xml_body}</say>')
    return "\n".join(lines)


def format_im_user_message_for_llm(entry: ImMessage) -> str:
    """Format one user IM message (from OneBot 12 segments or legacy columns) for LLM input."""
    segs = normalize_onebot_segments(entry.segments)
    if segs:
        fwd = find_forward_segment(segs)
        if fwd is not None:
            non_fwd = [s for s in segs if str(s.get("type") or "").lower() != "shinsekai.forward"]
            prefix = derive_alt_message(non_fwd) if non_fwd else ""
            fwd_text = format_forward_for_llm(fwd["data"])
            return f"{prefix}\n{fwd_text}".strip() if prefix else fwd_text
        return derive_alt_message(segs)
    text = str(entry.content or "").strip()
    labels = [
        f"[{str(item.get('kind') or 'file')}: {str(item.get('name') or 'attachment')}]"
        for item in (entry.attachments or ())
        if isinstance(item, Mapping)
    ]
    att_text = " ".join(labels)
    return "\n".join(part for part in (text, att_text) if part).strip()


def build_im_ephemeral_prompt(
    *,
    thread: ImThread,
    characters: Sequence[str],
    locale: str,
    call_accepted_mode: str = "",
    call_declined_mode: str = "",
    caller: str = "",
    proactive_idle_minutes: int | None = None,
    proactive_allow_calls: bool | None = None,
) -> dict[str, str] | None:
    """Build transient proactive/call-event user turn excluded from saved checkpoints."""
    if call_accepted_mode in {"voice", "video"}:
        prompt = IM_CALL_ACCEPTED_SPEC.render_user(
            ImCallAcceptedPromptContext(
                locale=locale,
                call_mode=call_accepted_mode,
                caller=caller or (characters[0] if characters else ""),
            )
        )
        return {"role": "user", "content": prompt} if prompt else None
    if call_declined_mode in {"voice", "video"}:
        prompt = IM_CALL_DECLINED_SPEC.render_user(
            ImCallDeclinedPromptContext(
                locale=locale,
                call_mode=call_declined_mode,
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
    call_declined_mode: str = "",
    checkpoint: ImCompactCheckpoint | None = None,
    include_seq_metadata: bool = False,
    include_ephemeral_prompt: bool = True,
    video_stage_catalog: str = "",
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

    needs_tr, target_voice_name = _resolve_im_voice_translation_context(
        state,
        characters,
        locale,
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
            needs_voice_translation=needs_tr,
            target_voice_name=target_voice_name,
            video_stage_catalog=video_stage_catalog,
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

    pending_role: str | None = None
    pending_user_parts: list[str] = []
    pending_assistant_entries: list[ImMessage] = []
    pending_max_seq = 0
    default_speaker = characters[0] if characters else "Assistant"

    def _flush_pending() -> None:
        nonlocal pending_role, pending_user_parts, pending_assistant_entries, pending_max_seq
        if pending_role == "user" and pending_user_parts:
            msg_item: dict[str, Any] = {"role": "user", "content": "\n".join(pending_user_parts)}
            if include_seq_metadata and pending_max_seq > 0:
                msg_item["_turn_seq"] = pending_max_seq
            messages.append(msg_item)
        elif pending_role == "assistant" and pending_assistant_entries:
            rendered = format_im_assistant_history_xml(
                pending_assistant_entries,
                default_speaker=default_speaker,
            )
            if rendered:
                msg_item = {"role": "assistant", "content": rendered}
                if include_seq_metadata and pending_max_seq > 0:
                    msg_item["_turn_seq"] = pending_max_seq
                messages.append(msg_item)
        pending_role = None
        pending_user_parts = []
        pending_assistant_entries = []
        pending_max_seq = 0

    for entry in entries:
        if (
            is_call_record_segments(entry.segments)
            or entry.message_type == "call_record"
            or entry.content.startswith(_CALL_MARKER_PREFIX)
        ):
            continue
        if entry.role == "user":
            joined = format_im_user_message_for_llm(entry)
            if joined:
                if pending_role != "user":
                    _flush_pending()
                    pending_role = "user"
                pending_user_parts.append(joined)
                pending_max_seq = max(pending_max_seq, int(entry.seq or 0))
        elif entry.role == "assistant":
            has_body = bool(
                str(entry.content or "").strip()
                or derive_alt_message(normalize_onebot_segments(entry.segments))
            )
            if has_body:
                if pending_role != "assistant":
                    _flush_pending()
                    pending_role = "assistant"
                pending_assistant_entries.append(entry)
                pending_max_seq = max(pending_max_seq, int(entry.seq or 0))

    _flush_pending()

    if include_ephemeral_prompt:
        ephemeral = build_im_ephemeral_prompt(
            thread=thread,
            characters=characters,
            locale=locale,
            call_accepted_mode=call_accepted_mode,
            call_declined_mode=call_declined_mode,
            caller=caller,
            proactive_idle_minutes=proactive_idle_minutes,
            proactive_allow_calls=proactive_allow_calls,
        )
        if ephemeral is not None:
            if messages and messages[-1].get("role") == "user":
                prev_text = str(messages[-1].get("content") or "").strip()
                ephem_text = str(ephemeral.get("content") or "").strip()
                messages[-1]["content"] = (
                    f"{prev_text}\n\n{ephem_text}" if prev_text else ephem_text
                )
            else:
                messages.append(ephemeral)

    return messages, binding


__all__ = [
    "ImTemplateBinding",
    "ParsedImCallInvite",
    "ParsedImReplyItem",
    "build_im_ephemeral_prompt",
    "build_im_llm_messages",
    "format_im_assistant_history_xml",
    "format_im_user_message_for_llm",
    "parse_im_llm_reply",
    "resolve_thread_template_context",
    "resolve_ui_locale",
]
