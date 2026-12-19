"""OneBot 12 Pydantic Wire DTOs and segment converters for IM contracts."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Annotated, Any, Literal, Union

from pydantic import BaseModel, ConfigDict, Field

from core.storage.stores.im_segments import (
    ONEBOT_CALL_RECORD_SEGMENT_TYPE,
    normalize_onebot_segments,
)

ImChatType = Literal["dm", "group"]
ImDetailType = Literal["private", "group"]
ImVoiceFrequency = Literal["off", "rare", "occasional", "frequent"]
ImCallMode = Literal["voice", "video"]
ImCallRecordOutcome = Literal["ended", "missed", "declined", "cancelled"]
ImMessageRole = Literal["user", "assistant", "system"]
ImAttachmentKind = Literal["file", "image"]
ImEmptySegmentData = Annotated[dict[str, Any], "Record<string, never>"]


class _ImWireModel(BaseModel):
    """Base model for HTTP wire DTOs serialized cleanly with camelCase field names."""

    model_config = ConfigDict(extra="ignore")

    def to_wire(self) -> dict[str, Any]:
        """Serialize to JSON-ready dict, omitting unset None fields."""
        return self.model_dump(mode="json", exclude_none=True)


class ImTextSegmentDataDto(_ImWireModel):
    text: str


class ImMentionSegmentDataDto(_ImWireModel):
    user_id: str
    name: str | None = None


class ImImageSegmentDataDto(_ImWireModel):
    file_id: str
    name: str | None = None
    path: str | None = None
    url: str | None = None


class ImFileSegmentDataDto(_ImWireModel):
    file_id: str
    name: str | None = None
    path: str | None = None
    url: str | None = None


class ImVoiceSegmentDataDto(_ImWireModel):
    file_id: str
    url: str | None = None
    duration_ms: int | None = None
    text: str | None = None
    translate: str | None = None
    read: bool | None = None


class ImReplySegmentDataDto(_ImWireModel):
    message_id: str


class ImCallRecordSegmentDataDto(_ImWireModel):
    mode: ImCallMode
    outcome: ImCallRecordOutcome
    duration_sec: int
    caller: str


class ImTextSegmentDto(_ImWireModel):
    type: Literal["text"] = "text"
    data: ImTextSegmentDataDto


class ImMentionSegmentDto(_ImWireModel):
    type: Literal["mention"] = "mention"
    data: ImMentionSegmentDataDto


class ImMentionAllSegmentDto(_ImWireModel):
    type: Literal["mention_all"] = "mention_all"
    data: ImEmptySegmentData = Field(default_factory=dict)


class ImImageSegmentDto(_ImWireModel):
    type: Literal["image"] = "image"
    data: ImImageSegmentDataDto


class ImFileSegmentDto(_ImWireModel):
    type: Literal["file"] = "file"
    data: ImFileSegmentDataDto


class ImVoiceSegmentDto(_ImWireModel):
    type: Literal["voice"] = "voice"
    data: ImVoiceSegmentDataDto


class ImReplySegmentDto(_ImWireModel):
    type: Literal["reply"] = "reply"
    data: ImReplySegmentDataDto


class ImCallRecordSegmentDto(_ImWireModel):
    type: Literal["shinsekai.call_record"] = "shinsekai.call_record"
    data: ImCallRecordSegmentDataDto


ImMessageSegmentUnion = Union[
    ImTextSegmentDto,
    ImMentionSegmentDto,
    ImMentionAllSegmentDto,
    ImImageSegmentDto,
    ImFileSegmentDto,
    ImVoiceSegmentDto,
    ImReplySegmentDto,
    ImCallRecordSegmentDto,
]

ImMessageSegmentDto = Annotated[ImMessageSegmentUnion, Field(discriminator="type")]


def segments_to_wire_dtos(raw_segments: Sequence[Mapping[str, Any]]) -> list[ImMessageSegmentDto]:
    """Convert normalized storage segment dicts into typed OneBot 12 Wire DTOs."""
    normalized = normalize_onebot_segments(raw_segments)
    dtos: list[ImMessageSegmentDto] = []
    for seg in normalized:
        seg_type = seg.get("type")
        data = seg.get("data") or {}
        if seg_type == "text":
            dtos.append(ImTextSegmentDto(data=ImTextSegmentDataDto(text=str(data.get("text") or ""))))
        elif seg_type == "mention":
            uid = str(data.get("user_id") or "").strip()
            name = str(data.get("name") or "").strip() or None
            if uid:
                dtos.append(ImMentionSegmentDto(data=ImMentionSegmentDataDto(user_id=uid, name=name)))
        elif seg_type == "mention_all":
            dtos.append(ImMentionAllSegmentDto(data={}))
        elif seg_type == "image":
            dtos.append(
                ImImageSegmentDto(
                    data=ImImageSegmentDataDto(
                        file_id=str(data.get("file_id") or ""),
                        name=str(data.get("name") or "").strip() or None,
                        path=str(data.get("path") or "").strip() or None,
                        url=str(data.get("url") or "").strip() or None,
                    )
                )
            )
        elif seg_type == "file":
            dtos.append(
                ImFileSegmentDto(
                    data=ImFileSegmentDataDto(
                        file_id=str(data.get("file_id") or ""),
                        name=str(data.get("name") or "").strip() or None,
                        path=str(data.get("path") or "").strip() or None,
                        url=str(data.get("url") or "").strip() or None,
                    )
                )
            )
        elif seg_type == "voice":
            raw_dur = int(data.get("duration_ms") or 0)
            dtos.append(
                ImVoiceSegmentDto(
                    data=ImVoiceSegmentDataDto(
                        file_id=str(data.get("file_id") or ""),
                        url=str(data.get("url") or "").strip() or None,
                        duration_ms=raw_dur if raw_dur > 0 else None,
                        text=str(data.get("text") or "").strip() or None,
                        translate=str(data.get("translate") or "").strip() or None,
                        read=bool(data.get("read", False)),
                    )
                )
            )
        elif seg_type == "reply":
            mid = str(data.get("message_id") or "").strip()
            if mid:
                dtos.append(ImReplySegmentDto(data=ImReplySegmentDataDto(message_id=mid)))
        elif seg_type == ONEBOT_CALL_RECORD_SEGMENT_TYPE:
            mode: ImCallMode = "video" if str(data.get("mode") or "") == "video" else "voice"
            raw_outcome = str(data.get("outcome") or "ended")
            outcome: ImCallRecordOutcome = (
                raw_outcome
                if raw_outcome in ("ended", "missed", "declined", "cancelled")
                else "ended"  # type: ignore[assignment]
            )
            dtos.append(
                ImCallRecordSegmentDto(
                    data=ImCallRecordSegmentDataDto(
                        mode=mode,
                        outcome=outcome,
                        duration_sec=max(0, int(data.get("duration_sec") or 0)),
                        caller=str(data.get("caller") or ""),
                    )
                )
            )
    return dtos


__all__ = [
    "ImAttachmentKind",
    "ImCallMode",
    "ImCallRecordOutcome",
    "ImCallRecordSegmentDataDto",
    "ImCallRecordSegmentDto",
    "ImChatType",
    "ImDetailType",
    "ImEmptySegmentData",
    "ImFileSegmentDataDto",
    "ImFileSegmentDto",
    "ImImageSegmentDataDto",
    "ImImageSegmentDto",
    "ImMentionAllSegmentDto",
    "ImMentionSegmentDataDto",
    "ImMentionSegmentDto",
    "ImMessageRole",
    "ImMessageSegmentDto",
    "ImMessageSegmentUnion",
    "ImReplySegmentDataDto",
    "ImReplySegmentDto",
    "ImTextSegmentDataDto",
    "ImTextSegmentDto",
    "ImVoiceFrequency",
    "ImVoiceSegmentDataDto",
    "ImVoiceSegmentDto",
    "_ImWireModel",
    "segments_to_wire_dtos",
]
