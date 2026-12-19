"""Single Source of Truth (SSOT) Pydantic Wire DTOs for HTTP IM API contracts."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime, timezone
import math
from typing import Any

from application.im.protocol.onebot_models import (
    ImAttachmentKind,
    ImCallMode,
    ImCallRecordOutcome,
    ImCallRecordSegmentDataDto,
    ImCallRecordSegmentDto,
    ImChatType,
    ImDetailType,
    ImEmptySegmentData,
    ImFileSegmentDataDto,
    ImFileSegmentDto,
    ImForwardItemDto,
    ImForwardMode,
    ImForwardSegmentDataDto,
    ImForwardSegmentDto,
    ImImageSegmentDataDto,
    ImImageSegmentDto,
    ImMentionAllSegmentDto,
    ImMentionSegmentDataDto,
    ImMentionSegmentDto,
    ImMessageRole,
    ImMessageSegmentDto,
    ImMessageSegmentUnion,
    ImReplySegmentDataDto,
    ImReplySegmentDto,
    ImStageActionSegmentDataDto,
    ImStageActionSegmentDto,
    ImStageEffectActionDto,
    ImStageEffectMode,
    ImTextSegmentDataDto,
    ImTextSegmentDto,
    ImVoiceFrequency,
    ImVoiceSegmentDataDto,
    ImVoiceSegmentDto,
    _ImWireModel,
    segments_to_wire_dtos,
)
from core.storage.stores.im_models import (
    DEFAULT_IM_PROACTIVE_INTERVAL_SEC,
    ImMessage,
    ImThread,
    clamp_im_proactive_interval,
    normalize_im_chat_type,
    normalize_im_voice_frequency,
)
from core.storage.stores.im_segments import (
    derive_alt_message,
    derive_segments_from_legacy,
    normalize_onebot_segments,
)

_VALID_ROLES: frozenset[str] = frozenset({"user", "assistant", "system"})


def timestamp_to_ms(value: Any, *, fallback: int = 0) -> int:
    """Convert epoch seconds/ms or ISO-8601 strings to integer epoch milliseconds."""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if math.isfinite(value) and value > 0:
            return int(round(value * 1000)) if value < 1e11 else int(round(value))
        return fallback
    clean = str(value or "").strip()
    if not clean:
        return fallback
    iso_candidate = f"{clean[:-1]}+00:00" if clean.endswith(("Z", "z")) else clean
    try:
        parsed = datetime.fromisoformat(iso_candidate)
    except ValueError:
        try:
            numeric = float(clean)
        except ValueError:
            return fallback
        if math.isfinite(numeric) and numeric > 0:
            return int(round(numeric * 1000)) if numeric < 1e11 else int(round(numeric))
        return fallback
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return max(0, int(round(parsed.timestamp() * 1000)))


class ImAttachmentDto(_ImWireModel):
    kind: ImAttachmentKind
    name: str
    path: str

    @classmethod
    def from_raw(cls, raw: Mapping[str, Any]) -> ImAttachmentDto:
        kind: ImAttachmentKind = (
            "image" if str(raw.get("kind") or "").strip().lower() == "image" else "file"
        )
        return cls(
            kind=kind,
            name=str(raw.get("name") or ""),
            path=str(raw.get("path") or ""),
        )


class ImThreadSummaryDto(_ImWireModel):
    id: str
    title: str
    chatType: ImChatType
    characters: list[str]
    playerCharacter: str
    templateId: str
    templateName: str
    topic: str
    systemPrompt: str
    voiceFrequency: ImVoiceFrequency
    proactiveEnabled: bool
    proactiveIntervalSec: int
    proactiveAllowCalls: bool
    memoryEnabled: bool = True
    lastPreview: str
    unreadCount: int
    createdAt: int
    updatedAt: int
    lastMessageAt: int

    @classmethod
    def from_thread(cls, thread: ImThread) -> ImThreadSummaryDto:
        updated_ms = timestamp_to_ms(thread.updated_at, fallback=0)
        created_ms = timestamp_to_ms(thread.created_at, fallback=updated_ms)
        chat_type: ImChatType = (
            "group"
            if normalize_im_chat_type(thread.chat_type, thread.characters) == "group"
            else "dm"
        )
        freq = normalize_im_voice_frequency(thread.voice_frequency)
        voice_freq: ImVoiceFrequency = (
            freq if freq in ("off", "rare", "occasional", "frequent") else "occasional"  # type: ignore[assignment]
        )
        last_preview = thread.last_message_preview
        return cls(
            id=thread.id,
            title=thread.title,
            chatType=chat_type,
            characters=list(thread.characters),
            playerCharacter=thread.player_character,
            templateId=thread.template_id,
            templateName=thread.template_name,
            topic=thread.topic,
            systemPrompt=thread.system_prompt,
            voiceFrequency=voice_freq,
            proactiveEnabled=bool(thread.proactive_enabled),
            proactiveIntervalSec=clamp_im_proactive_interval(thread.proactive_interval_sec),
            proactiveAllowCalls=bool(thread.proactive_allow_calls),
            memoryEnabled=bool(thread.memory_enabled),
            lastPreview=last_preview,
            unreadCount=max(0, int(thread.unread_count or 0)),
            createdAt=created_ms,
            updatedAt=updated_ms,
            lastMessageAt=updated_ms if last_preview else 0,
        )


class ImMessageDto(_ImWireModel):
    """Canonical OneBot 12 message payload on the IM bridge wire."""

    id: str
    threadId: str
    seq: int
    role: ImMessageRole
    detailType: ImDetailType
    userId: str
    sender: str
    message: list[ImMessageSegmentDto]
    altMessage: str
    createdAt: int

    @classmethod
    def from_message(
        cls,
        msg: ImMessage,
        *,
        detail_type: ImDetailType = "private",
    ) -> ImMessageDto:
        role: ImMessageRole = (
            msg.role if msg.role in _VALID_ROLES else "assistant"  # type: ignore[assignment]
        )
        raw_segments = normalize_onebot_segments(msg.segments)
        if not raw_segments:
            raw_segments = derive_segments_from_legacy(
                content=msg.content,
                message_type=msg.message_type,
                voice_id=msg.voice_id,
                voice_url=msg.voice_url,
                voice_duration_ms=msg.voice_duration_ms,
                voice_read=msg.voice_read,
                attachments=msg.attachments,
                speaker=msg.speaker,
            )
        seg_dtos = segments_to_wire_dtos(raw_segments)
        alt_message = derive_alt_message(raw_segments) or str(msg.content or "")
        clean_sender = str(msg.speaker or "").strip()
        if clean_sender:
            user_id = clean_sender
        elif role == "user":
            user_id = "__self__"
        elif role == "system":
            user_id = "system"
        else:
            user_id = "assistant"
        return cls(
            id=msg.id,
            threadId=msg.thread_id,
            seq=int(msg.seq),
            role=role,
            detailType=detail_type,
            userId=user_id,
            sender=clean_sender,
            message=seg_dtos,
            altMessage=alt_message,
            createdAt=timestamp_to_ms(msg.created_at, fallback=0),
        )


class ImThreadContextDto(_ImWireModel):
    templateId: str
    templateName: str
    templateScenario: str
    hasCustomSystemPrompt: bool
    sharedMemoryAvailable: bool
    sharedMemoryStatus: str
    ttsConfigured: bool
    ttsProvider: str
    defaultBackgroundPath: str = ""


class ImThreadDetailDto(_ImWireModel):
    thread: ImThreadSummaryDto
    messages: list[ImMessageDto]
    context: ImThreadContextDto


class ImIncomingCallInviteDto(_ImWireModel):
    mode: ImCallMode
    caller: str
    reason: str


class ImSendResultDto(_ImWireModel):
    thread: ImThreadSummaryDto
    userMessage: ImMessageDto | None = None
    appendedMessages: list[ImMessageDto]
    recalledMemoryCount: int
    incomingCall: ImIncomingCallInviteDto | None = None
    voiceWarning: str | None = None


class ImProactiveResultDto(_ImWireModel):
    thread: ImThreadSummaryDto
    appendedMessages: list[ImMessageDto]
    recalledMemoryCount: int
    incomingCall: ImIncomingCallInviteDto | None = None
    voiceWarning: str | None = None


class ImRecordCallResultDto(_ImWireModel):
    thread: ImThreadSummaryDto
    message: ImMessageDto


class ImCreateThreadInputDto(_ImWireModel):
    title: str | None = None
    chatType: ImChatType | None = None
    characters: list[str]
    playerCharacter: str | None = None
    templateId: str | None = None
    templateName: str | None = None
    systemPrompt: str | None = None
    topic: str | None = None
    voiceFrequency: ImVoiceFrequency | None = None
    proactiveEnabled: bool | None = None
    proactiveIntervalSec: int | None = None
    proactiveAllowCalls: bool | None = None
    memoryEnabled: bool | None = None


class ImUpdateThreadInputDto(_ImWireModel):
    title: str | None = None
    chatType: ImChatType | None = None
    characters: list[str] | None = None
    playerCharacter: str | None = None
    templateId: str | None = None
    templateName: str | None = None
    systemPrompt: str | None = None
    topic: str | None = None
    voiceFrequency: ImVoiceFrequency | None = None
    proactiveEnabled: bool | None = None
    proactiveIntervalSec: int | None = None
    proactiveAllowCalls: bool | None = None
    memoryEnabled: bool | None = None
    unreadCount: int | None = None


class ImSendMessageInputDto(_ImWireModel):
    message: list[ImMessageSegmentDto] | None = None
    text: str | None = None
    attachments: list[ImAttachmentDto] | None = None
    callMode: ImCallMode | None = None
    caller: str | None = None


class ImRecordCallInputDto(_ImWireModel):
    mode: ImCallMode
    outcome: ImCallRecordOutcome
    durationSec: int = 0
    caller: str | None = None


class ImWarmupResultDto(_ImWireModel):
    configured: bool
    provider: str
    started: bool
    warming: bool | None = None


class ImForwardMessagesInputDto(_ImWireModel):
    sourceThreadId: str
    messageIds: list[str]
    mode: ImForwardMode = "merged"
    comment: str | None = None


class ImForwardResultDto(_ImWireModel):
    thread: ImThreadSummaryDto
    forwardedMessages: list[ImMessageDto]
    appendedMessages: list[ImMessageDto]
    recalledMemoryCount: int
    incomingCall: ImIncomingCallInviteDto | None = None
    voiceWarning: str | None = None


__all__ = [
    "DEFAULT_IM_PROACTIVE_INTERVAL_SEC",
    "ImAttachmentDto",
    "ImAttachmentKind",
    "ImCallMode",
    "ImCallRecordOutcome",
    "ImCallRecordSegmentDataDto",
    "ImCallRecordSegmentDto",
    "ImChatType",
    "ImCreateThreadInputDto",
    "ImDetailType",
    "ImEmptySegmentData",
    "ImFileSegmentDataDto",
    "ImFileSegmentDto",
    "ImForwardItemDto",
    "ImForwardMessagesInputDto",
    "ImForwardMode",
    "ImForwardResultDto",
    "ImForwardSegmentDataDto",
    "ImForwardSegmentDto",
    "ImImageSegmentDataDto",
    "ImImageSegmentDto",
    "ImIncomingCallInviteDto",
    "ImMentionAllSegmentDto",
    "ImMentionSegmentDataDto",
    "ImMentionSegmentDto",
    "ImMessageDto",
    "ImMessageRole",
    "ImMessageSegmentDto",
    "ImMessageSegmentUnion",
    "ImProactiveResultDto",
    "ImRecordCallInputDto",
    "ImRecordCallResultDto",
    "ImReplySegmentDataDto",
    "ImReplySegmentDto",
    "ImSendMessageInputDto",
    "ImSendResultDto",
    "ImStageActionSegmentDataDto",
    "ImStageActionSegmentDto",
    "ImStageEffectActionDto",
    "ImStageEffectMode",
    "ImTextSegmentDataDto",
    "ImTextSegmentDto",
    "ImThreadContextDto",
    "ImThreadDetailDto",
    "ImThreadSummaryDto",
    "ImUpdateThreadInputDto",
    "ImVoiceFrequency",
    "ImVoiceSegmentDataDto",
    "ImVoiceSegmentDto",
    "ImWarmupResultDto",
    "segments_to_wire_dtos",
    "timestamp_to_ms",
]
