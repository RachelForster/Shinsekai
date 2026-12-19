"""Pure OneBot 12 message segment constructors, normalizers, and legacy mappers."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
import re
from typing import Any

from core.storage.stores.im_forward_segments import (
    ONEBOT_FORWARD_SEGMENT_TYPE, find_forward_segment, format_forward_alt,
    format_forward_for_llm, make_forward_segment, normalize_forward_segment_data,
)
from core.storage.stores.im_stage_segments import (
    ONEBOT_STAGE_ACTION_SEGMENT_TYPE, find_stage_action_segment,
    make_stage_action_segment, normalize_stage_action_data,
)

ONEBOT_CALL_RECORD_SEGMENT_TYPE = "shinsekai.call_record"
ONEBOT_CALL_MODES: frozenset[str] = frozenset({"voice", "video"})
ONEBOT_CALL_OUTCOMES: frozenset[str] = frozenset({"ended", "missed", "declined", "cancelled"})
ONEBOT_SEGMENT_TYPES: frozenset[str] = frozenset(
    {"text", "mention", "mention_all", "image", "voice", "file", "reply", ONEBOT_CALL_RECORD_SEGMENT_TYPE, ONEBOT_FORWARD_SEGMENT_TYPE, ONEBOT_STAGE_ACTION_SEGMENT_TYPE}
)

_CALL_RECORD_RE = re.compile(
    r"^\s*(?:[^：:\n]{1,36}[：:]\s*)?\[Shinsekai:call\|(voice|video)\|(ended|missed|declined|cancelled)\|(\d+)\|([^\]]*)\]\s*$"
)


def parse_legacy_call_record_marker(text: str | None) -> dict[str, Any] | None:
    """Parse ``[Shinsekai:call|mode|outcome|duration_sec|caller]`` marker if present."""
    match = _CALL_RECORD_RE.match(str(text or ""))
    if not match:
        return None
    return {
        "mode": "video" if match.group(1) == "video" else "voice",
        "outcome": match.group(2),
        "duration_sec": max(0, int(match.group(3))),
        "caller": match.group(4).strip(),
    }


def format_call_record_alt(mode: str, outcome: str, duration_sec: int, caller: str = "") -> str:
    """Format canonical alt text for a ``shinsekai.call_record`` segment."""
    clean_mode = "video" if str(mode or "").strip().lower() == "video" else "voice"
    raw_outcome = str(outcome or "").strip().lower()
    clean_outcome = raw_outcome if raw_outcome in ONEBOT_CALL_OUTCOMES else "ended"
    seconds = max(0, int(duration_sec or 0))
    clean_caller = (
        str(caller or "")
        .replace("|", "/")
        .replace("\r", " ")
        .replace("\n", " ")
        .strip()[:80]
    )
    return f"[Shinsekai:call|{clean_mode}|{clean_outcome}|{seconds}|{clean_caller}]"


def make_text_segment(text: str) -> dict[str, Any]:
    return {"type": "text", "data": {"text": str(text)}}


def make_mention_segment(user_id: str, *, name: str = "") -> dict[str, Any]:
    uid = str(user_id or "").strip()
    clean_name = str(name or "").strip()
    data: dict[str, Any] = {"user_id": uid}
    if clean_name and clean_name != uid:
        data["name"] = clean_name
    return {"type": "mention", "data": data}


def make_mention_all_segment() -> dict[str, Any]:
    return {"type": "mention_all", "data": {}}


def make_image_segment(
    file_id: str,
    *,
    name: str = "",
    path: str = "",
    url: str = "",
) -> dict[str, Any]:
    data: dict[str, Any] = {"file_id": str(file_id or name or path or "").strip()}
    if str(name or "").strip():
        data["name"] = str(name).strip()
    if str(path or "").strip():
        data["path"] = str(path).strip()
    if str(url or "").strip():
        data["url"] = str(url).strip()
    return {"type": "image", "data": data}


def make_file_segment(
    file_id: str,
    *,
    name: str = "",
    path: str = "",
    url: str = "",
) -> dict[str, Any]:
    data: dict[str, Any] = {"file_id": str(file_id or name or path or "").strip()}
    if str(name or "").strip():
        data["name"] = str(name).strip()
    if str(path or "").strip():
        data["path"] = str(path).strip()
    if str(url or "").strip():
        data["url"] = str(url).strip()
    return {"type": "file", "data": data}


def make_voice_segment(
    file_id: str,
    *,
    duration_ms: int = 0,
    read: bool = False,
    text: str = "",
    translate: str = "",
    url: str = "",
) -> dict[str, Any]:
    data: dict[str, Any] = {
        "file_id": str(file_id or "").strip(),
        "read": bool(read),
    }
    if str(url or "").strip():
        data["url"] = str(url).strip()
    if int(duration_ms or 0) > 0:
        data["duration_ms"] = int(duration_ms)
    if str(text or "").strip():
        data["text"] = str(text).strip()
    if str(translate or "").strip():
        data["translate"] = str(translate).strip()
    return {"type": "voice", "data": data}


def make_reply_segment(message_id: str) -> dict[str, Any]:
    return {"type": "reply", "data": {"message_id": str(message_id or "").strip()}}


def make_call_record_segment(
    mode: str,
    outcome: str,
    duration_sec: int,
    caller: str = "",
) -> dict[str, Any]:
    clean_mode = "video" if str(mode or "").strip().lower() == "video" else "voice"
    raw_outcome = str(outcome or "").strip().lower()
    clean_outcome = raw_outcome if raw_outcome in ONEBOT_CALL_OUTCOMES else "ended"
    return {
        "type": ONEBOT_CALL_RECORD_SEGMENT_TYPE,
        "data": {
            "mode": clean_mode,
            "outcome": clean_outcome,
            "duration_sec": max(0, int(duration_sec or 0)),
            "caller": str(caller or "").strip()[:80],
        },
    }


def _normalize_single_segment(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, Mapping):
        return None
    seg_type = str(raw.get("type") or "").strip().lower()
    raw_data = raw.get("data")
    data = raw_data if isinstance(raw_data, Mapping) else {}

    if seg_type == "text":
        text = str(data.get("text") or "")
        return make_text_segment(text) if text else None
    if seg_type == "mention":
        uid = str(data.get("user_id") or "").strip()
        if not uid:
            return None
        return make_mention_segment(uid, name=str(data.get("name") or "").strip())
    if seg_type == "mention_all":
        return make_mention_all_segment()
    if seg_type == "image":
        name = str(data.get("name") or "").strip()
        path = str(data.get("path") or "").strip()
        url = str(data.get("url") or "").strip()
        fid = str(data.get("file_id") or path or name or "").strip()
        return make_image_segment(fid, name=name, path=path, url=url) if (fid or name or path) else None
    if seg_type == "file":
        name = str(data.get("name") or "").strip()
        path = str(data.get("path") or "").strip()
        url = str(data.get("url") or "").strip()
        fid = str(data.get("file_id") or path or name or "").strip()
        return make_file_segment(fid, name=name, path=path, url=url) if (fid or name or path) else None
    if seg_type == "voice":
        fid = str(data.get("file_id") or "").strip()
        if not fid:
            return None
        try:
            dur = int(data.get("duration_ms") or 0)
        except (TypeError, ValueError):
            dur = 0
        return make_voice_segment(
            fid,
            duration_ms=dur,
            read=bool(data.get("read", False)),
            text=str(data.get("text") or "").strip(),
            translate=str(data.get("translate") or "").strip(),
            url=str(data.get("url") or "").strip(),
        )
    if seg_type == "reply":
        mid = str(data.get("message_id") or "").strip()
        return make_reply_segment(mid) if mid else None
    if seg_type == ONEBOT_CALL_RECORD_SEGMENT_TYPE:
        try:
            dur_sec = int(data.get("duration_sec") or 0)
        except (TypeError, ValueError):
            dur_sec = 0
        return make_call_record_segment(str(data.get("mode") or "voice"), str(data.get("outcome") or "ended"), dur_sec, str(data.get("caller") or ""))
    if seg_type == ONEBOT_FORWARD_SEGMENT_TYPE:
        fwd = normalize_forward_segment_data(data)
        return {"type": ONEBOT_FORWARD_SEGMENT_TYPE, "data": fwd} if fwd is not None else None
    if seg_type == ONEBOT_STAGE_ACTION_SEGMENT_TYPE:
        stage_data = normalize_stage_action_data(data)
        return {"type": ONEBOT_STAGE_ACTION_SEGMENT_TYPE, "data": stage_data} if stage_data is not None else None
    return None


def normalize_onebot_segments(raw: Any) -> list[dict[str, Any]]:
    """Validate and normalize a raw sequence of OneBot 12 message segment dicts."""
    if not isinstance(raw, Sequence) or isinstance(raw, (str, bytes)):
        return []
    out: list[dict[str, Any]] = []
    for item in raw:
        normalized = _normalize_single_segment(item)
        if normalized is not None:
            out.append(normalized)
    return out


def derive_segments_from_legacy(
    *,
    content: str = "",
    message_type: str = "text",
    voice_id: str = "",
    voice_url: str = "",
    voice_duration_ms: int = 0,
    voice_read: bool = False,
    attachments: Sequence[Mapping[str, Any]] = (),
    speaker: str = "",
) -> list[dict[str, Any]]:
    """Derive canonical OneBot 12 segments from legacy flat ``ImMessage`` columns."""
    clean_type = str(message_type or "text").strip().lower()
    clean_content = str(content or "")
    parsed_call = parse_legacy_call_record_marker(clean_content)
    if clean_type == "call_record" or parsed_call is not None:
        info = parsed_call or {
            "mode": "voice",
            "outcome": "ended",
            "duration_sec": 0,
            "caller": str(speaker or "").strip(),
        }
        return [
            make_call_record_segment(
                info["mode"],
                info["outcome"],
                int(info["duration_sec"]),
                str(info["caller"] or speaker or ""),
            )
        ]

    clean_voice_id = str(voice_id or "").strip()
    if clean_type == "voice" and clean_voice_id:
        return [
            make_voice_segment(
                clean_voice_id,
                duration_ms=int(voice_duration_ms or 0),
                read=bool(voice_read),
                text=clean_content.strip(),
                url=str(voice_url or "").strip(),
            )
        ]

    segments: list[dict[str, Any]] = []
    if clean_content.strip():
        segments.append(make_text_segment(clean_content))
    for raw_att in attachments or ():
        if not isinstance(raw_att, Mapping):
            continue
        kind = "image" if str(raw_att.get("kind") or "").strip().lower() == "image" else "file"
        name = str(raw_att.get("name") or "").strip()
        path = str(raw_att.get("path") or "").strip()
        file_id = path or name
        if not file_id:
            continue
        if kind == "image":
            segments.append(make_image_segment(file_id, name=name or file_id, path=path))
        else:
            segments.append(make_file_segment(file_id, name=name or file_id, path=path))
    if clean_voice_id:
        segments.append(
            make_voice_segment(
                clean_voice_id,
                duration_ms=int(voice_duration_ms or 0),
                read=bool(voice_read),
                url=str(voice_url or "").strip(),
            )
        )
    return segments


_NO_SPACE_BEFORE_AT: tuple[str, ...] = (
    " ",
    "\n",
    "\t",
    "，",
    "。",
    "！",
    "？",
    "：",
    "；",
    "、",
    "（",
    "「",
    "『",
    "【",
    "(",
)


def _derive_inline_and_media_parts(
    segments: Sequence[Mapping[str, Any]],
) -> tuple[str, list[str], dict[str, Any] | None, dict[str, Any] | None]:
    inline_parts: list[str] = []
    media_labels: list[str] = []
    voice_data: dict[str, Any] | None = None
    call_data: dict[str, Any] | None = None

    for seg in segments:
        seg_type = str(seg.get("type") or "").strip().lower()
        data = seg.get("data") if isinstance(seg.get("data"), Mapping) else {}
        if seg_type == "text":
            txt = str(data.get("text") or "")
            if txt:
                inline_parts.append(txt)
        elif seg_type == "mention":
            label = str(data.get("name") or data.get("user_id") or "").strip()
            if label:
                prefix = " " if inline_parts and not inline_parts[-1].endswith(_NO_SPACE_BEFORE_AT) else ""
                inline_parts.append(f"{prefix}@{label}")
        elif seg_type == "mention_all":
            prefix = " " if inline_parts and not inline_parts[-1].endswith(_NO_SPACE_BEFORE_AT) else ""
            inline_parts.append(f"{prefix}@all")
        elif seg_type == "image":
            label = str(data.get("name") or data.get("file_id") or "image").strip()
            media_labels.append(f"[image: {label}]")
        elif seg_type == "file":
            label = str(data.get("name") or data.get("file_id") or "file").strip()
            media_labels.append(f"[file: {label}]")
        elif seg_type == "voice" and voice_data is None:
            voice_data = dict(data)
        elif seg_type == ONEBOT_CALL_RECORD_SEGMENT_TYPE and call_data is None:
            call_data = dict(data)

    return "".join(inline_parts).strip(), media_labels, voice_data, call_data


def derive_alt_message(segments: Sequence[Mapping[str, Any]]) -> str:
    """Render OneBot 12 ``alt_message`` plain-text fallback from segments."""
    inline_text, media_labels, voice_data, call_data = _derive_inline_and_media_parts(segments)
    if call_data is not None:
        return format_call_record_alt(str(call_data.get("mode") or "voice"), str(call_data.get("outcome") or "ended"), int(call_data.get("duration_sec") or 0), str(call_data.get("caller") or ""))
    parts: list[str] = []
    if inline_text:
        parts.append(inline_text)
    if media_labels:
        parts.append(" ".join(media_labels))
    if not parts:
        fwd = find_forward_segment(segments)
        if fwd is not None:
            return format_forward_alt(fwd["data"])
    if not parts and voice_data is not None:
        transcript = str(voice_data.get("text") or "").strip()
        return transcript or "[voice]"
    return " ".join(parts).strip()


def find_voice_segment(segments: Sequence[Mapping[str, Any]]) -> dict[str, Any] | None:
    for seg in segments:
        if str(seg.get("type") or "").strip().lower() == "voice" and isinstance(seg.get("data"), Mapping):
            return {"type": "voice", "data": dict(seg["data"])}
    return None


def is_voice_only_segments(segments: Sequence[Mapping[str, Any]]) -> bool:
    return (
        len(segments) > 0
        and any(str(s.get("type") or "").lower() == "voice" for s in segments)
        and not any(
            str(s.get("type") or "").lower() in {"text", "mention", "mention_all", "image", "file"}
            for s in segments
        )
    )


def is_call_record_segments(segments: Sequence[Mapping[str, Any]]) -> bool:
    return any(str(s.get("type") or "").lower() == ONEBOT_CALL_RECORD_SEGMENT_TYPE for s in segments)


def mark_voice_segments_read(segments: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    updated: list[dict[str, Any]] = []
    for seg in segments:
        seg_type = str(seg.get("type") or "").strip().lower()
        data = dict(seg.get("data")) if isinstance(seg.get("data"), Mapping) else {}
        if seg_type == "voice":
            data["read"] = True
        updated.append({"type": seg_type, "data": data})
    return updated


def sync_legacy_fields_from_segments(
    segments: Sequence[Mapping[str, Any]],
    *,
    fallback_content: str = "",
) -> dict[str, Any]:
    """Extract legacy SQLite columns from canonical OneBot 12 segments."""
    inline_text, _media_labels, voice_data, call_data = _derive_inline_and_media_parts(segments)
    attachments: list[dict[str, Any]] = []
    for seg in segments:
        seg_type = str(seg.get("type") or "").strip().lower()
        if seg_type not in {"image", "file"}:
            continue
        data = seg.get("data") if isinstance(seg.get("data"), Mapping) else {}
        fid = str(data.get("file_id") or "").strip()
        name = str(data.get("name") or fid).strip()
        path = str(data.get("path") or fid).strip()
        attachments.append({"kind": seg_type, "name": name, "path": path})

    if call_data is not None:
        return {
            "content": format_call_record_alt(
                str(call_data.get("mode") or "voice"),
                str(call_data.get("outcome") or "ended"),
                int(call_data.get("duration_sec") or 0),
                str(call_data.get("caller") or ""),
            ),
            "message_type": "call_record",
            "voice_id": "",
            "voice_url": "",
            "voice_duration_ms": 0,
            "voice_read": False,
            "attachments": [],
        }

    voice_only = is_voice_only_segments(segments)
    voice_id = str(voice_data.get("file_id") or "").strip() if voice_data else ""
    voice_url = str(voice_data.get("url") or "").strip() if voice_data else ""
    voice_duration_ms = int(voice_data.get("duration_ms") or 0) if voice_data else 0
    voice_read = bool(voice_data.get("read", False)) if voice_data else False
    voice_text = str(voice_data.get("text") or "").strip() if voice_data else ""
    fwd = find_forward_segment(segments) if not (inline_text or voice_text or attachments) else None
    content = inline_text or voice_text or (format_forward_alt(fwd["data"]) if fwd is not None else "") or (str(fallback_content or "") if not attachments else "")
    return {
        "content": content,
        "message_type": "voice" if voice_only else "text",
        "voice_id": voice_id,
        "voice_url": voice_url,
        "voice_duration_ms": voice_duration_ms,
        "voice_read": voice_read,
        "attachments": attachments,
    }


__all__ = [
    "ONEBOT_CALL_MODES",
    "ONEBOT_CALL_OUTCOMES",
    "ONEBOT_CALL_RECORD_SEGMENT_TYPE",
    "ONEBOT_FORWARD_SEGMENT_TYPE",
    "ONEBOT_STAGE_ACTION_SEGMENT_TYPE",
    "ONEBOT_SEGMENT_TYPES",
    "derive_alt_message",
    "derive_segments_from_legacy",
    "find_forward_segment",
    "find_stage_action_segment",
    "find_voice_segment",
    "format_call_record_alt",
    "format_forward_alt",
    "format_forward_for_llm",
    "is_call_record_segments",
    "is_voice_only_segments",
    "make_call_record_segment",
    "make_file_segment",
    "make_forward_segment",
    "make_image_segment",
    "make_mention_all_segment",
    "make_mention_segment",
    "make_reply_segment",
    "make_stage_action_segment",
    "make_text_segment",
    "make_voice_segment",
    "mark_voice_segments_read",
    "normalize_onebot_segments",
    "parse_legacy_call_record_marker",
    "sync_legacy_fields_from_segments",
]
