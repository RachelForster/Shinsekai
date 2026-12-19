import type {
  ImAttachment,
  ImCallMode,
  ImCallRecordOutcome,
  ImCallRecordSegment,
  ImFileSegment,
  ImForwardItem,
  ImForwardSegment,
  ImForwardSegmentData,
  ImImageSegment,
  ImMessage,
  ImMessageSegment,
  ImVoiceSegment,
} from "./imTypes";
import { getMessageStageActionSegment, normalizeStageActionData } from "./imStageSegments";

export { getMessageStageActionSegment };

type RawRecord = Record<string, unknown>;

const VALID_CALL_OUTCOMES = new Set<ImCallRecordOutcome>(["ended", "missed", "declined", "cancelled"]);
const LEGACY_CALL_MARKER_PATTERN =
  /^\s*(?:[^：:\n]{1,36}[：:]\s*)?\[Shinsekai:call\|(voice|video)\|(ended|missed|declined|cancelled)\|(\d+)\|([^\]]*)\]\s*$/;

export function formatCallRecordAlt(input: {
  mode: ImCallMode;
  outcome: ImCallRecordOutcome;
  duration_sec: number;
  caller: string;
}): string {
  const cleanCaller = String(input.caller ?? "")
    .replace(/[\[\]\|\r\n]/g, "")
    .trim();
  const safeDuration = Math.max(0, Math.round(Number(input.duration_sec) || 0));
  return `[Shinsekai:call|${input.mode}|${input.outcome}|${safeDuration}|${cleanCaller}]`;
}

export function buildUserMessageSegments(text: string, attachments: readonly ImAttachment[] = []): ImMessageSegment[] {
  const out: ImMessageSegment[] = [];
  const trimmed = String(text ?? "").trim();
  if (trimmed) {
    out.push({ type: "text", data: { text: trimmed } });
  }
  for (const att of attachments) {
    const fileId = String(att.path || att.name || "").trim();
    if (!fileId) continue;
    if (att.kind === "image") {
      out.push({
        type: "image",
        data: {
          file_id: fileId,
          ...(att.name ? { name: att.name } : {}),
          ...(att.path ? { path: att.path } : {}),
        },
      });
    } else {
      out.push({
        type: "file",
        data: {
          file_id: fileId,
          ...(att.name ? { name: att.name } : {}),
          ...(att.path ? { path: att.path } : {}),
        },
      });
    }
  }
  return out;
}

export function buildVoiceNoteSegments(input: {
  file_id: string;
  duration_ms?: number;
  read?: boolean;
  text?: string;
  translate?: string;
  url?: string;
}): ImMessageSegment[] {
  return [
    {
      type: "voice",
      data: {
        file_id: input.file_id,
        ...(input.url ? { url: input.url } : {}),
        ...(input.duration_ms && input.duration_ms > 0 ? { duration_ms: input.duration_ms } : {}),
        ...(input.text ? { text: input.text } : {}),
        ...(input.translate ? { translate: input.translate } : {}),
        read: Boolean(input.read),
      },
    },
  ];
}

export function buildCallRecordSegments(input: {
  mode: ImCallMode;
  outcome: ImCallRecordOutcome;
  duration_sec: number;
  caller: string;
}): ImMessageSegment[] {
  return [
    {
      type: "shinsekai.call_record",
      data: {
        mode: input.mode === "video" ? "video" : "voice",
        outcome: VALID_CALL_OUTCOMES.has(input.outcome) ? input.outcome : "ended",
        duration_sec: Math.max(0, Math.round(Number(input.duration_sec) || 0)),
        caller: String(input.caller ?? "").trim(),
      },
    },
  ];
}

const NO_SPACE_BEFORE_AT = [" ", "\n", "\t", "，", "。", "！", "？", "：", "；", "、", "（", "「", "『", "【", "("];

function needsSpaceBeforeMention(lastPart: string): boolean {
  return Boolean(lastPart) && !NO_SPACE_BEFORE_AT.some((suffix) => lastPart.endsWith(suffix));
}

