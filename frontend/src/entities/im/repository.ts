import { getPlatform } from "../../shared/platform/platform";
import type {
  ImCreateThreadInput,
  ImForwardMessagesInput,
  ImSendMessageInput,
  ImUpdateThreadInput,
} from "../../shared/platform/types";

export const imThreadsQueryKey = ["im", "threads"] as const;

export function imThreadDetailQueryKey(threadId: string) {
  return ["im", "threads", threadId] as const;
}

export function listImThreads() {
  return getPlatform().im.listThreads();
}

export function createImThread(input: ImCreateThreadInput) {
  return getPlatform().im.createThread(input);
}

export function getImThread(threadId: string) {
  return getPlatform().im.getThread(threadId);
}

export function updateImThread(threadId: string, patch: ImUpdateThreadInput) {
  return getPlatform().im.updateThread(threadId, patch);
}

export function deleteImThread(threadId: string) {
  return getPlatform().im.deleteThread(threadId);
}

export function sendImMessage(threadId: string, input: ImSendMessageInput) {
  return getPlatform().im.sendMessage(threadId, input);
}

export function forwardImMessages(threadId: string, input: ImForwardMessagesInput) {
  return getPlatform().im.forwardMessages(threadId, input);
}

export function clearImMessages(threadId: string, afterSeq?: number) {
  return getPlatform().im.clearMessages(threadId, afterSeq);
}

export function rerollImLastTurn(threadId: string) {
  return getPlatform().im.rerollLastTurn(threadId);
}

export function triggerImProactive(
  threadId: string,
  options?: {
    idleMinutes?: number;
    allowCalls?: boolean;
    acceptedCallMode?: "voice" | "video";
    acceptedCaller?: string;
    declinedCallMode?: "voice" | "video";
    declinedCaller?: string;
  },
) {
  return getPlatform().im.triggerProactive(threadId, options);
}

export function recordImCall(
  threadId: string,
  input: {
    mode: "voice" | "video";
    outcome: "ended" | "missed" | "declined" | "cancelled";
    durationSec: number;
    caller?: string;
  },
) {
  return getPlatform().im.recordCall(threadId, input);
}

export function markImVoiceRead(threadId: string, messageId: string) {
  return getPlatform().im.markVoiceRead(threadId, messageId);
}

export function warmupImVoice() {
  return getPlatform().im.warmupVoice();
}

export function uploadImAttachments(files: File[]) {
  return getPlatform().im.uploadAttachments(files);
}

export function transcribeImAudio(input: { audioDataUrl: string; filename?: string; language?: string }) {
  return getPlatform().im.transcribeAudio(input);
}

export function resolveImVoiceUrl(voiceUrl?: string): string {
  return getPlatform().im.resolveVoiceUrl(voiceUrl);
}
