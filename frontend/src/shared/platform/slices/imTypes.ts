import type {
  ImAttachment,
  ImCallMode,
  ImCallRecordOutcome,
  ImCallRecordSegment,
  ImCallRecordSegmentData,
  ImChatType,
  ImCreateThreadInput,
  ImDetailType,
  ImFileSegment,
  ImFileSegmentData,
  ImForwardItem,
  ImForwardMessagesInput,
  ImForwardMode,
  ImForwardResult,
  ImForwardSegment,
  ImForwardSegmentData,
  ImImageSegment,
  ImImageSegmentData,
  ImIncomingCallInvite,
  ImMentionAllSegment,
  ImMentionSegment,
  ImMentionSegmentData,
  ImMessage,
  ImMessageSegment,
  ImProactiveResult,
  ImRecordCallInput,
  ImRecordCallResult,
  ImReplySegment,
  ImReplySegmentData,
  ImSendMessageInput,
  ImSendResult,
  ImStageActionSegment,
  ImStageActionSegmentData,
  ImStageEffectAction,
  ImStageEffectMode,
  ImTextSegment,
  ImTextSegmentData,
  ImThreadContext,
  ImThreadDetail,
  ImThreadSummary,
  ImUpdateThreadInput,
  ImVoiceFrequency,
  ImVoiceSegment,
  ImVoiceSegmentData,
  ImWarmupResult,
} from "./generatedImTypes";

export type {
  ImAttachment,
  ImCallMode,
  ImCallRecordOutcome,
  ImCallRecordSegment,
  ImCallRecordSegmentData,
  ImChatType,
  ImCreateThreadInput,
  ImDetailType,
  ImFileSegment,
  ImFileSegmentData,
  ImForwardItem,
  ImForwardMessagesInput,
  ImForwardMode,
  ImForwardResult,
  ImForwardSegment,
  ImForwardSegmentData,
  ImImageSegment,
  ImImageSegmentData,
  ImIncomingCallInvite,
  ImMentionAllSegment,
  ImMentionSegment,
  ImMentionSegmentData,
  ImMessage,
  ImMessageSegment,
  ImProactiveResult,
  ImRecordCallInput,
  ImRecordCallResult,
  ImReplySegment,
  ImReplySegmentData,
  ImSendMessageInput,
  ImSendResult,
  ImStageActionSegment,
  ImStageActionSegmentData,
  ImStageEffectAction,
  ImStageEffectMode,
  ImTextSegment,
  ImTextSegmentData,
  ImThreadContext,
  ImThreadDetail,
  ImThreadSummary,
  ImUpdateThreadInput,
  ImVoiceFrequency,
  ImVoiceSegment,
  ImVoiceSegmentData,
  ImWarmupResult,
};

export type ImCallStatus = "idle" | "ringing" | "active";

export interface ImCallState {
  mode: ImCallMode;
  status: ImCallStatus;
  caller: string;
  reason: string;
  startedAtMs?: number;
  answeredAtMs?: number;
}

export interface ImAsrResult {
  text: string;
  provider?: string;
}

export interface ImPlatform {
  listThreads(): Promise<ImThreadSummary[]>;
  createThread(input: ImCreateThreadInput): Promise<ImThreadDetail>;
  getThread(threadId: string): Promise<ImThreadDetail>;
  updateThread(threadId: string, patch: ImUpdateThreadInput): Promise<ImThreadDetail>;
  deleteThread(threadId: string): Promise<void>;
  sendMessage(threadId: string, input: ImSendMessageInput): Promise<ImSendResult>;
  forwardMessages(threadId: string, input: ImForwardMessagesInput): Promise<ImForwardResult>;
  clearMessages(threadId: string, afterSeq?: number): Promise<ImThreadDetail>;
  rerollLastTurn(threadId: string): Promise<ImProactiveResult>;
  triggerProactive(
    threadId: string,
    options?: {
      idleMinutes?: number;
      allowCalls?: boolean;
      acceptedCallMode?: ImCallMode;
      acceptedCaller?: string;
      declinedCallMode?: ImCallMode;
      declinedCaller?: string;
    },
  ): Promise<ImProactiveResult>;
  recordCall(threadId: string, input: ImRecordCallInput): Promise<ImRecordCallResult>;
  markVoiceRead(threadId: string, messageId: string): Promise<ImMessage>;
  warmupVoice(): Promise<ImWarmupResult>;
  uploadAttachments(files: File[]): Promise<ImAttachment[]>;
  transcribeAudio(input: { audioDataUrl: string; filename?: string; language?: string }): Promise<ImAsrResult>;
  resolveVoiceUrl(voiceUrl?: string): string;
}
