"""OneBot 12 Pydantic Wire DTOs and segment converters for IM contracts."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Annotated, Any, Literal, Union

from pydantic import BaseModel, ConfigDict, Field

from core.storage.stores.im_forward_segments import MAX_FORWARD_DEPTH
from core.storage.stores.im_segments import (
    ONEBOT_CALL_RECORD_SEGMENT_TYPE,
    ONEBOT_FORWARD_SEGMENT_TYPE,
    ONEBOT_STAGE_ACTION_SEGMENT_TYPE,
    normalize_onebot_segments,
)
from core.storage.stores.im_stage_segments import normalize_stage_action_data

ImChatType = Literal["dm", "group"]
ImDetailType = Literal["private", "group"]
ImVoiceFrequency = Literal["off", "rare", "occasional", "frequent"]
ImCallMode = Literal["voice", "video"]
ImCallRecordOutcome = Literal["ended", "missed", "declined", "cancelled"]
ImForwardMode = Literal["single", "merged"]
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


class ImForwardItemDto(_ImWireModel):
    sender: str
    text: str
    created_at: int | None = None
    forward: ImForwardSegmentDataDto | None = None


class ImForwardSegmentDataDto(_ImWireModel):
    title: str
    items: list[ImForwardItemDto]
    source_thread_id: str | None = None


class ImForwardSegmentDto(_ImWireModel):
    type: Literal["shinsekai.forward"] = "shinsekai.forward"
    data: ImForwardSegmentDataDto


ImStageEffectMode = Literal[
    "once",
    "loop",
    "stop",
    "ambient",
    "ambient_stop",
    "ambient_stop_all",
    "expose",
    "shelter",
    "leave",
]


class ImStageEffectActionDto(_ImWireModel):
    mode: ImStageEffectMode
    keyword: str | None = None
    audio_url: str | None = None
    image_url: str | None = None
    image_duration_ms: int | None = None
    ambient_key: str | None = None
    ambient_url: str | None = None
    ambient_layer: Literal["back", "front"] | None = None
    ambient_audio_url: str | None = None


class ImStageActionSegmentDataDto(_ImWireModel):
    speaker: str | None = None
    sprite_index: int | None = None
    motion: str | None = None
    motion_duration_ms: int | None = None
    background_path: str | None = None
    background_transition: str | None = None
    effect: ImStageEffectActionDto | None = None
    leave_speakers: list[str] | None = None


class ImStageActionSegmentDto(_ImWireModel):
    type: Literal["shinsekai.stage_action"] = "shinsekai.stage_action"
    data: ImStageActionSegmentDataDto


ImForwardItemDto.model_rebuild()
ImForwardSegmentDataDto.model_rebuild()


ImMessageSegmentUnion = Union[
    ImTextSegmentDto,
    ImMentionSegmentDto,
    ImMentionAllSegmentDto,
    ImImageSegmentDto,
    ImFileSegmentDto,
    ImVoiceSegmentDto,
    ImReplySegmentDto,
    ImCallRecordSegmentDto,
    ImForwardSegmentDto,
    ImStageActionSegmentDto,
]

ImMessageSegmentDto = Annotated[ImMessageSegmentUnion, Field(discriminator="type")]


def _forward_data_to_dto(
    data: Mapping[str, Any],
    *,
    depth: int = 0,
) -> ImForwardSegmentDataDto | None:
    raw_items = data.get("items") or ()
    fwd_items: list[ImForwardItemDto] = []
    for it in raw_items:
        if not isinstance(it, Mapping):
            continue
        nested_dto: ImForwardSegmentDataDto | None = None
        if depth < MAX_FORWARD_DEPTH and isinstance(it.get("forward"), Mapping):
            nested_dto = _forward_data_to_dto(it["forward"], depth=depth + 1)
        text = str(it.get("text") or "").strip()
        if not text and nested_dto is None:
            continue
        created_raw = it.get("created_at")
        fwd_items.append(
            ImForwardItemDto(
                sender=str(it.get("sender") or ""),
                text=text or f"[Forward: {nested_dto.title}]" if nested_dto else text,
                created_at=(
                    int(created_raw)
                    if isinstance(created_raw, (int, float)) and created_raw > 0
                    else None
                ),
                forward=nested_dto,
            )
        )
    if not fwd_items:
        return None
    return ImForwardSegmentDataDto(
        title=str(data.get("title") or "Chat History"),
        items=fwd_items,
        source_thread_id=str(data.get("source_thread_id") or "").strip() or None,
    )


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
        elif seg_type == ONEBOT_FORWARD_SEGMENT_TYPE:
            fwd_dto = _forward_data_to_dto(data)
            if fwd_dto is not None:
                dtos.append(ImForwardSegmentDto(data=fwd_dto))
        elif seg_type == ONEBOT_STAGE_ACTION_SEGMENT_TYPE:
            stage_data = normalize_stage_action_data(data)
            if stage_data is not None:
                effect_raw = stage_data.get("effect")
                effect_dto = ImStageEffectActionDto(**effect_raw) if isinstance(effect_raw, Mapping) else None
                dtos.append(
                    ImStageActionSegmentDto(
                        data=ImStageActionSegmentDataDto(
                            speaker=stage_data.get("speaker"),
                            sprite_index=stage_data.get("sprite_index"),
                            motion=stage_data.get("motion"),
                            motion_duration_ms=stage_data.get("motion_duration_ms"),
                            background_path=stage_data.get("background_path"),
                            background_transition=stage_data.get("background_transition"),
                            effect=effect_dto,
                            leave_speakers=stage_data.get("leave_speakers"),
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
    "ImForwardItemDto",
    "ImForwardMode",
    "ImForwardSegmentDataDto",
    "ImForwardSegmentDto",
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
    "ImStageActionSegmentDataDto",
    "ImStageActionSegmentDto",
    "ImStageEffectActionDto",
    "ImStageEffectMode",
    "ImTextSegmentDataDto",
    "ImTextSegmentDto",
    "ImVoiceFrequency",
    "ImVoiceSegmentDataDto",
    "ImVoiceSegmentDto",
    "_ImWireModel",
    "segments_to_wire_dtos",
]
