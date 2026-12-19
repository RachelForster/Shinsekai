import type { MessageValues } from "../../i18n/I18nProvider";
import type { MessageKey } from "../../i18n/messages";
import {
  buildVoiceNoteSegments,
  deriveAltMessageFromSegments,
  getMessageAttachmentSegments,
  getMessageCallRecordSegment,
  getMessageForwardSegment,
  getMessageVoiceSegment,
  isVoiceOnlyMessage,
} from "./imSegments";
import type { ImForwardItem, ImMessage, ImMessageSegment, ImThreadSummary } from "./imTypes";
import type { BrowserPreviewContext } from "./previewContext";

export function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function buildPreviewVoiceDataUrl(durationSec = 2): string {
  const sampleRate = 8000;
  const clampedSec = Math.max(0.4, Math.min(8, durationSec));
  const sampleCount = Math.floor(sampleRate * clampedSec);
  const dataSize = sampleCount * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);
  return `data:audio/wav;base64,${encodeBase64(new Uint8Array(buffer))}`;
}

export function summarizeImMessagePreview(
  message: ImMessage,
  tr: (key: MessageKey, values?: MessageValues) => string,
): string {
  const callSeg = getMessageCallRecordSegment(message);
  if (callSeg) {
    return callSeg.data.mode === "video" ? tr("im.preview.callVideo") : tr("im.preview.callVoice");
  }
  const voiceSeg = getMessageVoiceSegment(message);
  if (voiceSeg && isVoiceOnlyMessage(message)) {
    const seconds = Math.max(1, Math.min(60, Math.round((voiceSeg.data.duration_ms ?? 2000) / 1000)));
    return tr("im.preview.voiceNote", { seconds });
  }
  const alt = deriveAltMessageFromSegments(message.message) || message.altMessage;
  if (alt.trim()) {
    return alt.trim().slice(0, 80);
  }
  const atts = getMessageAttachmentSegments(message);
  if (atts.length > 0) {
    return atts.map((att) => `[${att.type}: ${att.data.name || att.data.file_id}]`).join(" ");
  }
  return "";
}

export function buildPreviewMergedForwardItems(
  selected: readonly ImMessage[],
  fallbackSender: string,
): ImForwardItem[] {
  return selected
    .map((m) => {
      const fwd = getMessageForwardSegment(m);
      if (fwd) {
        return {
          sender: m.sender || fallbackSender,
          text: deriveAltMessageFromSegments(m.message) || m.altMessage || `[Forward: ${fwd.data.title}]`,
          created_at: m.createdAt,
          forward: fwd.data,
        };
      }
      const text = deriveAltMessageFromSegments(m.message) || m.altMessage;
      return { sender: m.sender || fallbackSender, text: text.trim(), created_at: m.createdAt };
    })
    .filter((item) => Boolean(item.text));
}

export function buildInitialImPreviewThreads(
  ctx: BrowserPreviewContext,
  tr: (key: MessageKey, values?: MessageValues) => string,
): Array<{ thread: ImThreadSummary; messages: ImMessage[] }> {
  const now = Date.now();
  const charNames = ctx.config.characters.map((c) => c.name).filter(Boolean);
  const primaryChar = charNames[0] || "Nanami";
  const secondChar = charNames[1] || "Sakura";
  const playerChar = ctx.config.characters.find((c) => c.id === "__self__")?.name || "";
  const templates = ctx.getTemplates();
  const firstTemplate = templates[0];
  const secondTemplate = templates[1];
  const dmId = "im-preview-dm";
  const groupId = "im-preview-group";

  const dmText = tr("im.preview.dmGreeting1");
  const dmVoiceText = tr("im.preview.dmGreeting2");
  const dmVoiceSegs = buildVoiceNoteSegments({
    duration_ms: 2200,
    file_id: "preview-v-1",
    read: false,
    text: dmVoiceText,
    url: buildPreviewVoiceDataUrl(2.2),
  });
  const dmMessages: ImMessage[] = [
    {
      altMessage: dmText,
      createdAt: now - 10 * 60_000,
      detailType: "private",
      id: "im-msg-1",
      message: [{ type: "text", data: { text: dmText } }],
      role: "assistant",
      sender: primaryChar,
      seq: 1,
      threadId: dmId,
      userId: primaryChar,
    },
    {
      altMessage: dmVoiceText,
      createdAt: now - 5 * 60_000,
      detailType: "private",
      id: "im-msg-2",
      message: dmVoiceSegs,
      role: "assistant",
      sender: primaryChar,
      seq: 2,
      threadId: dmId,
      userId: primaryChar,
    },
  ];

  const gText1 = tr("im.preview.groupGreeting1");
  const gText2 = tr("im.preview.groupGreeting2");
  const gSegs2: ImMessageSegment[] = [
    { type: "mention", data: { user_id: primaryChar } },
    { type: "text", data: { text: ` ${gText2}` } },
  ];
  const groupMessages: ImMessage[] = [
    {
      altMessage: gText1,
      createdAt: now - 25 * 60_000,
      detailType: "group",
      id: "im-msg-10",
      message: [{ type: "text", data: { text: gText1 } }],
      role: "assistant",
      sender: primaryChar,
      seq: 1,
      threadId: groupId,
      userId: primaryChar,
    },
    {
      altMessage: deriveAltMessageFromSegments(gSegs2),
      createdAt: now - 20 * 60_000,
      detailType: "group",
      id: "im-msg-11",
      message: gSegs2,
      role: "assistant",
      sender: secondChar,
      seq: 2,
      threadId: groupId,
      userId: secondChar,
    },
  ];

  return [
    {
      thread: {
        id: dmId,
        title: primaryChar,
        chatType: "dm",
        characters: [primaryChar],
        playerCharacter: playerChar,
        templateId: firstTemplate?.id || "",
        templateName: firstTemplate?.name || "",
        topic: "",
        systemPrompt: "",
        voiceFrequency: "occasional",
        proactiveEnabled: true,
        proactiveIntervalSec: 180,
        proactiveAllowCalls: true,
        memoryEnabled: true,
        lastPreview: summarizeImMessagePreview(dmMessages[dmMessages.length - 1], tr),
        unreadCount: 1,
        createdAt: now - 3600_000,
        updatedAt: now - 5 * 60_000,
        lastMessageAt: now - 5 * 60_000,
      },
      messages: dmMessages,
    },
    {
      thread: {
        id: groupId,
        title: `${primaryChar} · ${secondChar}`,
        chatType: "group",
        characters: [primaryChar, secondChar],
        playerCharacter: playerChar,
        templateId: secondTemplate?.id || "",
        templateName: secondTemplate?.name || "",
        topic: gText1,
        systemPrompt: "",
        voiceFrequency: "occasional",
        proactiveEnabled: true,
        proactiveIntervalSec: 300,
        proactiveAllowCalls: false,
        memoryEnabled: true,
        lastPreview: summarizeImMessagePreview(groupMessages[groupMessages.length - 1], tr),
        unreadCount: 0,
        createdAt: now - 7200_000,
        updatedAt: now - 20 * 60_000,
        lastMessageAt: now - 20 * 60_000,
      },
      messages: groupMessages,
    },
  ];
}
