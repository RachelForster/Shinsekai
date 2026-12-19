import { translateRuntimeMessage } from "../../i18n/runtimeLanguage";
import type { MessageValues } from "../../i18n/I18nProvider";
import type { MessageKey } from "../../i18n/messages";
import {
  buildInitialImPreviewThreads,
  buildPreviewMergedForwardItems,
  buildPreviewVoiceDataUrl,
  summarizeImMessagePreview,
} from "./imPreviewSeed";
import {
  buildCallRecordSegments,
  buildForwardSegments,
  buildUserMessageSegments,
  buildVoiceNoteSegments,
  deriveAltMessageFromSegments,
  markVoiceSegmentsRead,
  normalizeImSegments,
} from "./imSegments";
import type {
  ImCallMode,
  ImCreateThreadInput,
  ImForwardMessagesInput,
  ImMessage,
  ImPlatform,
  ImSendMessageInput,
  ImThreadContext,
  ImThreadSummary,
  ImUpdateThreadInput,
} from "./imTypes";
import { delay, type BrowserPreviewContext } from "./previewContext";

export { buildPreviewVoiceDataUrl };

export function createImPreviewPlatform(ctx: BrowserPreviewContext): ImPlatform {
  const tr = (key: MessageKey, values?: MessageValues) =>
    translateRuntimeMessage(key, values, ctx.config.system_config.ui_language);

  const threads = new Map<string, { thread: ImThreadSummary; messages: ImMessage[] }>();
  let seqCounter = 100;
  let proactiveToggle = 0;

  const ensureSeeded = () => {
    if (threads.size > 0) return;
    for (const seeded of buildInitialImPreviewThreads(ctx, tr)) {
      threads.set(seeded.thread.id, seeded);
    }
  };

  const buildContext = (thread: ImThreadSummary): ImThreadContext => {
    const matchedTemplate = thread.templateId
      ? ctx.getTemplates().find((item) => item.id === thread.templateId)
      : undefined;
    const provider = ctx.config.api_config.tts_provider || "gpt_sovits";
    const memoryEnabled = thread.memoryEnabled !== false;
    return {
      templateId: thread.templateId,
      templateName: matchedTemplate?.name || thread.templateName,
      templateScenario: matchedTemplate?.scenario || matchedTemplate?.content || "",
      hasCustomSystemPrompt: Boolean(thread.systemPrompt.trim()),
      sharedMemoryAvailable: memoryEnabled,
      sharedMemoryStatus: memoryEnabled ? "shared" : "disabled",
      ttsConfigured: Boolean(provider),
      ttsProvider: provider,
      defaultBackgroundPath: "",
    };
  };

  const getRecordOrThrow = (threadId: string) => {
    ensureSeeded();
    const record = threads.get(threadId);
    if (!record) {
      throw new Error(`IM thread not found: ${threadId}`);
    }
    return record;
  };

  const nextSeq = (messages: ImMessage[]): number => messages.reduce((max, item) => Math.max(max, item.seq), 0) + 1;

  const makeAssistantMessage = (
    thread: ImThreadSummary,
    messages: ImMessage[],
    text: string,
    opts?: { forceVoice?: boolean; allowVoice?: boolean; caller?: string; videoStageAction?: boolean },
  ): ImMessage => {
    seqCounter += 1;
    const seq = nextSeq(messages);
    const shouldVoice =
      opts?.forceVoice ||
      (opts?.allowVoice !== false &&
        (thread.voiceFrequency === "frequent" || (thread.voiceFrequency === "occasional" && seq % 2 === 1)));
    const voiceId = shouldVoice ? `preview-v-${seqCounter}` : undefined;
    const durationMs = shouldVoice ? Math.max(1400, Math.min(8000, text.length * 140)) : undefined;
    const sender = opts?.caller || thread.characters[seq % Math.max(1, thread.characters.length)] || thread.title;
    const baseSegs = voiceId
      ? buildVoiceNoteSegments({
          duration_ms: durationMs,
          file_id: voiceId,
          read: false,
          text,
          url: buildPreviewVoiceDataUrl((durationMs ?? 2000) / 1000),
        })
      : [{ type: "text" as const, data: { text } }];
    const segs = opts?.videoStageAction
      ? [
          ...baseSegs,
          {
            type: "shinsekai.stage_action" as const,
            data: {
              speaker: sender,
              sprite_index: seq % 3,
              motion: ["nod", "bounce", "lean_in"][seq % 3],
              motion_duration_ms: 520,
            },
          },
        ]
      : baseSegs;

    return {
      altMessage: text,
      createdAt: Date.now(),
      detailType: thread.chatType === "group" ? "group" : "private",
      id: `im-msg-${seqCounter}`,
      message: segs,
      role: "assistant",
      sender,
      seq,
      threadId: thread.id,
      userId: sender,
    };
  };

  return {
    listThreads: async () => {
      ensureSeeded();
      return delay(
        [...threads.values()]
          .map((item) => item.thread)
          .sort((a, b) => (b.lastMessageAt || b.updatedAt) - (a.lastMessageAt || a.updatedAt)),
        40,
      );
    },
    createThread: async (input: ImCreateThreadInput) => {
      ensureSeeded();
      const now = Date.now();
      const id = `im-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const matchedTemplate = input.templateId
        ? ctx.getTemplates().find((item) => item.id === input.templateId)
        : undefined;
      const characters = input.characters.length ? [...input.characters] : ["Nanami"];
      const thread: ImThreadSummary = {
        id,
        title: input.title?.trim() || characters.slice(0, 3).join(" · "),
        chatType: input.chatType === "group" || characters.length > 1 ? "group" : "dm",
        characters,
        playerCharacter: input.playerCharacter || "",
        templateId: input.templateId || "",
        templateName: matchedTemplate?.name || input.templateName || "",
        topic: input.topic || "",
        systemPrompt: input.systemPrompt || "",
        voiceFrequency: input.voiceFrequency || "occasional",
        proactiveEnabled: input.proactiveEnabled ?? true,
        proactiveIntervalSec: input.proactiveIntervalSec ?? 180,
        proactiveAllowCalls: input.proactiveAllowCalls ?? true,
        memoryEnabled: input.memoryEnabled ?? true,
        lastPreview: "",
        unreadCount: 0,
        createdAt: now,
        updatedAt: now,
        lastMessageAt: 0,
      };
      threads.set(id, { thread, messages: [] });
      return delay({ thread, messages: [], context: buildContext(thread) }, 60);
    },
    getThread: async (threadId) => {
      const record = getRecordOrThrow(threadId);
      record.thread = { ...record.thread, unreadCount: 0 };
      return delay({ thread: record.thread, messages: record.messages, context: buildContext(record.thread) }, 40);
    },
    updateThread: async (threadId, patch: ImUpdateThreadInput) => {
      const record = getRecordOrThrow(threadId);
      const nextTemplateId = patch.templateId !== undefined ? patch.templateId : record.thread.templateId;
      const matchedTemplate = nextTemplateId
        ? ctx.getTemplates().find((item) => item.id === nextTemplateId)
        : undefined;
      const nextChars = patch.characters ? [...patch.characters] : record.thread.characters;
      record.thread = {
        ...record.thread,
        ...patch,
        characters: nextChars,
        templateId: nextTemplateId,
        templateName:
          patch.templateName !== undefined ? patch.templateName : matchedTemplate?.name || record.thread.templateName,
        updatedAt: Date.now(),
      };
      return delay({ thread: record.thread, messages: record.messages, context: buildContext(record.thread) }, 40);
    },
    deleteThread: async (threadId) => {
      ensureSeeded();
      threads.delete(threadId);
      await delay(null, 30);
    },
    sendMessage: async (threadId, input: ImSendMessageInput) => {
      const record = getRecordOrThrow(threadId);
      const incomingSegs = normalizeImSegments(input.message);
      const text = (input.text ?? "").trim();
      const attachments = input.attachments ?? [];
      const userSegs = incomingSegs.length > 0 ? incomingSegs : buildUserMessageSegments(text, attachments);
      const altMessage = deriveAltMessageFromSegments(userSegs) || text;
      const userSender = record.thread.playerCharacter || "User";
      const userMessage: ImMessage = {
        altMessage,
        createdAt: Date.now(),
        detailType: record.thread.chatType === "group" ? "group" : "private",
        id: `im-msg-${++seqCounter}`,
        message: userSegs,
        role: "user",
        sender: userSender,
        seq: nextSeq(record.messages),
        threadId,
        userId: userSender,
      };
      record.messages.push(userMessage);
      const replyText = tr(input.callMode ? "im.preview.replyCallText" : "im.preview.replyText", {
        input: altMessage || "...",
      });
      const assistantMessage = makeAssistantMessage(record.thread, record.messages, replyText, {
        allowVoice: !input.callMode,
        caller: input.caller,
        videoStageAction: input.callMode === "video",
      });
      record.messages.push(assistantMessage);
      record.thread = {
        ...record.thread,
        lastMessageAt: assistantMessage.createdAt,
        lastPreview: summarizeImMessagePreview(assistantMessage, tr),
        updatedAt: assistantMessage.createdAt,
      };
      return delay(
        {
          thread: record.thread,
          userMessage,
          appendedMessages: [assistantMessage],
          recalledMemoryCount: record.thread.memoryEnabled !== false ? 1 : 0,
          incomingCall: null,
        },
        120,
      );
    },
    forwardMessages: async (threadId, input: ImForwardMessagesInput) => {
      const target = getRecordOrThrow(threadId);
      const source = getRecordOrThrow(input.sourceThreadId);
      const wanted = new Set(input.messageIds);
      const selected = source.messages.filter((m) => wanted.has(m.id));
      const userSender = target.thread.playerCharacter || "User";
      const forwardedMessages: ImMessage[] = [];
      const mode = input.mode === "single" ? "single" : "merged";
      const now = Date.now();
      if (mode === "merged" && selected.length > 0) {
        const title = source.thread.title || source.thread.characters.slice(0, 3).join(" · ") || "Chat History";
        const items = buildPreviewMergedForwardItems(selected, userSender);
        const segs = buildForwardSegments({ title, items, source_thread_id: source.thread.id });
        if (segs.length > 0) {
          const msg: ImMessage = {
            altMessage: deriveAltMessageFromSegments(segs),
            createdAt: now,
            detailType: target.thread.chatType === "group" ? "group" : "private",
            id: `im-msg-${++seqCounter}`,
            message: segs,
            role: "user",
            sender: userSender,
            seq: nextSeq(target.messages),
            threadId,
            userId: userSender,
          };
          target.messages.push(msg);
          forwardedMessages.push(msg);
        }
      } else {
        for (const src of selected) {
          const text = deriveAltMessageFromSegments(src.message) || src.altMessage;
          const segs = src.message.length > 0 ? src.message : [{ type: "text" as const, data: { text } }];
          const msg: ImMessage = {
            altMessage: text,
            createdAt: now,
            detailType: target.thread.chatType === "group" ? "group" : "private",
            id: `im-msg-${++seqCounter}`,
            message: segs,
            role: "user",
            sender: userSender,
            seq: nextSeq(target.messages),
            threadId,
            userId: userSender,
          };
          target.messages.push(msg);
          forwardedMessages.push(msg);
        }
      }
      const comment = String(input.comment ?? "").trim();
      if (comment) {
        const commentMsg: ImMessage = {
          altMessage: comment,
          createdAt: Date.now(),
          detailType: target.thread.chatType === "group" ? "group" : "private",
          id: `im-msg-${++seqCounter}`,
          message: [{ type: "text", data: { text: comment } }],
          role: "user",
          sender: userSender,
          seq: nextSeq(target.messages),
          threadId,
          userId: userSender,
        };
        target.messages.push(commentMsg);
        forwardedMessages.push(commentMsg);
      }
      const summaryLabel =
        forwardedMessages
          .map((m) => m.altMessage)
          .join(" ")
          .slice(0, 48) || "...";
      const reply = makeAssistantMessage(
        target.thread,
        target.messages,
        tr("im.preview.replyText", { input: summaryLabel }),
        { allowVoice: false },
      );
      target.messages.push(reply);
      target.thread = {
        ...target.thread,
        lastMessageAt: reply.createdAt,
        lastPreview: summarizeImMessagePreview(reply, tr),
        updatedAt: reply.createdAt,
      };
      return delay(
        {
          thread: target.thread,
          forwardedMessages,
          appendedMessages: [reply],
          recalledMemoryCount: target.thread.memoryEnabled !== false ? 1 : 0,
          incomingCall: null,
        },
        100,
      );
    },
    clearMessages: async (threadId, afterSeq) => {
      const record = getRecordOrThrow(threadId);
      record.messages = afterSeq != null ? record.messages.filter((m) => m.seq <= afterSeq) : [];
      const last = record.messages[record.messages.length - 1];
      record.thread = {
        ...record.thread,
        lastMessageAt: last?.createdAt ?? 0,
        lastPreview: last ? summarizeImMessagePreview(last, tr) : "",
        updatedAt: Date.now(),
      };
      return delay({ thread: record.thread, messages: record.messages, context: buildContext(record.thread) }, 40);
    },
    rerollLastTurn: async (threadId) => {
      const record = getRecordOrThrow(threadId);
      while (record.messages.length > 0 && record.messages[record.messages.length - 1].role === "assistant") {
        record.messages.pop();
      }
      const reply = makeAssistantMessage(record.thread, record.messages, tr("im.preview.rerollText"), {
        allowVoice: true,
      });
      record.messages.push(reply);
      record.thread = {
        ...record.thread,
        lastMessageAt: reply.createdAt,
        lastPreview: summarizeImMessagePreview(reply, tr),
        updatedAt: reply.createdAt,
      };
      return delay(
        { thread: record.thread, appendedMessages: [reply], recalledMemoryCount: 1, incomingCall: null },
        120,
      );
    },
    triggerProactive: async (threadId, options) => {
      const record = getRecordOrThrow(threadId);
      const caller = options?.acceptedCaller || record.thread.characters[0] || record.thread.title;
      if (options?.acceptedCallMode) {
        const greeting = makeAssistantMessage(record.thread, record.messages, tr("im.preview.callAcceptedGreeting"), {
          allowVoice: false,
          caller,
        });
        record.messages.push(greeting);
        record.thread = {
          ...record.thread,
          lastMessageAt: greeting.createdAt,
          lastPreview: summarizeImMessagePreview(greeting, tr),
          updatedAt: greeting.createdAt,
        };
        return delay({ thread: record.thread, appendedMessages: [greeting], recalledMemoryCount: 1 }, 90);
      }

      if (options?.declinedCallMode) {
        const reply = makeAssistantMessage(record.thread, record.messages, tr("im.preview.callDeclinedReply"), {
          allowVoice: false,
          caller: options.declinedCaller || caller,
        });
        record.messages.push(reply);
        record.thread = {
          ...record.thread,
          lastMessageAt: reply.createdAt,
          lastPreview: summarizeImMessagePreview(reply, tr),
          updatedAt: reply.createdAt,
        };
        return delay({ thread: record.thread, appendedMessages: [reply], recalledMemoryCount: 0 }, 90);
      }

      const allowCalls = (options?.allowCalls ?? record.thread.proactiveAllowCalls) && proactiveToggle % 2 === 1;
      proactiveToggle += 1;
      if (allowCalls) {
        const callMode: ImCallMode = "voice";
        return delay(
          {
            thread: record.thread,
            appendedMessages: [],
            recalledMemoryCount: 1,
            incomingCall: { mode: callMode, caller, reason: tr("im.preview.proactiveCallReason") },
          },
          80,
        );
      }
      const msg = makeAssistantMessage(record.thread, record.messages, tr("im.preview.proactiveText"), {
        allowVoice: true,
        caller,
      });
      record.messages.push(msg);
      record.thread = {
        ...record.thread,
        lastMessageAt: msg.createdAt,
        lastPreview: summarizeImMessagePreview(msg, tr),
        updatedAt: msg.createdAt,
      };
      return delay({ thread: record.thread, appendedMessages: [msg], recalledMemoryCount: 1, incomingCall: null }, 80);
    },
    recordCall: async (threadId, input) => {
      const record = getRecordOrThrow(threadId);
      const caller = input.caller || record.thread.characters[0] || record.thread.title;
      const segs = buildCallRecordSegments({
        caller,
        duration_sec: input.durationSec,
        mode: input.mode,
        outcome: input.outcome,
      });
      const msg: ImMessage = {
        altMessage: deriveAltMessageFromSegments(segs),
        createdAt: Date.now(),
        detailType: record.thread.chatType === "group" ? "group" : "private",
        id: `im-msg-${++seqCounter}`,
        message: segs,
        role: "system",
        sender: caller,
        seq: nextSeq(record.messages),
        threadId,
        userId: caller,
      };
      record.messages.push(msg);
      record.thread = {
        ...record.thread,
        lastMessageAt: msg.createdAt,
        lastPreview: summarizeImMessagePreview(msg, tr),
        updatedAt: msg.createdAt,
      };
      return delay({ thread: record.thread, message: msg }, 40);
    },
    markVoiceRead: async (threadId, messageId) => {
      const record = getRecordOrThrow(threadId);
      const idx = record.messages.findIndex((item) => item.id === messageId);
      if (idx < 0) {
        throw new Error(`Message not found: ${messageId}`);
      }
      const updated: ImMessage = {
        ...record.messages[idx],
        message: markVoiceSegmentsRead(record.messages[idx].message),
      };
      record.messages[idx] = updated;
      return delay(updated, 20);
    },
    warmupVoice: async () => delay({ configured: true, provider: "preview-tts", started: true, warming: false }, 40),
    uploadAttachments: async (files) =>
      delay(
        files.map((file) => ({
          kind: file.type.startsWith("image/") ? ("image" as const) : ("file" as const),
          name: file.name,
          path: `preview://im/${file.name}`,
        })),
        50,
      ),
    transcribeAudio: async () => delay({ text: tr("im.preview.asrSample"), provider: "preview-asr" }, 80),
    resolveVoiceUrl: (voiceUrl) => voiceUrl ?? "",
  };
}
