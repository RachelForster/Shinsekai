import {
  getMessageAltText,
  getMessageCallRecordSegment,
  getMessageVoiceSegment,
  isVoiceOnlyMessage,
} from "../../../shared/platform/slices/imSegments";
import type { ImMessage, ImThreadSummary } from "../../../shared/platform/types";

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Counts normalized reading/typing units in a message, weighting CJK
 * ideographs/kana/hangul at 1 unit and non-whitespace Latin/symbol chars at 0.5.
 */
export function countImPacingUnits(msg: Pick<ImMessage, "message" | "altMessage">): number {
  const text = getMessageAltText(msg).trim();
  if (!text) return 0;
  let units = 0;
  for (const ch of text) {
    if (/\s/.test(ch)) continue;
    units += CJK_CHAR_RE.test(ch) ? 1 : 0.5;
  }
  return units > 0 ? Math.max(1, Math.ceil(units)) : 0;
}

/**
 * Computes natural display delay (ms) for an assistant reply bubble based on its
 * length or voice duration so consecutive bubbles drip in smoothly.
 */
export function computeImReplyDelayMs(msg: ImMessage, index: number): number {
  if (msg.role !== "assistant" || getMessageCallRecordSegment(msg)) {
    return 0;
  }
  if (isVoiceOnlyMessage(msg)) {
    const voice = getMessageVoiceSegment(msg);
    const durationMs = voice?.data.duration_ms ?? 0;
    const workMs = durationMs > 0 ? durationMs * 0.35 : countImPacingUnits(msg) * 90;
    if (index === 0) {
      return clamp(Math.round(400 + workMs * 0.65), 450, 2000);
    }
    return clamp(Math.round(650 + workMs), 800, 3200);
  }
  const units = countImPacingUnits(msg);
  if (index === 0) {
    return clamp(Math.round(320 + units * 45), 400, 2000);
  }
  return clamp(Math.round(600 + units * 85), 750, 4200);
}

/**
 * Builds an intermediate thread summary preview as each reply bubble reveals,
 * returning the exact server summary when the final bubble lands.
 */
export function buildRevealedThreadSummary(
  baseThread: ImThreadSummary,
  revealedMsg: ImMessage,
  isFinal: boolean,
): ImThreadSummary {
  if (isFinal) return baseThread;
  const preview = getMessageAltText(revealedMsg).slice(0, 120);
  return {
    ...baseThread,
    lastMessageAt: revealedMsg.createdAt || baseThread.lastMessageAt,
    lastPreview: preview || baseThread.lastPreview,
    updatedAt: Math.max(baseThread.updatedAt, revealedMsg.createdAt || 0),
  };
}
