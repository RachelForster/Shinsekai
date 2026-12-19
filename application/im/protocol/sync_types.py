"""Synchronize Python IM Pydantic Wire DTOs to Frontend TypeScript contracts."""

from __future__ import annotations

import argparse
from collections.abc import Sequence
import json
from pathlib import Path
import types
from typing import Annotated, Any, Literal, Union, get_args, get_origin

from pydantic import BaseModel

from application.im.protocol.wire_models import (
    ImCallMode,
    ImCallRecordOutcome,
    ImCallRecordSegmentDataDto,
    ImCallRecordSegmentDto,
    ImChatType,
    ImCreateThreadInputDto,
    ImDetailType,
    ImEmptySegmentData,
    ImFileSegmentDataDto,
    ImFileSegmentDto,
    ImForwardItemDto,
    ImForwardMessagesInputDto,
    ImForwardMode,
    ImForwardResultDto,
    ImForwardSegmentDataDto,
    ImForwardSegmentDto,
    ImImageSegmentDataDto,
    ImImageSegmentDto,
    ImAttachmentDto,
    ImIncomingCallInviteDto,
    ImMentionAllSegmentDto,
    ImMentionSegmentDataDto,
    ImMentionSegmentDto,
    ImMessageDto,
    ImMessageSegmentDto,
    ImMessageSegmentUnion,
    ImProactiveResultDto,
    ImRecordCallInputDto,
    ImRecordCallResultDto,
    ImReplySegmentDataDto,
    ImReplySegmentDto,
    ImSendMessageInputDto,
    ImSendResultDto,
    ImStageActionSegmentDataDto,
    ImStageActionSegmentDto,
    ImStageEffectActionDto,
    ImStageEffectMode,
    ImTextSegmentDataDto,
    ImTextSegmentDto,
    ImThreadContextDto,
    ImThreadDetailDto,
    ImThreadSummaryDto,
    ImUpdateThreadInputDto,
    ImVoiceFrequency,
    ImVoiceSegmentDataDto,
    ImVoiceSegmentDto,
    ImWarmupResultDto,
)

REPO_ROOT = Path(__file__).resolve().parents[3]
FRONTEND_IM_TYPES_PATH = (
    REPO_ROOT / "frontend" / "src" / "shared" / "platform" / "slices" / "generatedImTypes.ts"
)

EXPORTED_IM_ALIASES: tuple[tuple[str, Any], ...] = (
    ("ImChatType", ImChatType),
    ("ImDetailType", ImDetailType),
    ("ImVoiceFrequency", ImVoiceFrequency),
    ("ImCallMode", ImCallMode),
    ("ImCallRecordOutcome", ImCallRecordOutcome),
    ("ImForwardMode", ImForwardMode),
    ("ImStageEffectMode", ImStageEffectMode),
    ("ImMessageSegment", ImMessageSegmentDto),
)

EXPORTED_IM_MODELS: tuple[tuple[type[BaseModel], str], ...] = (
    (ImAttachmentDto, "ImAttachment"),
    (ImTextSegmentDataDto, "ImTextSegmentData"),
    (ImMentionSegmentDataDto, "ImMentionSegmentData"),
    (ImImageSegmentDataDto, "ImImageSegmentData"),
    (ImFileSegmentDataDto, "ImFileSegmentData"),
    (ImVoiceSegmentDataDto, "ImVoiceSegmentData"),
    (ImReplySegmentDataDto, "ImReplySegmentData"),
    (ImCallRecordSegmentDataDto, "ImCallRecordSegmentData"),
    (ImForwardItemDto, "ImForwardItem"),
    (ImForwardSegmentDataDto, "ImForwardSegmentData"),
    (ImStageEffectActionDto, "ImStageEffectAction"),
    (ImStageActionSegmentDataDto, "ImStageActionSegmentData"),
    (ImTextSegmentDto, "ImTextSegment"),
    (ImMentionSegmentDto, "ImMentionSegment"),
    (ImMentionAllSegmentDto, "ImMentionAllSegment"),
    (ImImageSegmentDto, "ImImageSegment"),
    (ImFileSegmentDto, "ImFileSegment"),
    (ImVoiceSegmentDto, "ImVoiceSegment"),
    (ImReplySegmentDto, "ImReplySegment"),
    (ImCallRecordSegmentDto, "ImCallRecordSegment"),
    (ImForwardSegmentDto, "ImForwardSegment"),
    (ImStageActionSegmentDto, "ImStageActionSegment"),
    (ImThreadSummaryDto, "ImThreadSummary"),
    (ImMessageDto, "ImMessage"),
    (ImThreadContextDto, "ImThreadContext"),
    (ImThreadDetailDto, "ImThreadDetail"),
    (ImIncomingCallInviteDto, "ImIncomingCallInvite"),
    (ImSendResultDto, "ImSendResult"),
    (ImProactiveResultDto, "ImProactiveResult"),
    (ImForwardResultDto, "ImForwardResult"),
    (ImRecordCallResultDto, "ImRecordCallResult"),
    (ImCreateThreadInputDto, "ImCreateThreadInput"),
    (ImUpdateThreadInputDto, "ImUpdateThreadInput"),
    (ImSendMessageInputDto, "ImSendMessageInput"),
    (ImForwardMessagesInputDto, "ImForwardMessagesInput"),
    (ImRecordCallInputDto, "ImRecordCallInput"),
    (ImWarmupResultDto, "ImWarmupResult"),
)

