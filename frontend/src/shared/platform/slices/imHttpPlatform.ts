import type { HttpTransport } from "../httpTransport";
import { deriveAltMessageFromSegments, deriveLegacySegments, normalizeImSegments } from "./imSegments";
import type {
  ImAttachment,
  ImAsrResult,
  ImChatType,
  ImDetailType,
  ImForwardResult,
  ImMessage,
  ImPlatform,
  ImProactiveResult,
  ImSendResult,
  ImThreadDetail,
  ImThreadSummary,
  ImVoiceFrequency,
  ImWarmupResult,
} from "./imTypes";

type RawRecord = Record<string, unknown>;

const VALID_VOICE_FREQUENCIES = new Set<ImVoiceFrequency>(["off", "rare", "occasional", "frequent"]);

function parseEpochMs(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value <= 0) {
      return fallback;
    }
    return value < 1e11 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === "string") {
    const clean = value.trim();
    if (!clean) {
      return fallback;
    }
    if (/^\d+(?:\.\d+)?$/.test(clean)) {
      const numeric = Number(clean);
      if (Number.isFinite(numeric) && numeric > 0) {
        return numeric < 1e11 ? Math.round(numeric * 1000) : Math.round(numeric);
      }
    }
    const parsed = Date.parse(clean);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return fallback;
}

function normalizeAttachments(raw: unknown): ImAttachment[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: ImAttachment[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const item = entry as RawRecord;
    out.push({
      kind: item.kind === "image" ? "image" : "file",
      name: String(item.name ?? ""),
      path: String(item.path ?? ""),
    });
  }
  return out;
}

