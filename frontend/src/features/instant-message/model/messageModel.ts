import { resolveSpritePortraitCrop } from "../../../shared/components/Portrait";
import type { TranslateFn } from "../../../shared/i18n";
import {
  buildUserMessageSegments,
  deriveAltMessageFromSegments,
  getMessageAltText,
  getMessageAttachmentSegments,
  getMessageCallRecordSegment,
  getMessageVoiceSegment,
  isVoiceOnlyMessage,
} from "../../../shared/platform/slices/imSegments";
import type { Character, ImAttachment, ImMessage } from "../../../shared/platform/types";
import { findSelfPersona, isSelfPersonaCharacter } from "../../../shared/playerCharacterOptions";
import { formatCallRecordLabel, parseImCallRecord } from "./callRecord";
import type { ImAvatarInfo, ImMessageAttachment, ImTimelineItem } from "../types";

const TIMESTAMP_GAP_MS = 5 * 60 * 1000;
const ATTACHMENT_MARKER_PATTERN = /\[(image|file):\s*([^\]]+)\]/gi;

export function parseMessageAttachments(rawBody: string | null | undefined): {
  attachments: ImMessageAttachment[];
  cleanBody: string;
} {
  const attachments: ImMessageAttachment[] = [];
  const cleanBody = String(rawBody ?? "")
    .replace(ATTACHMENT_MARKER_PATTERN, (_full, rawKind: string, rawName: string) => {
      const kind = rawKind.toLowerCase() === "image" ? "image" : "file";
      const name = String(rawName ?? "").trim();
      if (name) {
        attachments.push({ kind, name });
      }
      return "";
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { attachments, cleanBody };
}

export function formatTimelineDividerLabel(timestamp: number, now = Date.now()): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return "";
  }
  const date = new Date(timestamp);
  const current = new Date(now);
  const timeText = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const sameDay =
    date.getFullYear() === current.getFullYear() &&
    date.getMonth() === current.getMonth() &&
    date.getDate() === current.getDate();
  if (sameDay) {
    return timeText;
  }
  const sameYear = date.getFullYear() === current.getFullYear();
  const dateText = date.toLocaleDateString([], {
    ...(sameYear ? {} : { year: "numeric" }),
    month: "numeric",
    day: "numeric",
  });
  return `${dateText} ${timeText}`;
}

function isCrossDay(prevMs: number | undefined, nextMs: number | undefined): boolean {
  if (!prevMs || !nextMs) return false;
  const a = new Date(prevMs);
  const b = new Date(nextMs);
  return a.getFullYear() !== b.getFullYear() || a.getMonth() !== b.getMonth() || a.getDate() !== b.getDate();
}

export function resolveAvatarForSender(
  role: "user" | "assistant" | "system",
  senderName: string | null | undefined,
  characters: readonly Character[],
): ImAvatarInfo {
  const cleanName = String(senderName ?? "").trim();
  if (role === "user") {
    const selfCharacter = findSelfPersona(characters);
    if (selfCharacter) {
      return {
        crop: resolveSpritePortraitCrop(selfCharacter, 0),
        name: cleanName || selfCharacter.name || "U",
        path: selfCharacter.sprites[0]?.path,
      };
    }
    return { name: cleanName || "U" };
  }

  const normalized = cleanName.toLowerCase();
  const matched =
    characters.find((item) => !isSelfPersonaCharacter(item) && item.name.trim().toLowerCase() === normalized) ??
    characters.find((item) => !isSelfPersonaCharacter(item));
  if (matched) {
    return {
      crop: resolveSpritePortraitCrop(matched, 0),
      name: cleanName || matched.name,
      path: matched.sprites[0]?.path,
    };
  }
  return { name: cleanName || "AI" };
}

export interface OptimisticImMessage {
  attachments: ImAttachment[];
  createdAt: number;
  id: string;
  text: string;
}