export function deriveAltMessageFromSegments(segments: readonly ImMessageSegment[]): string {
  const inlineParts: string[] = [];
  const mediaLabels: string[] = [];
  let voiceData: ImVoiceSegment["data"] | null = null;
  let callData: ImCallRecordSegment["data"] | null = null;
  let forwardData: ImForwardSegment["data"] | null = null;

  for (const seg of segments) {
    if (seg.type === "text") {
      if (seg.data.text) inlineParts.push(seg.data.text);
    } else if (seg.type === "mention") {
      const label = (seg.data.name || seg.data.user_id || "").trim();
      if (label) {
        const prefix = needsSpaceBeforeMention(inlineParts[inlineParts.length - 1] ?? "") ? " " : "";
        inlineParts.push(`${prefix}@${label}`);
      }
    } else if (seg.type === "mention_all") {
      const prefix = needsSpaceBeforeMention(inlineParts[inlineParts.length - 1] ?? "") ? " " : "";
      inlineParts.push(`${prefix}@all`);
    } else if (seg.type === "image") {
      mediaLabels.push(`[image: ${seg.data.name || seg.data.file_id || "image"}]`);
    } else if (seg.type === "file") {
      mediaLabels.push(`[file: ${seg.data.name || seg.data.file_id || "file"}]`);
    } else if (seg.type === "voice" && !voiceData) {
      voiceData = seg.data;
    } else if (seg.type === "shinsekai.call_record" && !callData) {
      callData = seg.data;
    } else if (seg.type === "shinsekai.forward" && !forwardData) {
      forwardData = seg.data;
    }
  }

  if (callData) {
    return formatCallRecordAlt(callData);
  }
  const parts: string[] = [];
  const inlineText = inlineParts.join("").trim();
  if (inlineText) parts.push(inlineText);
  if (mediaLabels.length > 0) parts.push(mediaLabels.join(" "));
  if (parts.length === 0 && forwardData) {
    return `[Forward: ${forwardData.title || "Chat History"}]`;
  }
  if (parts.length === 0 && voiceData) {
    return String(voiceData.text ?? "").trim() || "[voice]";
  }
  return parts.join(" ").trim();
}

const MAX_FORWARD_DEPTH = 4;

function normalizeForwardData(raw: unknown, depth = 0): ImForwardSegmentData | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as RawRecord;
  if (!Array.isArray(rec.items)) return null;
  const items: ImForwardItem[] = [];
  for (const rawItem of rec.items) {
    if (items.length >= 100) break;
    if (!rawItem || typeof rawItem !== "object") continue;
    const recItem = rawItem as RawRecord;
    const nestedForward =
      depth < MAX_FORWARD_DEPTH && recItem.forward ? normalizeForwardData(recItem.forward, depth + 1) : null;
    const text = String(recItem.text ?? "").trim() || (nestedForward ? `[Forward: ${nestedForward.title}]` : "");
    if (!text) continue;
    const createdAt =
      typeof recItem.created_at === "number" && Number.isFinite(recItem.created_at) && recItem.created_at > 0
        ? Math.round(recItem.created_at)
        : undefined;
    items.push({
      sender: String(recItem.sender ?? "").trim() || "Unknown",
      text,
      ...(createdAt !== undefined ? { created_at: createdAt } : {}),
      ...(nestedForward ? { forward: nestedForward } : {}),
    });
  }
  if (items.length === 0) return null;
  const sourceId = typeof rec.source_thread_id === "string" ? rec.source_thread_id.trim() : "";
  return {
    title: String(rec.title ?? "").trim() || "Chat History",
    items,
    ...(sourceId ? { source_thread_id: sourceId } : {}),
  };
}

export function buildForwardSegments(input: {
  items: readonly ImForwardItem[];
  source_thread_id?: string;
  title: string;
}): ImMessageSegment[] {
  const data = normalizeForwardData({
    title: input.title,
    items: input.items,
    source_thread_id: input.source_thread_id,
  });
  return data ? [{ type: "shinsekai.forward", data }] : [];
}

export function getMessageForwardSegment(
  msg: Pick<ImMessage, "message"> | null | undefined,
): ImForwardSegment | undefined {
  return msg?.message?.find((seg): seg is ImForwardSegment => seg.type === "shinsekai.forward");
}

