import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  StandaloneChatTurnDriver,
  type ChatTurnDriverContext,
} from "../../../../shared/platform/standalone/ai/standaloneChatTurn";
import { readVoicePlaybackSignal, type VoicePlaybackSignal } from "../../../../shared/platform/voicePlayback";

type Waiting = {
  waitForPlaybackOrAdvance(playbackId: string | null, timeoutMs: number, signal: AbortSignal): Promise<string>;
};

function waitForPlayback(driver: StandaloneChatTurnDriver, playbackId: string) {
  const outcome = { value: "pending" };
  void (driver as unknown as Waiting)
    .waitForPlaybackOrAdvance(playbackId, 30_000, new AbortController().signal)
    .then((value) => (outcome.value = value));
  return outcome;
}

describe("standalone playback receipts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(["finished", "interrupted", "failed"] as const)(
    "a %s receipt as the stage sends it ends the wait for its playback",
    async (state) => {
      const driver = new StandaloneChatTurnDriver({} as ChatTurnDriverContext);
      const outcome = waitForPlayback(driver, "voice-1");

      // The stage's payload names the state `state` (see the shared VoicePlaybackSignal).
      driver.handlePlaybackSignal({ playbackId: "voice-1", rendererId: "r1", state } as VoicePlaybackSignal);
      await vi.advanceTimersByTimeAsync(0);

      expect(outcome.value).toBe("playback");
    },
  );

  it("ignores a start, another playback's end, and still times out after 30 s", async () => {
    const driver = new StandaloneChatTurnDriver({} as ChatTurnDriverContext);
    const outcome = waitForPlayback(driver, "voice-2");

    driver.handlePlaybackSignal({ playbackId: "voice-2", state: "started" });
    driver.handlePlaybackSignal({ playbackId: "voice-1", state: "interrupted" });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(outcome.value).toBe("pending");

    await vi.advanceTimersByTimeAsync(1);
    expect(outcome.value).toBe("timeout");
  });

  it("reads a receipt by state, falls back to the older status field and rejects unknown states", () => {
    expect(readVoicePlaybackSignal({ playbackId: " voice-1 ", rendererId: "r1", state: "interrupted" })).toEqual({
      playbackId: "voice-1",
      state: "interrupted",
    });
    expect(readVoicePlaybackSignal({ playbackId: "voice-1", status: "finished" })).toEqual({
      playbackId: "voice-1",
      state: "finished",
    });
    expect(readVoicePlaybackSignal({ error: "decode", playbackId: "voice-1", state: "failed" })).toEqual({
      error: "decode",
      playbackId: "voice-1",
      state: "failed",
    });
    expect(readVoicePlaybackSignal({ playbackId: "voice-1", state: "paused" })).toBeNull();
    expect(readVoicePlaybackSignal(null)).toBeNull();
  });
});
