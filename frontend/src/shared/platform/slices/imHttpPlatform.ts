import type { HttpTransport } from "../httpTransport";
import type {
  ImAttachment,
  ImAsrResult,
  ImMessage,
  ImPlatform,
  ImProactiveResult,
  ImSendResult,
  ImThreadDetail,
  ImThreadSummary,
  ImWarmupResult,
} from "./imTypes";

export function createImHttpPlatform(transport: HttpTransport): ImPlatform {
  const { bridgeUrl, encodePath, requestJson, uploadFiles } = transport;

  const resolveVoiceUrl = (voiceUrl?: string): string => {
    const clean = (voiceUrl ?? "").trim();
    if (!clean) {
      return "";
    }
    return clean.startsWith("/api/") ? bridgeUrl(clean) : clean;
  };

  const normalizeMessage = (message: ImMessage): ImMessage => {
    const voiceUrl = resolveVoiceUrl(message.voiceUrl);
    return voiceUrl ? { ...message, voiceUrl } : message;
  };

  const normalizeDetail = (detail: ImThreadDetail): ImThreadDetail => ({
    ...detail,
    messages: (detail.messages ?? []).map(normalizeMessage),
  });

  const normalizeTurnResult = <T extends ImProactiveResult | ImSendResult>(result: T): T => ({
    ...result,
    appendedMessages: (result.appendedMessages ?? []).map(normalizeMessage),
    ...("userMessage" in result && result.userMessage ? { userMessage: normalizeMessage(result.userMessage) } : {}),
  });

  return {
    listThreads: async () => {
      const response = await requestJson<{ threads: ImThreadSummary[] }>("/api/im/threads");
      return response.threads ?? [];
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
        ...response,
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
      return response.attachments ?? [];
    },
    transcribeAudio: (input) =>
      requestJson<ImAsrResult>("/api/ai/asr/transcribe", {
        body: JSON.stringify(input),
        method: "POST",
      }),
    resolveVoiceUrl,
  };
}