export function createImHttpPlatform(transport: HttpTransport): ImPlatform {
  const { bridgeUrl, encodePath, requestJson, uploadFiles } = transport;

  const resolveVoiceUrl = (voiceUrl?: string): string => {
    const clean = String(voiceUrl ?? "").trim();
    if (!clean) {
      return "";
    }
    return clean.startsWith("/api/") ? bridgeUrl(clean) : clean;
  };

  const normalizeThread = (rawInput: ImThreadSummary | RawRecord): ImThreadSummary => {
    const raw = rawInput as RawRecord;
    const characters = Array.isArray(raw.characters) ? raw.characters.map((item) => String(item ?? "")) : [];
    const rawChatType = typeof raw.chatType === "string" ? raw.chatType.trim().toLowerCase() : "";
    const chatType: ImChatType =
      rawChatType === "group" ? "group" : rawChatType === "dm" ? "dm" : characters.length > 1 ? "group" : "dm";
    const rawFreq =
      typeof raw.voiceFrequency === "string"
        ? (raw.voiceFrequency.trim().toLowerCase() as ImVoiceFrequency)
        : "occasional";
    const voiceFrequency: ImVoiceFrequency = VALID_VOICE_FREQUENCIES.has(rawFreq) ? rawFreq : "occasional";
    const lastPreview = String(raw.lastPreview ?? raw.preview ?? "");
    const updatedAt = parseEpochMs(raw.updatedAt, 0);
    const createdAt = parseEpochMs(raw.createdAt, updatedAt);
    const lastMessageAt = parseEpochMs(raw.lastMessageAt, lastPreview ? updatedAt : 0);
    const unreadCount =
      typeof raw.unreadCount === "number" && Number.isFinite(raw.unreadCount) ? Math.max(0, raw.unreadCount) : 0;
    const proactiveIntervalSec =
      typeof raw.proactiveIntervalSec === "number" && Number.isFinite(raw.proactiveIntervalSec)
        ? raw.proactiveIntervalSec
        : 180;

    return {
      id: String(raw.id ?? ""),
      title: String(raw.title ?? ""),
      chatType,
      characters,
      playerCharacter: String(raw.playerCharacter ?? ""),
      templateId: String(raw.templateId ?? ""),
      templateName: String(raw.templateName ?? ""),
      topic: String(raw.topic ?? ""),
      systemPrompt: String(raw.systemPrompt ?? ""),
      voiceFrequency,
      proactiveEnabled: Boolean(raw.proactiveEnabled ?? true),
      proactiveIntervalSec,
      proactiveAllowCalls: Boolean(raw.proactiveAllowCalls ?? true),
      memoryEnabled: raw.memoryEnabled !== false,
      lastPreview,
      unreadCount,
      createdAt,
      updatedAt,
      lastMessageAt,
    };
  };

  const normalizeMessage = (rawInput: ImMessage | RawRecord): ImMessage => {
    const raw = rawInput as RawRecord;
    const rawRole = typeof raw.role === "string" ? raw.role : "assistant";
    const role: ImMessage["role"] = rawRole === "user" || rawRole === "system" ? rawRole : "assistant";
    const detailType: ImDetailType = raw.detailType === "group" ? "group" : "private";
    const sender = String(raw.sender ?? raw.speaker ?? "");
    const userId = String(
      raw.userId ?? (sender || (role === "user" ? "__self__" : role === "system" ? "system" : "assistant")),
    );
    const hasSegments = Array.isArray(raw.message);
    const message = hasSegments
      ? normalizeImSegments(raw.message, resolveVoiceUrl)
      : deriveLegacySegments(raw, resolveVoiceUrl);
    const altMessage =
      typeof raw.altMessage === "string" && raw.altMessage
        ? raw.altMessage
        : deriveAltMessageFromSegments(message) || String(raw.text ?? raw.content ?? "");

    return {
      id: String(raw.id ?? ""),
      threadId: String(raw.threadId ?? ""),
      seq: typeof raw.seq === "number" && Number.isFinite(raw.seq) ? raw.seq : 0,
      role,
      detailType,
      userId,
      sender,
      message,
      altMessage,
      createdAt: parseEpochMs(raw.createdAt ?? raw.timestampMs, 0),
    };
  };

  const normalizeDetail = (detail: ImThreadDetail): ImThreadDetail => ({
    ...detail,
    thread: normalizeThread(detail.thread ?? {}),
    messages: (detail.messages ?? []).map(normalizeMessage),
  });

  const normalizeTurnResult = <T extends ImProactiveResult | ImSendResult>(result: T): T => ({
    ...result,
    thread: normalizeThread(result.thread ?? {}),
    appendedMessages: (result.appendedMessages ?? []).map(normalizeMessage),
    ...("userMessage" in result && result.userMessage ? { userMessage: normalizeMessage(result.userMessage) } : {}),
  });

  return {
    listThreads: async () => {
      const response = await requestJson<{ threads: ImThreadSummary[] }>("/api/im/threads");
      return (response.threads ?? []).map(normalizeThread);
    },
    createThread: async (input) => {
      const response = await requestJson<ImThreadDetail>("/api/im/threads", {
        body: JSON.stringify(input),
        method: "POST",
      });
      return normalizeDetail(response);
    },
    getThread: async (threadId) => {
      const response = await requestJson<ImThreadDetail>(`/api/im/threads/${encodePath(threadId)}`);
      return normalizeDetail(response);
    },
    updateThread: async (threadId, patch) => {
      const response = await requestJson<ImThreadDetail>(`/api/im/threads/${encodePath(threadId)}`, {
        body: JSON.stringify(patch),
        method: "PUT",
      });
      return normalizeDetail(response);
    },
    deleteThread: async (threadId) => {
      await requestJson(`/api/im/threads/${encodePath(threadId)}`, {
        method: "DELETE",
      });
    },
    sendMessage: async (threadId, input) => {
      const response = await requestJson<ImSendResult>(`/api/im/threads/${encodePath(threadId)}/messages`, {
        body: JSON.stringify(input),
        method: "POST",
      });
      return normalizeTurnResult(response);
    },
    forwardMessages: async (threadId, input) => {
      const response = await requestJson<ImForwardResult>(`/api/im/threads/${encodePath(threadId)}/forward`, {
        body: JSON.stringify(input),
        method: "POST",
      });
      return {
        ...response,
        thread: normalizeThread(response.thread ?? {}),
        forwardedMessages: (response.forwardedMessages ?? []).map(normalizeMessage),
        appendedMessages: (response.appendedMessages ?? []).map(normalizeMessage),
      };
    },
    clearMessages: async (threadId, afterSeq) => {
      const suffix = afterSeq != null ? `?afterSeq=${encodeURIComponent(String(afterSeq))}` : "";
      const response = await requestJson<ImThreadDetail>(`/api/im/threads/${encodePath(threadId)}/messages${suffix}`, {
        method: "DELETE",
      });
      return normalizeDetail(response);
    },
    rerollLastTurn: async (threadId) => {
      const response = await requestJson<ImProactiveResult>(`/api/im/threads/${encodePath(threadId)}/reroll`, {
        body: "{}",
        method: "POST",
      });
      return normalizeTurnResult(response);
    },
    triggerProactive: async (threadId, options) => {
      const response = await requestJson<ImProactiveResult>(`/api/im/threads/${encodePath(threadId)}/proactive`, {
        body: JSON.stringify(options ?? {}),
        method: "POST",
      });
      return normalizeTurnResult(response);
    },
    recordCall: async (threadId, input) => {
      const response = await requestJson<{ thread: ImThreadSummary; message: ImMessage }>(
        `/api/im/threads/${encodePath(threadId)}/call-records`,
        {
          body: JSON.stringify(input),
          method: "POST",
        },
      );
      return {
        thread: normalizeThread(response.thread ?? {}),
        message: normalizeMessage(response.message),
      };
    },
    markVoiceRead: async (threadId, messageId) => {
      const response = await requestJson<{ message: ImMessage }>(
        `/api/im/threads/${encodePath(threadId)}/messages/${encodePath(messageId)}/voice-read`,
        {
          body: "{}",
          method: "POST",
        },
      );
      return normalizeMessage(response.message);
    },
    warmupVoice: () =>
      requestJson<ImWarmupResult>("/api/im/voice/warmup", {
        body: "{}",
        method: "POST",
      }),
    uploadAttachments: async (files) => {
      const response = await uploadFiles<{ attachments: ImAttachment[] }>("/api/chat/attachments/upload", files);
      return normalizeAttachments(response.attachments);
    },
    transcribeAudio: async (input): Promise<ImAsrResult> => {
      const response = await requestJson<{ text?: string; transcript?: string; provider?: string }>(
        "/api/ai/asr/transcribe",
        {
          body: JSON.stringify(input),
          method: "POST",
        },
      );
      return {
        provider: response.provider,
        text: String(response.text ?? response.transcript ?? ""),
      };
    },
    resolveVoiceUrl,
  };
}
