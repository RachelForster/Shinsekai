import type { MessageValues } from "../../i18n/I18nProvider";
import type { MessageKey } from "../../i18n/messages";
import type { ImCallMode, ImCallRecordOutcome, ImMessage, ImThreadSummary } from "./imTypes";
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

export function buildCallRecordText(
  mode: ImCallMode,
  outcome: ImCallRecordOutcome,
  durationSec: number,
  caller: string,
): string {
  const cleanCaller = caller.replace(/[\[\]\|\r\n]/g, "").trim();
  const safeDuration = Math.max(0, Math.round(durationSec));
  return `[Shinsekai:call|${mode}|${outcome}|${safeDuration}|${cleanCaller}]`;
}

export function summarizeImMessagePreview(
  message: ImMessage,
  tr: (key: MessageKey, values?: MessageValues) => string,
): string {
  if (message.messageType === "voice") {
    const seconds = Math.max(1, Math.min(60, Math.round((message.voiceDurationMs ?? 2000) / 1000)));
    return tr("im.preview.voiceNote", { seconds });
  }
  if (message.messageType === "call_record") {
    return message.text.includes("|video|") ? tr("im.preview.callVideo") : tr("im.preview.callVoice");
  }
  if (message.text.trim()) {
    return message.text.trim().slice(0, 80);
  }
  if (message.attachments.length > 0) {
    return message.attachments.map((att) => `[${att.kind}: ${att.name}]`).join(" ");
  }
  return "";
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

  const dmMessages: ImMessage[] = [
    {
      id: "im-msg-1",
      threadId: dmId,
      seq: 1,
      role: "assistant",
      sender: primaryChar,
      text: tr("im.preview.dmGreeting1"),
      messageType: "text",
      attachments: [],
      createdAt: now - 10 * 60_000,
    },
    {
      id: "im-msg-2",
      threadId: dmId,
      seq: 2,
      role: "assistant",
      sender: primaryChar,
      text: tr("im.preview.dmGreeting2"),
      messageType: "voice",
      attachments: [],
      voiceId: "preview-v-1",
      voiceDurationMs: 2200,
      voiceRead: false,
      voiceUrl: buildPreviewVoiceDataUrl(2.2),
      createdAt: now - 5 * 60_000,
    },
  ];

  const groupMessages: ImMessage[] = [
    {
      id: "im-msg-10",
      threadId: groupId,
      seq: 1,
      role: "assistant",
      sender: primaryChar,
      text: tr("im.preview.groupGreeting1"),
      messageType: "text",
      attachments: [],
      createdAt: now - 25 * 60_000,
    },
    {
      id: "im-msg-11",
      threadId: groupId,
      seq: 2,
      role: "assistant",
      sender: secondChar,
      text: tr("im.preview.groupGreeting2"),
      messageType: "text",
      attachments: [],
      createdAt: now - 20 * 60_000,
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
        topic: tr("im.preview.groupGreeting1"),
        systemPrompt: "",
        voiceFrequency: "occasional",
        proactiveEnabled: true,
        proactiveIntervalSec: 300,
        proactiveAllowCalls: false,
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
