import type { TranslateFn } from "../../../shared/i18n";
import type { ImCallMode } from "../../../shared/platform/types";

export type ImCallRecordOutcome = "ended" | "missed" | "declined" | "cancelled";

export interface ImCallRecordData {
  mode: ImCallMode;
  outcome: ImCallRecordOutcome;
  durationSec: number;
  caller: string;
}

const CALL_RECORD_PATTERN =
  /^\s*(?:[^：:\n]{1,36}[：:]\s*)?\[Shinsekai:call\|(voice|video)\|(ended|missed|declined|cancelled)\|(\d+)\|([^\]]*)\]\s*$/;

export function parseImCallRecord(text: string | null | undefined): ImCallRecordData | null {
  const match = String(text ?? "").match(CALL_RECORD_PATTERN);
  if (!match) {
    return null;
  }
  return {
    mode: match[1] === "video" ? "video" : "voice",
    outcome: match[2] as ImCallRecordOutcome,
    durationSec: Math.max(0, Number.parseInt(match[3], 10) || 0),
    caller: (match[4] ?? "").trim(),
  };
}

export function formatCallDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatVoiceDurationSeconds(durationMs?: number): number {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs <= 0) {
    return 3;
  }
  return Math.max(1, Math.min(60, Math.round(durationMs / 1000)));
}

export function formatCallRecordLabel(record: ImCallRecordData, t: TranslateFn): string {
  const video = record.mode === "video";
  if (record.outcome === "ended") {
    return t(video ? "im.callRecord.videoEnded" : "im.callRecord.voiceEnded", {
      duration: formatCallDuration(record.durationSec),
    });
  }
  if (record.outcome === "missed") {
    return t(video ? "im.callRecord.videoMissed" : "im.callRecord.voiceMissed");
  }
  if (record.outcome === "declined") {
    return t(video ? "im.callRecord.videoDeclined" : "im.callRecord.voiceDeclined");
  }
  return t(video ? "im.callRecord.videoCancelled" : "im.callRecord.voiceCancelled");
}