MODEL_TS_NAMES: dict[type[BaseModel], str] = dict(EXPORTED_IM_MODELS)

# Fields omitted via exclude_none or optional in request payloads (rendered as `field?: T`).
NON_NULLABLE_OPTIONAL_FIELDS: dict[type[BaseModel], frozenset[str]] = {
    ImMentionSegmentDataDto: frozenset({"name"}),
    ImImageSegmentDataDto: frozenset({"name", "path", "url"}),
    ImFileSegmentDataDto: frozenset({"name", "path", "url"}),
    ImVoiceSegmentDataDto: frozenset({"url", "duration_ms", "text", "translate", "read"}),
    ImForwardItemDto: frozenset({"created_at", "forward"}),
    ImForwardSegmentDataDto: frozenset({"source_thread_id"}),
    ImStageEffectActionDto: frozenset(
        {
            "keyword",
            "audio_url",
            "image_url",
            "image_duration_ms",
            "ambient_key",
            "ambient_url",
            "ambient_layer",
            "ambient_audio_url",
        }
    ),
    ImStageActionSegmentDataDto: frozenset(
        {
            "speaker",
            "sprite_index",
            "motion",
            "motion_duration_ms",
            "background_path",
            "background_transition",
            "effect",
            "leave_speakers",
        }
    ),
    ImSendResultDto: frozenset({"voiceWarning"}),
    ImProactiveResultDto: frozenset({"voiceWarning"}),
    ImForwardResultDto: frozenset({"voiceWarning"}),
    ImForwardMessagesInputDto: frozenset({"mode", "comment"}),
    ImWarmupResultDto: frozenset({"warming"}),
    ImCreateThreadInputDto: frozenset(
        {
            "title",
            "chatType",
            "playerCharacter",
            "templateId",
            "templateName",
            "systemPrompt",
            "topic",
            "voiceFrequency",
            "proactiveEnabled",
            "proactiveIntervalSec",
            "proactiveAllowCalls",
            "memoryEnabled",
        }
    ),
    ImUpdateThreadInputDto: frozenset(
        {
            "title",
            "chatType",
            "characters",
            "playerCharacter",
            "templateId",
            "templateName",
            "systemPrompt",
            "topic",
            "voiceFrequency",
            "proactiveEnabled",
            "proactiveIntervalSec",
            "proactiveAllowCalls",
            "memoryEnabled",
            "unreadCount",
        }
    ),
    ImSendMessageInputDto: frozenset({"message", "text", "attachments", "callMode", "caller"}),
    ImRecordCallInputDto: frozenset({"caller"}),
}

# Fields intentionally nullable on the wire (`field?: T | null`).
NULLABLE_OPTIONAL_FIELDS: dict[type[BaseModel], frozenset[str]] = {
    ImSendResultDto: frozenset({"userMessage", "incomingCall"}),
    ImProactiveResultDto: frozenset({"incomingCall"}),
    ImForwardResultDto: frozenset({"incomingCall"}),
}


def _strip_none_union(annotation: Any) -> Any:
    origin = get_origin(annotation)
    if origin not in (Union, types.UnionType):
        return annotation
    non_none = [arg for arg in get_args(annotation) if arg is not type(None)]
    if len(non_none) == 1:
        return non_none[0]
    return Union[tuple(non_none)]


def _alias_name(annotation: Any) -> str | None:
    if annotation == ImMessageSegmentDto or annotation == ImMessageSegmentUnion:
        return "ImMessageSegment"
    for name, alias_type in EXPORTED_IM_ALIASES:
        if annotation == alias_type:
            return name
    return None


