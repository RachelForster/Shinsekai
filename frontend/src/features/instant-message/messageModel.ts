import { resolveSpritePortraitCrop } from "../../shared/components/Portrait";
import type { TranslateFn } from "../../shared/i18n";
import type { Character, ImAttachment, ImMessage } from "../../shared/platform/types";
import { findSelfPersona, isSelfPersonaCharacter } from "../../shared/playerCharacterOptions";
import { formatCallRecordLabel, parseImCallRecord } from "./callRecord";
import type { ImAvatarInfo, ImMessageAttachment, ImTimelineItem } from "./types";

const TIMESTAMP_GAP_MS = 5 * 60 * 1000;
const ATTACHMENT_MARKER_PATTERN = /\[(image|file):\s*([^\]]+)\]/gi;

export function parseMessageAttachments(rawBody: string): {
  attachments: ImMessageAttachment[];
  cleanBody: string;
} {
  const attachments: ImMessageAttachment[] = [];
  const cleanBody = rawBody
    .replace(ATTACHMENT_MARKER_PATTERN, (_full, rawKind: string, rawName: string) => {
      const kind = rawKind.toLowerCase() === "image" ? "image" : "file";
      const name = rawName.trim();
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
  senderName: string,
  characters: readonly Character[],
): ImAvatarInfo {
  const cleanName = senderName.trim();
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
    if (msg.messageType === "call_record") {
      const parsedRecord = parseImCallRecord(msg.text) ?? {
        mode: "voice" as const,
        outcome: "ended" as const,
        durationSec: 0,
        caller: msg.sender,
      };
      pushDividerIfNeeded(msg.createdAt, msg.id);
      timeline.push({
        createdAt: msg.createdAt,
        id: msg.id,
        record: parsedRecord,
        type: "call_record",
      });
      prevRole = "system";
      prevSender = "";
      continue;
    }

    pushDividerIfNeeded(msg.createdAt, msg.id);
    const { attachments: inlineAtts, cleanBody } = parseMessageAttachments(msg.text);
    const structuredAtts: ImMessageAttachment[] = (msg.attachments ?? []).map((att) => ({
      kind: att.kind === "image" ? "image" : "file",
      name: att.name,
    }));
    const mergedAttachments = structuredAtts.length > 0 ? structuredAtts : inlineAtts;
    const isGroupedWithPrev = msg.role !== "system" && msg.role === prevRole && msg.sender === prevSender;

    timeline.push({
      attachments: mergedAttachments,
      avatar: resolveAvatarForSender(msg.role, msg.sender, characters),
      body: cleanBody,
      createdAt: msg.createdAt,
      id: msg.id,
      isGroupedWithPrev,
      localTime: msg.createdAt
        ? new Date(msg.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
        : "",
      messageType: msg.messageType === "voice" ? "voice" : "text",
      role: msg.role,
      senderName: msg.sender || (msg.role === "user" ? playerCharacterName || "User" : "Assistant"),
      seq: msg.seq,
      type: "message",
      voiceDurationMs: msg.voiceDurationMs,
      voiceId: msg.voiceId,
      voiceRead: msg.voiceRead,
      voiceUrl: msg.voiceUrl,
    });

    prevRole = msg.role;
    prevSender = msg.sender;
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
        senderName: sender,
        type: "message",
      });
    }
  }

  return timeline;
}

export function formatImPreviewText(rawPreview: string, t: TranslateFn): string {
  const parsed = parseImCallRecord(rawPreview);
  if (parsed) {
    return formatCallRecordLabel(parsed, t);
  }
  return rawPreview.trim();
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
  return item.body.trim();
}
