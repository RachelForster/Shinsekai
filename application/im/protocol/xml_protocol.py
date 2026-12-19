"""Tolerant XML protocol parser and compact unpacker for IM LLM replies."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
import html
import re
from typing import Any

from application.im.protocol.legacy_json_reply import parse_json_reply as _parse_json_reply_impl
from application.im.protocol.xml_stage_attrs import PendingStageDirectives
from core.storage.stores.im_segments import (
    derive_alt_message,
    make_mention_all_segment,
    make_mention_segment,
    make_reply_segment,
    make_text_segment,
)

_THINK_BLOCK_RE = re.compile(r"<(think|cot)(?:\s[^>]*)?>.*?</\1\s*>", re.IGNORECASE | re.DOTALL)
_CODE_FENCE_RE = re.compile(r"^\s*```(?:[a-zA-Z0-9_-]+)?\s*(.*?)```\s*$", re.DOTALL)
_EMPTY_FENCE_RE = re.compile(r"^```(?:[a-zA-Z0-9_-]+)?\s*```$", re.DOTALL)
_TRANSLATE_RE = re.compile(
    r"<(?:tr|translate)\b[^>]*>(.*?)</(?:tr|translate)\s*>",
    re.IGNORECASE | re.DOTALL,
)
_UNCLOSED_TRANSLATE_RE = re.compile(
    r"<(?:tr|translate)\b[^>]*>(.*)$",
    re.IGNORECASE | re.DOTALL,
)
_ATTR_RE = re.compile(
    r"""([a-zA-Z_][a-zA-Z0-9_:-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?"""
)
_BLOCK_TAG_OPEN_RE = re.compile(
    r"<(/?)(say|speak|voice|call|silent|noreply|no_reply|pass|im|messages|dialog|response|script|performance|scene|bgm|cg|stat|leave|choice)(?=[\s/>]|$)",
    re.IGNORECASE,
)
_INLINE_TAG_OPEN_RE = re.compile(
    r"<(/?)(at|mention|mention_all|at_all|reply|br)(?=[\s/>]|$)",
    re.IGNORECASE,
)
_MENTION_ALL_TARGETS: frozenset[str] = frozenset({"all", "@all", "全体成员", "所有人", "everyone"})

_DIALOG_TAGS: frozenset[str] = frozenset({"say", "speak", "voice"})
_SILENT_TAGS: frozenset[str] = frozenset({"silent", "noreply", "no_reply", "pass"})
_WRAPPER_TAGS: frozenset[str] = frozenset({"im", "messages", "dialog", "response", "script", "performance"})
_IGNORED_STAGE_TAGS: frozenset[str] = frozenset({"scene", "bgm", "cg", "stat", "leave", "choice"})


@dataclass(frozen=True, slots=True)
class ParsedImReplyItem:
    """Normalized reply bubble produced by the LLM for an IM turn."""

    speaker: str
    text: str
    message_type: str = "text"
    translate: str = ""
    segments: tuple[dict[str, Any], ...] = ()
    sprite: str = ""
    motion: str = ""
    effect: str = ""
    scene_sprite: str = ""
    scene_transition: str = ""
    leave_speakers: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class ParsedImCallInvite:
    """Optional incoming call decision emitted alongside a reply."""

    mode: str
    caller: str
    reason: str = ""


@dataclass(frozen=True, slots=True)
class ParsedImReply:
    """Normalized result of parsing one IM LLM completion."""

    items: tuple[ParsedImReplyItem, ...] = ()
    call_invite: ParsedImCallInvite | None = None
    silent: bool = False


def _match_allowed_speaker(candidate: str, allowed_speakers: Sequence[str]) -> str:
    clean = str(candidate or "").strip()
    if not allowed_speakers or clean in allowed_speakers:
        return clean
    low = clean.casefold()
    for name in allowed_speakers:
        if name.casefold() == low:
            return name
    return allowed_speakers[0]


def _find_tag_end(text: str, start: int) -> tuple[int | None, bool, str]:
    """Find unquoted closing ``>`` of a tag starting at ``start``."""
    in_quote: str | None = None
    index = start + 1
    length = len(text)
    while index < length:
        ch = text[index]
        if in_quote:
            if ch == in_quote:
                in_quote = None
        elif ch in ('"', "'"):
            in_quote = ch
        elif ch == ">":
            before = text[start + 1 : index].rstrip()
            self_closing = before.endswith("/")
            attr_slice = before[:-1] if self_closing else before
            parts = attr_slice.strip().split(None, 1)
            return index + 1, self_closing, parts[1] if len(parts) > 1 else ""
        index += 1
    return None, False, ""


def _parse_attrs(attr_str: str) -> dict[str, str]:
    attrs: dict[str, str] = {}
    if not attr_str.strip():
        return attrs
    for match in _ATTR_RE.finditer(attr_str):
        val = match.group(2) if match.group(2) is not None else match.group(3)
        if val is None:
            val = match.group(4)
        attrs[match.group(1).lower()] = html.unescape(val) if val is not None else "true"
    return attrs


def _strip_reasoning_and_fence(raw_text: str) -> str:
    cleaned = _THINK_BLOCK_RE.sub("", str(raw_text or "")).strip()
    fence = _CODE_FENCE_RE.fullmatch(cleaned)
    return fence.group(1).strip() if fence else cleaned


def _trim_inline_segments(segments: list[dict[str, Any]]) -> tuple[dict[str, Any], ...]:
    trimmed = list(segments)
    while trimmed and trimmed[0]["type"] == "text":
        leading = trimmed[0]["data"]["text"].lstrip()
        if leading:
            trimmed[0] = make_text_segment(leading)
            break
        trimmed.pop(0)
    while trimmed and trimmed[-1]["type"] == "text":
        trailing = trimmed[-1]["data"]["text"].rstrip()
        if trailing:
            trimmed[-1] = make_text_segment(trailing)
            break
        trimmed.pop()
    return tuple(trimmed)


def _extract_translate(body: str, attrs: dict[str, str]) -> tuple[str, str]:
    """Split ``<tr>...</tr>`` TTS translation from visible bubble body."""
    parts = [html.unescape(m.group(1).strip()) for m in _TRANSLATE_RE.finditer(body)]
    cleaned = _TRANSLATE_RE.sub("", body)
    unclosed = _UNCLOSED_TRANSLATE_RE.search(cleaned)
    if unclosed is not None:
        tail = html.unescape(unclosed.group(1).strip())
        if tail:
            parts.append(tail)
        cleaned = cleaned[: unclosed.start()]
    translate_text = " ".join(part for part in parts if part).strip()
    if not translate_text:
        translate_text = (attrs.get("translate") or attrs.get("tr") or "").strip()
    return cleaned.strip(), translate_text


def _parse_inline_segments(body: str) -> tuple[str, tuple[dict[str, Any], ...]]:
    """Parse inline ``<at>`` / ``<mention>`` / ``<reply>`` tags inside ``<say>`` body."""
    segments: list[dict[str, Any]] = []
    pos, length = 0, len(body)

    while pos < length:
        match = _INLINE_TAG_OPEN_RE.search(body, pos)
        if match is None:
            tail = html.unescape(body[pos:])
            if tail:
                segments.append(make_text_segment(tail))
            break
        if match.start() > pos:
            lead = html.unescape(body[pos : match.start()])
            if lead:
                segments.append(make_text_segment(lead))

        is_close = bool(match.group(1))
        tag_name = match.group(2).lower()
        tag_end, self_closing, attr_str = _find_tag_end(body, match.start())
        if tag_end is None:
            rest = html.unescape(body[match.start() :])
            if rest:
                segments.append(make_text_segment(rest))
            break
        if is_close:
            pos = tag_end
            continue

        inner, next_pos = "", tag_end
        if tag_name not in {"mention_all", "at_all", "br"} and not self_closing:
            close_match = re.search(rf"</{tag_name}\s*>", body[tag_end:], re.IGNORECASE)
            if close_match is not None:
                inner = body[tag_end : tag_end + close_match.start()].strip()
                next_pos = tag_end + close_match.end()

        attrs = _parse_attrs(attr_str)
        if tag_name in {"mention_all", "at_all"}:
            segments.append(make_mention_all_segment())
        elif tag_name == "br":
            segments.append(make_text_segment("\n"))
        elif tag_name in {"at", "mention"}:
            raw_target = (
                attrs.get("target")
                or attrs.get("user_id")
                or attrs.get("user")
                or attrs.get("id")
                or attrs.get("name")
                or html.unescape(inner)
                or ""
            ).strip()
            clean_target = raw_target.lstrip("@").strip()
            raw_name = (attrs.get("name") or html.unescape(inner) or "").strip().lstrip("@").strip()
            if clean_target.lower() in _MENTION_ALL_TARGETS or raw_target.lower() in _MENTION_ALL_TARGETS:
                segments.append(make_mention_all_segment())
            elif clean_target:
                segments.append(make_mention_segment(clean_target, name=raw_name))
        elif tag_name == "reply":
            msg_id = (attrs.get("message_id") or attrs.get("id") or attrs.get("target") or "").strip()
            if msg_id:
                segments.append(make_reply_segment(msg_id))
        pos = next_pos

    clean_segs = _trim_inline_segments(segments)
    return derive_alt_message(clean_segs), clean_segs


def _extract_xml_reply(
    cleaned_text: str,
    *,
    allowed_speakers: Sequence[str],
    allow_calls: bool,
    allow_stage_directives: bool = False,
) -> tuple[bool, list[ParsedImReplyItem], ParsedImCallInvite | None, bool]:
    fallback_speaker = allowed_speakers[0] if allowed_speakers else "Assistant"
    items: list[ParsedImReplyItem] = []
    call_invite: ParsedImCallInvite | None = None
    stage_buf = PendingStageDirectives()
    saw_im_tag = False
    saw_silent = False
    pos, length = 0, len(cleaned_text)

    while pos < length:
        match = _BLOCK_TAG_OPEN_RE.search(cleaned_text, pos)
        if match is None:
            break
        is_close = bool(match.group(1))
        tag_name = match.group(2).lower()
        tag_end, self_closing, attr_str = _find_tag_end(cleaned_text, match.start())
        if tag_end is None:
            break
        if is_close or tag_name in _WRAPPER_TAGS:
            pos = tag_end
            continue

        attrs = _parse_attrs(attr_str)
        body, next_pos = "", tag_end
        if not self_closing:
            close_match = re.search(rf"</{tag_name}\s*>", cleaned_text[tag_end:], re.IGNORECASE)
            next_open = _BLOCK_TAG_OPEN_RE.search(cleaned_text, tag_end)
            if close_match is not None and (
                next_open is None or (tag_end + close_match.start()) <= next_open.start()
            ):
                body = cleaned_text[tag_end : tag_end + close_match.start()]
                next_pos = tag_end + close_match.end()
            elif next_open is not None:
                body = cleaned_text[tag_end : next_open.start()]
                next_pos = next_open.start()
            else:
                body, next_pos = cleaned_text[tag_end:], length

        pos = next_pos
        if tag_name in _SILENT_TAGS:
            saw_im_tag = True
            saw_silent = True
            continue
        if tag_name in _IGNORED_STAGE_TAGS:
            saw_im_tag = True
            if allow_stage_directives and tag_name == "scene":
                stage_buf.record_scene(attrs)
            elif allow_stage_directives and tag_name == "leave":
                stage_buf.record_leave(
                    attrs,
                    allowed_speakers=allowed_speakers,
                    match_speaker=_match_allowed_speaker,
                )
            continue
        if tag_name == "call":
            saw_im_tag = True
            if allow_calls and call_invite is None:
                raw_mode = (attrs.get("mode") or attrs.get("type") or "voice").strip().lower()
                raw_caller = attrs.get("from") or attrs.get("caller") or attrs.get("name") or ""
                caller = _match_allowed_speaker(raw_caller, allowed_speakers) or fallback_speaker
                reason = html.unescape((attrs.get("reason") or body or "").strip())[:240]
                call_invite = ParsedImCallInvite(
                    mode="video" if raw_mode == "video" else "voice",
                    caller=caller,
                    reason=reason,
                )
            continue
        if tag_name in _DIALOG_TAGS:
            saw_im_tag = True
            if len(items) >= 4:
                continue
            raw_speaker = (
                attrs.get("from") or attrs.get("name") or attrs.get("speaker") or attrs.get("char") or ""
            )
            speaker = _match_allowed_speaker(raw_speaker, allowed_speakers) or fallback_speaker
            raw_voice = (attrs.get("voice") or "").strip().lower()
            raw_type = (attrs.get("type") or attrs.get("kind") or "").strip().lower()
            is_voice = tag_name == "voice" or raw_type == "voice" or raw_voice in {"true", "1", "yes"}
            msg_type = "voice" if is_voice else "text"
            clean_body, translate_text = _extract_translate(body.strip(), attrs)
            alt_text, inline_segs = _parse_inline_segments(clean_body)
            if not inline_segs and translate_text:
                alt_text = translate_text
                inline_segs = (make_text_segment(translate_text),)
            spoken = alt_text.strip() if msg_type == "voice" else alt_text
            if spoken if msg_type == "voice" else inline_segs:
                item_segs = (make_text_segment(spoken),) if msg_type == "voice" else inline_segs
                stage_kwargs = stage_buf.consume_for_say(attrs) if allow_stage_directives else {}
                items.append(
                    ParsedImReplyItem(
                        speaker=speaker,
                        text=spoken,
                        message_type=msg_type,
                        translate=translate_text,
                        segments=item_segs,
                        **stage_kwargs,
                    )
                )

    if allow_stage_directives:
        stage_buf.flush_trailing_onto_last(items)
    return saw_im_tag, items, call_invite, saw_silent


def _parse_json_reply(
    raw_text: str,
    *,
    allowed_speakers: Sequence[str],
    allow_calls: bool,
) -> tuple[bool, list[ParsedImReplyItem], ParsedImCallInvite | None, bool]:
    return _parse_json_reply_impl(
        raw_text,
        allowed_speakers=allowed_speakers,
        allow_calls=allow_calls,
        match_speaker=_match_allowed_speaker,
        make_text_seg=make_text_segment,
        item_factory=ParsedImReplyItem,
        call_factory=ParsedImCallInvite,
    )


def parse_im_llm_reply_result(
    raw_text: str,
    *,
    allowed_speakers: Sequence[str],
    allow_calls: bool = True,
    allow_stage_directives: bool = False,
) -> ParsedImReply:
    """Parse natural XML IM reply tags (including ``<silent/>``), with JSON and plain-text fallbacks."""
    cleaned = _strip_reasoning_and_fence(raw_text)
    if not cleaned:
        return ParsedImReply()

    saw_xml, xml_items, xml_call, saw_silent = _extract_xml_reply(
        cleaned,
        allowed_speakers=allowed_speakers,
        allow_calls=allow_calls,
        allow_stage_directives=allow_stage_directives,
    )
    if saw_xml:
        return ParsedImReply(
            items=tuple(xml_items),
            call_invite=xml_call,
            silent=bool(saw_silent and not xml_items and xml_call is None),
        )

    is_json, json_items, json_call, json_silent = _parse_json_reply(
        cleaned,
        allowed_speakers=allowed_speakers,
        allow_calls=allow_calls,
    )
    if is_json:
        return ParsedImReply(
            items=tuple(json_items),
            call_invite=json_call,
            silent=bool(json_silent and not json_items and json_call is None),
        )

    if _EMPTY_FENCE_RE.fullmatch(cleaned):
        return ParsedImReply()

    fallback_speaker = allowed_speakers[0] if allowed_speakers else "Assistant"
    item = ParsedImReplyItem(
        speaker=fallback_speaker,
        text=cleaned,
        message_type="text",
        segments=(make_text_segment(cleaned),),
    )
    return ParsedImReply(items=(item,))


def parse_im_llm_reply(
    raw_text: str,
    *,
    allowed_speakers: Sequence[str],
    allow_calls: bool = True,
) -> tuple[list[ParsedImReplyItem], ParsedImCallInvite | None]:
    """Compatibility wrapper returning ``(items, call_invite)`` without ``silent``."""
    parsed = parse_im_llm_reply_result(raw_text, allowed_speakers=allowed_speakers, allow_calls=allow_calls)
    return list(parsed.items), parsed.call_invite


def unpack_im_assistant_history_to_lines(text: str, fallback_speaker: str) -> str:
    """Unpack XML or legacy JSON assistant history into ``speaker: text`` lines for extraction."""
    cleaned = _strip_reasoning_and_fence(text)
    if not cleaned:
        return ""
    saw_xml, xml_items, _, _ = _extract_xml_reply(cleaned, allowed_speakers=(), allow_calls=False)
    if saw_xml and xml_items:
        return "\n".join(f"{item.speaker or fallback_speaker}: {item.text}" for item in xml_items if item.text)

    is_json, json_items, _, _ = _parse_json_reply(cleaned, allowed_speakers=(), allow_calls=False)
    if is_json and json_items:
        return "\n".join(f"{item.speaker or fallback_speaker}: {item.text}" for item in json_items if item.text)

    prefix_match = re.match(r"^\[([^\]]{1,64})\]:\s*(.+)$", cleaned, re.DOTALL)
    if prefix_match:
        return f"{prefix_match.group(1).strip()}: {prefix_match.group(2).strip()}"
    return f"{fallback_speaker}: {cleaned}"


__all__ = [
    "ParsedImCallInvite",
    "ParsedImReply",
    "ParsedImReplyItem",
    "parse_im_llm_reply",
    "parse_im_llm_reply_result",
    "unpack_im_assistant_history_to_lines",
]