export function getMessageVoiceSegment(msg: Pick<ImMessage, "message"> | null | undefined): ImVoiceSegment | undefined {
  return msg?.message?.find((seg): seg is ImVoiceSegment => seg.type === "voice");
}

export function getMessageCallRecordSegment(
  msg: Pick<ImMessage, "message"> | null | undefined,
): ImCallRecordSegment | undefined {
  return msg?.message?.find((seg): seg is ImCallRecordSegment => seg.type === "shinsekai.call_record");
}

export function getMessageAttachmentSegments(
  msg: Pick<ImMessage, "message"> | null | undefined,
): Array<ImImageSegment | ImFileSegment> {
  return (msg?.message ?? []).filter(
    (seg): seg is ImImageSegment | ImFileSegment => seg.type === "image" || seg.type === "file",
  );
}

export function isVoiceOnlyMessage(msg: Pick<ImMessage, "message"> | null | undefined): boolean {
  const segs = msg?.message ?? [];
  if (segs.length === 0) return false;
  const hasVoice = segs.some((s) => s.type === "voice");
  const hasContentOrMedia = segs.some(
    (s) =>
      s.type === "text" || s.type === "mention" || s.type === "mention_all" || s.type === "image" || s.type === "file",
  );
  return hasVoice && !hasContentOrMedia;
}

export function getMessageAltText(msg: Pick<ImMessage, "message" | "altMessage"> | null | undefined): string {
  if (!msg) return "";
  const explicit = String(msg.altMessage ?? "").trim();
  if (explicit) return explicit;
  return Array.isArray(msg.message) ? deriveAltMessageFromSegments(msg.message) : "";
}

export function markVoiceSegmentsRead(segments: readonly ImMessageSegment[]): ImMessageSegment[] {
  return segments.map((seg) => (seg.type === "voice" ? { ...seg, data: { ...seg.data, read: true } } : seg));
}

export function normalizeImSegments(raw: unknown, resolveVoiceUrl?: (url?: string) => string): ImMessageSegment[] {
  if (!Array.isArray(raw)) return [];
  const out: ImMessageSegment[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as RawRecord;
    const segType = typeof rec.type === "string" ? rec.type.trim().toLowerCase() : "";
    const data = rec.data && typeof rec.data === "object" ? (rec.data as RawRecord) : {};

    if (segType === "text") {
      const text = String(data.text ?? "");
      if (text) out.push({ type: "text", data: { text } });
    } else if (segType === "mention") {
      const uid = String(data.user_id ?? "").trim();
      const name = typeof data.name === "string" && data.name.trim() ? data.name.trim() : undefined;
      if (uid) out.push({ type: "mention", data: { user_id: uid, ...(name ? { name } : {}) } });
    } else if (segType === "mention_all") {
      out.push({ type: "mention_all", data: {} });
    } else if (segType === "image" || segType === "file") {
      const name = typeof data.name === "string" && data.name.trim() ? data.name.trim() : undefined;
      const path = typeof data.path === "string" && data.path.trim() ? data.path.trim() : undefined;
      const url = typeof data.url === "string" && data.url.trim() ? data.url.trim() : undefined;
      const fid = String(data.file_id ?? path ?? name ?? "").trim();
      if (fid) {
        out.push({
          type: segType,
          data: { file_id: fid, ...(name ? { name } : {}), ...(path ? { path } : {}), ...(url ? { url } : {}) },
        });
      }
    } else if (segType === "voice") {
      const fid = String(data.file_id ?? "").trim();
      if (!fid) continue;
      const rawUrl = typeof data.url === "string" ? data.url.trim() : "";
      const url = rawUrl ? (resolveVoiceUrl ? resolveVoiceUrl(rawUrl) : rawUrl) : undefined;
      const durationMs =
        typeof data.duration_ms === "number" && Number.isFinite(data.duration_ms) && data.duration_ms > 0
          ? data.duration_ms
          : undefined;
      const text = typeof data.text === "string" && data.text.trim() ? data.text.trim() : undefined;
      const translate = typeof data.translate === "string" && data.translate.trim() ? data.translate.trim() : undefined;
      const read = typeof data.read === "boolean" ? data.read : undefined;
      out.push({
        type: "voice",
        data: {
          file_id: fid,
          ...(url ? { url } : {}),
          ...(durationMs !== undefined ? { duration_ms: durationMs } : {}),
          ...(text ? { text } : {}),
          ...(translate ? { translate } : {}),
          ...(read !== undefined ? { read } : {}),
        },
      });
    } else if (segType === "reply") {
      const mid = String(data.message_id ?? "").trim();
      if (mid) out.push({ type: "reply", data: { message_id: mid } });
    } else if (segType === "shinsekai.call_record") {
      const rawOutcome = String(data.outcome ?? "ended")
        .trim()
        .toLowerCase() as ImCallRecordOutcome;
      out.push({
        type: "shinsekai.call_record",
        data: {
          mode: String(data.mode ?? "").toLowerCase() === "video" ? "video" : "voice",
          outcome: VALID_CALL_OUTCOMES.has(rawOutcome) ? rawOutcome : "ended",
          duration_sec: Math.max(0, Math.round(Number(data.duration_sec) || 0)),
          caller: String(data.caller ?? "").trim(),
        },
      });
    } else if (segType === "shinsekai.forward") {
      const normalized = normalizeForwardData(data);
      if (normalized) {
        out.push({ type: "shinsekai.forward", data: normalized });
      }
    } else if (segType === "shinsekai.stage_action") {
      const stageData = normalizeStageActionData(data);
      if (stageData) {
        out.push({ type: "shinsekai.stage_action", data: stageData });
      }
    }
  }
  return out;
}

