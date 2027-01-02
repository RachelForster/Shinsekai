/**
 * The playback receipts of one dialog voice, shared by the desktop stage, standalone mode and replay.
 *
 * A playback is named by its `playbackId` (one per try, made by whoever asked for it). After
 * `started` it ends exactly once, with one of the terminal states; the stage never reports a
 * `timeout`: that one belongs to whoever waits for the playback (the backend controller or the
 * standalone turn driver).
 */
export type VoicePlaybackSignal =
  | { playbackId: string; state: "started" }
  | { playbackId: string; state: "finished" }
  | { playbackId: string; state: "interrupted" }
  | { error?: string; playbackId: string; state: "failed" }
  | { playbackId: string; state: "timeout" };

export type VoicePlaybackState = VoicePlaybackSignal["state"];
export type VoicePlaybackTerminalState = Exclude<VoicePlaybackState, "started">;

const PLAYBACK_STATES: ReadonlySet<string> = new Set<VoicePlaybackState>([
  "started",
  "finished",
  "interrupted",
  "failed",
  "timeout",
]);

export function isTerminalVoicePlayback(signal: VoicePlaybackSignal): boolean {
  return signal.state !== "started";
}

/** Reads a receipt sent as a command payload; `status` is the name older senders used for `state`. */
export function readVoicePlaybackSignal(payload: unknown): VoicePlaybackSignal | null {
  if (!payload || typeof payload !== "object") return null;
  const raw = payload as { error?: unknown; playbackId?: unknown; state?: unknown; status?: unknown };
  const state = typeof raw.state === "string" ? raw.state : typeof raw.status === "string" ? raw.status : "";
  const playbackId = typeof raw.playbackId === "string" ? raw.playbackId.trim() : "";
  if (!PLAYBACK_STATES.has(state)) return null;
  if (state === "failed") {
    return { playbackId, state, ...(typeof raw.error === "string" && raw.error ? { error: raw.error } : {}) };
  }
  return { playbackId, state: state as Exclude<VoicePlaybackState, "failed"> };
}
