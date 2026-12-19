export type ImChatType = "dm" | "group";

export type ImVoiceFrequency = "off" | "rare" | "occasional" | "frequent";

export type ImCallMode = "voice" | "video";

export type ImCallStatus = "idle" | "ringing" | "active";

export type ImCallRecordOutcome = "ended" | "missed" | "declined" | "cancelled";

export interface ImCallState {
  mode: ImCallMode;
  status: ImCallStatus;
  caller: string;
  reason: string;
  startedAtMs?: number;
  answeredAtMs?: number;
}

export interface ImAttachment {
  kind: "file" | "image";
  name: string;
  path: string;
}

export interface ImThreadSummary {
  id: string;
  title: string;
  chatType: ImChatType;
  characters: string[];
  playerCharacter: string;
  templateId: string;
  templateName: string;
  topic: string;
  systemPrompt: string;
  voiceFrequency: ImVoiceFrequency;
  proactiveEnabled: boolean;
  proactiveIntervalSec: number;
  proactiveAllowCalls: boolean;
  lastPreview: string;
  unreadCount: number;
  createdAt: number;
  updatedAt: number;
  lastMessageAt: number;
}

export interface ImMessage {
  id: string;
  threadId: string;
  seq: number;
  role: "user" | "assistant" | "system";
  sender: string;
  text: string;
  messageType: "text" | "voice" | "call_record";
  attachments: ImAttachment[];
  voiceId?: string;
  voiceDurationMs?: number;
  voiceRead?: boolean;
  voiceUrl?: string;
  createdAt: number;
}

export interface ImThreadContext {
  templateId: string;
  templateName: string;
  templateScenario: string;
  hasCustomSystemPrompt: boolean;
  sharedMemoryAvailable: boolean;
  sharedMemoryStatus: string;
  ttsConfigured: boolean;
  ttsProvider: string;
}

export interface ImThreadDetail {
  thread: ImThreadSummary;
  messages: ImMessage[];
  context: ImThreadContext;
}

export interface ImIncomingCallInvite {
  mode: ImCallMode;
  caller: string;
  reason: string;
}

export interface ImSendResult {
  thread: ImThreadSummary;
  userMessage?: ImMessage | null;
  appendedMessages: ImMessage[];
  recalledMemoryCount: number;
  incomingCall?: ImIncomingCallInvite | null;
  voiceWarning?: string;
}

export interface ImProactiveResult {
  thread: ImThreadSummary;
  appendedMessages: ImMessage[];
  recalledMemoryCount: number;
  incomingCall?: ImIncomingCallInvite | null;
  voiceWarning?: string;
}

export interface ImCreateThreadInput {
  title?: string;
  chatType?: ImChatType;
  characters: string[];
  playerCharacter?: string;
  templateId?: string;
  templateName?: string;
  systemPrompt?: string;
  topic?: string;
  voiceFrequency?: ImVoiceFrequency;
  proactiveEnabled?: boolean;
  proactiveIntervalSec?: number;
  proactiveAllowCalls?: boolean;
}

export interface ImUpdateThreadInput {
  title?: string;
  chatType?: ImChatType;
  characters?: string[];
  playerCharacter?: string;
  templateId?: string;
  templateName?: string;
  systemPrompt?: string;
  topic?: string;
  voiceFrequency?: ImVoiceFrequency;
  proactiveEnabled?: boolean;
  proactiveIntervalSec?: number;
  proactiveAllowCalls?: boolean;
  unreadCount?: number;
}

export interface ImSendMessageInput {
  text?: string;
  attachments?: ImAttachment[];
  callMode?: ImCallMode;
  caller?: string;
}

export interface ImWarmupResult {
  configured: boolean;
  provider: string;
  started: boolean;
  warming?: boolean;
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
  clearMessages(threadId: string, afterSeq?: number): Promise<ImThreadDetail>;
  rerollLastTurn(threadId: string): Promise<ImProactiveResult>;
  triggerProactive(
    threadId: string,
    options?: {
      idleMinutes?: number;
      allowCalls?: boolean;
      acceptedCallMode?: ImCallMode;
      acceptedCaller?: string;
    },
  ): Promise<ImProactiveResult>;
  recordCall(
    threadId: string,
    input: {
      mode: ImCallMode;
      outcome: ImCallRecordOutcome;
      durationSec: number;
      caller?: string;
    },
  ): Promise<{ thread: ImThreadSummary; message: ImMessage }>;
  markVoiceRead(threadId: string, messageId: string): Promise<ImMessage>;
  warmupVoice(): Promise<ImWarmupResult>;
  uploadAttachments(files: File[]): Promise<ImAttachment[]>;
  transcribeAudio(input: { audioDataUrl: string; filename?: string; language?: string }): Promise<ImAsrResult>;
  resolveVoiceUrl(voiceUrl?: string): string;
}