export function deriveLegacySegments(raw: RawRecord, resolveVoiceUrl?: (url?: string) => string): ImMessageSegment[] {
  const rawType = typeof raw.messageType === "string" ? raw.messageType.trim().toLowerCase() : "text";
  const text = String(raw.text ?? raw.content ?? "");
  const sender = String(raw.sender ?? raw.speaker ?? "").trim();
  const callMatch = text.match(LEGACY_CALL_MARKER_PATTERN);
  if (rawType === "call_record" || callMatch) {
    return buildCallRecordSegments({
      mode: callMatch?.[1] === "video" ? "video" : "voice",
      outcome: (callMatch?.[2] as ImCallRecordOutcome | undefined) ?? "ended",
      duration_sec: callMatch ? Number.parseInt(callMatch[3], 10) || 0 : 0,
      caller: (callMatch?.[4] ?? sender).trim(),
    });
  }

  const voiceId = typeof raw.voiceId === "string" && raw.voiceId.trim() ? raw.voiceId.trim() : "";
  const rawVoiceUrl = typeof raw.voiceUrl === "string" ? raw.voiceUrl.trim() : "";
  const voiceUrl = rawVoiceUrl ? (resolveVoiceUrl ? resolveVoiceUrl(rawVoiceUrl) : rawVoiceUrl) : undefined;
  const durationMs =
    typeof raw.voiceDurationMs === "number" && Number.isFinite(raw.voiceDurationMs) && raw.voiceDurationMs > 0
      ? raw.voiceDurationMs
      : undefined;
  const voiceRead = typeof raw.voiceRead === "boolean" ? raw.voiceRead : undefined;

  if (rawType === "voice" && voiceId) {
    return buildVoiceNoteSegments({
      file_id: voiceId,
      duration_ms: durationMs,
      read: voiceRead,
      text: text.trim() || undefined,
      url: voiceUrl,
    });
  }

  const rawAtts = Array.isArray(raw.attachments) ? raw.attachments : [];
  const attachments: ImAttachment[] = rawAtts
    .filter((entry): entry is RawRecord => Boolean(entry && typeof entry === "object"))
    .map((entry) => ({
      kind: entry.kind === "image" ? ("image" as const) : ("file" as const),
      name: String(entry.name ?? ""),
      path: String(entry.path ?? ""),
    }));

  const segments = buildUserMessageSegments(text, attachments);
  if (voiceId) {
    segments.push(
      ...buildVoiceNoteSegments({
        file_id: voiceId,
        duration_ms: durationMs,
        read: voiceRead,
        url: voiceUrl,
      }),
    );
  }
  return segments;
}