def _annotation_to_ts(annotation: Any, *, allow_named_alias: bool = True) -> str:
    if annotation == ImEmptySegmentData:
        return "Record<string, never>"
    if allow_named_alias:
        aliased = _alias_name(annotation)
        if aliased is not None:
            return aliased

    origin = get_origin(annotation)
    if origin is Annotated:
        args = get_args(annotation)
        if len(args) > 1 and args[1] == "Record<string, never>":
            return "Record<string, never>"
        return _annotation_to_ts(args[0], allow_named_alias=allow_named_alias)
    if annotation is Any:
        return "unknown"
    if annotation is type(None):
        return "null"
    if annotation is bool:
        return "boolean"
    if annotation in (int, float):
        return "number"
    if annotation is str:
        return "string"
    if isinstance(annotation, type) and issubclass(annotation, BaseModel):
        if annotation not in MODEL_TS_NAMES:
            raise TypeError(f"Unmapped Pydantic wire DTO for TS sync: {annotation!r}")
        return MODEL_TS_NAMES[annotation]
    if origin is Literal:
        args = get_args(annotation)
        if not args:
            raise TypeError(f"Empty Literal annotation is unsupported: {annotation!r}")
        return " | ".join(json.dumps(arg, ensure_ascii=False) for arg in args)
    if origin in (Union, types.UnionType):
        parts: list[str] = []
        for arg in get_args(annotation):
            rendered = _annotation_to_ts(arg, allow_named_alias=True)
            if rendered not in parts:
                parts.append(rendered)
        if not parts:
            raise TypeError(f"Empty Union annotation is unsupported: {annotation!r}")
        return " | ".join(parts)
    if origin in (list, tuple, set, frozenset, Sequence):
        args = get_args(annotation)
        if len(args) != 1:
            raise TypeError(f"Sequence annotation must specify 1 type arg: {annotation!r}")
        elem = _annotation_to_ts(args[0], allow_named_alias=True)
        return f"({elem})[]" if " | " in elem else f"{elem}[]"
    raise TypeError(f"Unsupported type annotation for IM TS sync: {annotation!r}")


def _format_ts_type_alias(alias_name: str, rhs: str) -> str:
    single = f"export type {alias_name} = {rhs};"
    if len(single) <= 120 or " | " not in rhs:
        return single
    members = rhs.split(" | ")
    lines = [f"export type {alias_name} ="]
    for idx, member in enumerate(members):
        suffix = ";" if idx == len(members) - 1 else ""
        lines.append(f"  | {member}{suffix}")
    return "\n".join(lines)


def render_im_types_ts() -> str:
    """Render TypeScript types and interfaces matching Prettier configuration."""
    blocks = ["/* Auto-generated by python -m application.im.protocol.sync_types. Do not edit manually. */"]
    for alias_name, alias_type in EXPORTED_IM_ALIASES:
        ts_rhs = _annotation_to_ts(alias_type, allow_named_alias=False)
        blocks.append(_format_ts_type_alias(alias_name, ts_rhs))

    for model_cls, interface_name in EXPORTED_IM_MODELS:
        non_null_opt = NON_NULLABLE_OPTIONAL_FIELDS.get(model_cls, frozenset())
        nullable_opt = NULLABLE_OPTIONAL_FIELDS.get(model_cls, frozenset())
        unknown_overrides = (non_null_opt | nullable_opt) - set(model_cls.model_fields)
        if unknown_overrides:
            raise ValueError(
                f"Optional field overrides missing from {model_cls.__name__}: {sorted(unknown_overrides)}"
            )
        lines = [f"export interface {interface_name} {{"]
        for field_name, field_info in model_cls.model_fields.items():
            is_non_null_opt = field_name in non_null_opt
            is_nullable_opt = field_name in nullable_opt
            opt = "?" if (is_non_null_opt or is_nullable_opt) else ""
            metadata = tuple(getattr(field_info, "metadata", ()) or ())
            if "Record<string, never>" in metadata:
                ts_type = "Record<string, never>"
            else:
                ann = (
                    _strip_none_union(field_info.annotation)
                    if is_non_null_opt
                    else field_info.annotation
                )
                ts_type = _annotation_to_ts(ann, allow_named_alias=True)
            lines.append(f"  {field_name}{opt}: {ts_type};")
        lines.append("}")
        blocks.append("\n".join(lines))

    return "\n\n".join(blocks) + "\n"


def sync_im_types(*, check: bool = False, types_path: Path | None = None) -> bool:
    """Generate or verify ``generatedImTypes.ts`` against Pydantic wire models."""
    target = types_path or FRONTEND_IM_TYPES_PATH
    rendered = render_im_types_ts().replace("\r\n", "\n")
    if check:
        if not target.is_file():
            return False
        current = target.read_text(encoding="utf-8").replace("\r\n", "\n")
        return current == rendered
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(rendered.encode("utf-8"))
    return True


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Generate or verify frontend generatedImTypes.ts from IM Pydantic wire models.",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Exit non-zero if generatedImTypes.ts is out of sync.",
    )
    args = parser.parse_args(argv)
    if not sync_im_types(check=args.check):
        raise SystemExit(
            f"{FRONTEND_IM_TYPES_PATH} is out of sync with application/im/protocol/wire_models.py; "
            "run: python -m application.im.protocol.sync_types"
        )
    return 0


__all__ = [
    "EXPORTED_IM_ALIASES",
    "EXPORTED_IM_MODELS",
    "FRONTEND_IM_TYPES_PATH",
    "NON_NULLABLE_OPTIONAL_FIELDS",
    "NULLABLE_OPTIONAL_FIELDS",
    "main",
    "render_im_types_ts",
    "sync_im_types",
]

if __name__ == "__main__":
    raise SystemExit(main())