export function buildImTimelineItems({
  characters,
  messages,
  now = Date.now(),
  optimisticPending,
  playerCharacterName = "",
}: {
  characters: readonly Character[];
  messages: readonly ImMessage[];
  now?: number;
  optimisticPending?: OptimisticImMessage | null;
  playerCharacterName?: string;
}): ImTimelineItem[] {
  const timeline: ImTimelineItem[] = [];
  let prevTimestamp: number | undefined;
  let prevRole: "user" | "assistant" | "system" | null = null;
  let prevSender = "";

  const pushDividerIfNeeded = (entryTime: number | undefined, keySeed: string) => {
    if (!entryTime || !Number.isFinite(entryTime)) {
      return;
    }
    if (
      prevTimestamp === undefined ||
      entryTime - prevTimestamp >= TIMESTAMP_GAP_MS ||
      isCrossDay(prevTimestamp, entryTime)
    ) {
      const label = formatTimelineDividerLabel(entryTime, now);
      if (label) {
        timeline.push({
          id: `ts-${keySeed}-${entryTime}`,
          label,
          timestamp: entryTime,
          type: "timestamp",
        });
      }
      prevRole = null;
      prevSender = "";
    }
    prevTimestamp = entryTime;
  };

  for (const msg of messages) {
    const segs = Array.isArray(msg.message) ? msg.message : [];
    const callSeg = getMessageCallRecordSegment(msg);
    const altText = getMessageAltText(msg);

    if (callSeg) {
      pushDividerIfNeeded(msg.createdAt, msg.id);
      timeline.push({
        createdAt: msg.createdAt,
        id: msg.id,
        record: {
          caller: callSeg.data.caller || msg.sender || "",
          durationSec: Math.max(0, Number(callSeg.data.duration_sec) || 0),
          mode: callSeg.data.mode === "video" ? "video" : "voice",
          outcome: callSeg.data.outcome,
        },
        type: "call_record",
      });
      prevRole = "system";
      prevSender = "";
      continue;
    }

    const legacyCall = segs.length === 0 ? parseImCallRecord(altText) : null;
    if (legacyCall) {
      pushDividerIfNeeded(msg.createdAt, msg.id);
      timeline.push({
        createdAt: msg.createdAt,
        id: msg.id,
        record: legacyCall,
        type: "call_record",
      });
      prevRole = "system";
      prevSender = "";
      continue;
    }

    pushDividerIfNeeded(msg.createdAt, msg.id);
    const senderName = String(msg.sender ?? "");
    const voiceSeg = getMessageVoiceSegment(msg);
    const voiceOnly = isVoiceOnlyMessage(msg);
    const inlineSegs = segs.filter(
      (seg) => seg.type === "text" || seg.type === "mention" || seg.type === "mention_all",
    );
    const structuredAtts: ImMessageAttachment[] = getMessageAttachmentSegments(msg).map((seg) => ({
      kind: seg.type === "image" ? "image" : "file",
      name: seg.data.name || seg.data.file_id || "attachment",
    }));

    let cleanBody = "";
    let mergedAttachments = structuredAtts;
    if (voiceOnly) {
      cleanBody = String(voiceSeg?.data.text ?? altText).trim();
    } else if (inlineSegs.length > 0) {
      const inlineText = deriveAltMessageFromSegments(inlineSegs);
      if (structuredAtts.length === 0 && inlineSegs.every((s) => s.type === "text")) {
        const parsed = parseMessageAttachments(inlineText);
        mergedAttachments = parsed.attachments;
        cleanBody = parsed.cleanBody;
      } else {
        cleanBody = inlineText;
      }
    } else if (structuredAtts.length === 0) {
      const parsed = parseMessageAttachments(altText);
      mergedAttachments = parsed.attachments;
      cleanBody = parsed.cleanBody;
    }

    const isGroupedWithPrev = msg.role !== "system" && msg.role === prevRole && senderName === prevSender;

    timeline.push({
      attachments: mergedAttachments,
      avatar: resolveAvatarForSender(msg.role, senderName, characters),
      body: cleanBody,
      createdAt: msg.createdAt,
      id: msg.id,
      isGroupedWithPrev,
      localTime: msg.createdAt
        ? new Date(msg.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
        : "",
      messageType: voiceOnly ? "voice" : "text",
      role: msg.role,
      segments: segs,
      senderName: senderName || (msg.role === "user" ? playerCharacterName || "User" : "Assistant"),
      seq: msg.seq,
      type: "message",
      voiceDurationMs: voiceSeg?.data.duration_ms,
      voiceId: voiceSeg?.data.file_id,
      voiceRead: voiceSeg?.data.read,
      voiceUrl: voiceSeg?.data.url,
    });

    prevRole = msg.role;
    prevSender = senderName;
  }

  if (optimisticPending) {
    const cleanText = optimisticPending.text.trim();
    const lastUserMessage = [...timeline]
      .reverse()
      .find(
        (item): item is Extract<ImTimelineItem, { type: "message" }> => item.type === "message" && item.role === "user",
      );
    const alreadyLanded =
      Boolean(lastUserMessage) &&
      lastUserMessage?.body.trim() === cleanText &&
      (lastUserMessage?.createdAt ?? 0) >= optimisticPending.createdAt - 10_000;

    if (!alreadyLanded) {
      pushDividerIfNeeded(optimisticPending.createdAt, "optimistic");
      const sender = playerCharacterName || "User";
      timeline.push({
        attachments: optimisticPending.attachments.map((att) => ({
          kind: att.kind === "image" ? "image" : "file",
          name: att.name,
        })),
        avatar: resolveAvatarForSender("user", sender, characters),
        body: cleanText,
        createdAt: optimisticPending.createdAt,
        id: optimisticPending.id,
        isGroupedWithPrev: prevRole === "user" && prevSender === sender,
        isOptimistic: true,
        localTime: new Date(optimisticPending.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        messageType: "text",
        role: "user",
        segments: buildUserMessageSegments(cleanText, optimisticPending.attachments),
        senderName: sender,
        type: "message",
      });
    }
  }

  return timeline;
}

export function formatImPreviewText(rawPreview: string | null | undefined, t: TranslateFn): string {
  const safePreview = String(rawPreview ?? "");
  const parsed = parseImCallRecord(safePreview);
  if (parsed) {
    return formatCallRecordLabel(parsed, t);
  }
  const fwdMatch = safePreview.match(/^\s*\[Forward:\s*([^\]]*)\]\s*$/i);
  if (fwdMatch) {
    return `[${t("im.forward.cardTitle", { title: fwdMatch[1]?.trim() || "" })}]`;
  }
  return safePreview.trim();
}

export function formatImTimelinePreview(item: ImTimelineItem | undefined, t: TranslateFn): string {
  if (!item || item.type === "timestamp") {
    return "";
  }
  if (item.type === "call_record") {
    return formatCallRecordLabel(item.record, t);
  }
  if (item.messageType === "voice") {
    const seconds = Math.max(1, Math.min(60, Math.round((item.voiceDurationMs ?? 3000) / 1000)));
    return t("im.preview.voiceNote", { seconds });
  }
  return String(item.body ?? "").trim();
}
