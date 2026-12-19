"""Legacy JSON reply fallback parser kept outside the primary XML IM parser."""

from __future__ import annotations

from collections.abc import Callable, Sequence
import json
import re
from typing import Any

_JSON_FENCE_RE = re.compile(r"```(?:json)?\s*(.*?)```", re.IGNORECASE | re.DOTALL)


def extract_json_payload(raw_text: str) -> Any:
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
    first_brace, last_brace = stripped.find("{"), stripped.rfind("}")
    if first_brace != -1 and last_brace > first_brace:
        try:
            return json.loads(stripped[first_brace : last_brace + 1])
        except ValueError:
            pass
    return None


def parse_json_reply(
    raw_text: str,
    *,
    allowed_speakers: Sequence[str],
    allow_calls: bool,
    match_speaker: Callable[[str, Sequence[str]], str],
    make_text_seg: Callable[[str], dict[str, Any]],
    item_factory: Callable[..., Any],
    call_factory: Callable[..., Any],
) -> tuple[bool, list[Any], Any | None, bool]:
    payload = extract_json_payload(raw_text)
    if payload is None:
        return False, [], None, False

    fallback_speaker = allowed_speakers[0] if allowed_speakers else "Assistant"
    raw_items: list[dict[str, Any]] = []
    json_silent = False
    if isinstance(payload, dict):
        json_silent = bool(payload.get("silent") or payload.get("no_reply"))
        matched_list = next(
            (payload.get(k) for k in ("dialog", "messages", "replies") if isinstance(payload.get(k), list)),
            None,
        )
        if matched_list is not None:
            raw_items = [row for row in matched_list if isinstance(row, dict)]
        elif any(k in payload for k in ("text", "speech", "content", "message", "reply", "call_invite")):
            raw_items = [payload]
    elif isinstance(payload, list):
        raw_items = [row for row in payload if isinstance(row, dict)]

    parsed_items: list[Any] = []
    call_invite: Any | None = None
    for row in raw_items[:4]:
        speaker = match_speaker(
            str(row.get("name") or row.get("character_name") or row.get("speaker") or ""),
            allowed_speakers,
        ) or fallback_speaker
        raw_body = next(
            (
                str(row.get(k)).strip()
                for k in ("text", "speech", "content", "message", "reply")
                if isinstance(row.get(k), str) and str(row.get(k)).strip()
            ),
            "",
        )
        raw_type = str(row.get("message_type") or row.get("messageType") or "text").strip().lower()
        msg_type = "voice" if raw_type == "voice" else "text"
        if allow_calls and call_invite is None:
            raw_call = str(row.get("call_invite") or "").strip().lower()
            if raw_call in {"voice", "video"}:
                call_invite = call_factory(
                    mode=raw_call,
                    caller=speaker,
                    reason=str(row.get("call_reason") or "").strip()[:240],
                )
        if raw_body:
            parsed_items.append(
                item_factory(
                    speaker=speaker,
                    text=raw_body,
                    message_type=msg_type,
                    translate=str(row.get("translate") or row.get("tr") or "").strip(),
                    segments=(make_text_seg(raw_body),),
                )
            )
    return True, parsed_items, call_invite, json_silent


__all__ = ["extract_json_payload", "parse_json_reply"]
