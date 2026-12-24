import { describe, expect, it, vi } from "vitest";

import { SoundPlayer } from "../../../features/chat-stage/audio/soundPlayer";
import { VoiceAnalyser } from "../../../features/chat-stage/audio/voiceAnalyser";

class FakeAudio {
  currentTime = 0;
  loop = false;
  onended: ((this: GlobalEventHandlers, ev: Event) => unknown) | null = null;
  onerror: OnErrorEventHandler = null;
  paused = true;
  preload = "";
  volume = 1;

  constructor(readonly src: string) {}

  pause = vi.fn(() => {
    this.paused = true;
  });

  play = vi.fn(async () => {
    this.paused = false;
  });

  finish() {
    this.paused = true;
    this.onended?.call(this as unknown as GlobalEventHandlers, new Event("ended"));
  }
}

function createHarness() {
  const audio: FakeAudio[] = [];
  const player = new SoundPlayer((url) => {
    const item = new FakeAudio(url);
    audio.push(item);
    return item as unknown as HTMLAudioElement;
  });
  return { audio, player };
}

describe("SoundPlayer", () => {
  it("pauses the shared voice at its current position and resumes without a new playback identity", async () => {
    const { audio, player } = createHarness();
    const signal = vi.fn();
    player.subscribeVoiceSignal(signal);
    player.playVoice("replay-voice", "archived.wav");
    await Promise.resolve();
    audio[0].currentTime = 3.5;
    player.setVoicePaused(true);
    expect(audio[0].paused).toBe(true);
    expect(audio[0].currentTime).toBe(3.5);
    player.setVoicePaused(false);
    await Promise.resolve();
    expect(audio).toHaveLength(1);
    expect(audio[0].currentTime).toBe(3.5);
    expect(signal.mock.calls).toEqual([[{ playbackId: "replay-voice", state: "started" }]]);
    audio[0].finish();
    expect(signal).toHaveBeenLastCalledWith({ playbackId: "replay-voice", state: "finished" });
    player.dispose();
  });

  it("holds a late voice request while paused until the user resumes", async () => {
    const { audio, player } = createHarness();
    player.setVoicePaused(true);
    player.playVoice("late", "generated.wav");
    expect(audio[0].play).not.toHaveBeenCalled();
    player.setVoicePaused(false);
    await Promise.resolve();
    expect(audio[0].play).toHaveBeenCalledTimes(1);
    player.dispose();
  });
  it.each(["", "http://127.0.0.1:8787"])(
    "loads newly generated speech after the 100-file cache wraps (%s)",
    async (base) => {
      const files = new Map<string, string>();
      const browserCache = new Map<string, string>();
      const heard: string[] = [];
      const audio: FakeAudio[] = [];
      const player = new SoundPlayer((url) => {
        const request = new URL(url, window.location.href);
        expect(request.searchParams.get("shinsekai_bridge_token")).toBe("test+token");
        expect(request.hash).toBe("#voice");
        // Model the browser reusing an already fetched URL after a disk overwrite.
        if (!browserCache.has(url)) {
          browserCache.set(url, files.get(request.searchParams.get("path")!)!);
        }
        heard.push(browserCache.get(url)!);
        const item = new FakeAudio(url);
        audio.push(item);
        return item as unknown as HTMLAudioElement;
      });

      for (let index = 0; index <= 100; index += 1) {
        const path = `cache/audio/${index % 100}.wav`;
        files.set(path, `Speech ${index}`);
        player.playVoice(
          `playback-${index}`,
          `${base}/api/media?path=${encodeURIComponent(path)}&shinsekai_bridge_token=test%2Btoken#voice`,
        );
        await Promise.resolve();
        audio[index].finish();
      }

      expect(heard).toEqual(Array.from({ length: 101 }, (_, index) => `Speech ${index}`));
      player.dispose();
    },
  );

  it("uses separate requests for queued plays of the same bridge media path", async () => {
    const { audio, player } = createHarness();
    const url = "http://127.0.0.1:8787/api/media?path=cache%2Faudio%2F0.wav";
    player.playVoice("first", url);
    player.playVoice("second", url);
    await Promise.resolve();
    audio[0].finish();
    await Promise.resolve();
    expect(audio).toHaveLength(2);
    expect(audio[0].src).not.toBe(audio[1].src);
    player.dispose();
  });

  it.each([
    "https://cdn.example.com/speech.wav?signature=keep-this",
    "blob:http://localhost/audio-id",
    "data:audio/wav;base64,UklGRg==",
    "/assets/preset.wav",
  ])("preserves non-bridge voice URLs (%s)", (url) => {
    const { audio, player } = createHarness();
    player.playVoice("voice", url);
    expect(audio[0].src).toBe(url);
    player.dispose();
  });

  it("emits avatar boundaries for actual queued speakers and does not treat interruption as a sentence ending", async () => {
    const audio: FakeAudio[] = [];
    const boundary = vi.fn();
    const player = new SoundPlayer(
      (url) => {
        const item = new FakeAudio(url);
        audio.push(item);
        return item as unknown as HTMLAudioElement;
      },
      undefined,
      boundary,
    );
    player.playVoice("one", "one.wav", 1, "A");
    player.playVoice("two", "two.wav", 1, "B");
    await Promise.resolve();
    expect(boundary.mock.calls).toEqual([["A", "started"]]);
    audio[0].finish();
    await Promise.resolve();
    expect(boundary.mock.calls).toEqual([
      ["A", "started"],
      ["A", "finished"],
      ["B", "started"],
    ]);
    player.stopVoice();
    audio[1].finish();
    expect(boundary).toHaveBeenCalledTimes(3);
    player.dispose();
  });
  it("retains queued character identity and clears the voice analyser between speakers", async () => {
    const start = vi.spyOn(VoiceAnalyser.prototype, "start").mockImplementation(() => {});
    const stop = vi.spyOn(VoiceAnalyser.prototype, "stop").mockImplementation(() => {});
    const audio: FakeAudio[] = [];
    const player = new SoundPlayer((url) => {
      const item = new FakeAudio(url);
      audio.push(item);
      return item as unknown as HTMLAudioElement;
    }, vi.fn());
    player.playVoice("one", "one.wav", 1, "A");
    player.playVoice("two", "two.wav", 1, "B");
    await Promise.resolve();
    expect(start).toHaveBeenLastCalledWith(audio[0], "A", undefined);
    audio[0].finish();
    await Promise.resolve();
    expect(stop).toHaveBeenCalled();
    expect(start).toHaveBeenLastCalledWith(audio[1], "B", undefined);
    player.stopVoice();
    expect(stop).toHaveBeenCalledTimes(2);
    player.dispose();
    start.mockRestore();
    stop.mockRestore();
  });
  it("keeps BGM looping while voice and effects use independent channels", async () => {
    const { audio, player } = createHarness();
    const signals: Array<{ playbackId: string; state: string }> = [];
    player.subscribeVoiceSignal((signal) => signals.push(signal));

    player.setBgm("bgm.mp3", 0.4);
    player.playVoice("voice-1", "voice-1.wav");
    player.playVoice("voice-2", "voice-2.wav");
    player.playEffect("impact.wav");
    player.startLoopEffect("rain", "rain.wav");
    await Promise.resolve();

    expect(audio).toHaveLength(4);
    expect(audio[0]).toMatchObject({ loop: true, src: "bgm.mp3", volume: 0.4 });
    expect(audio[1].src).toBe("voice-1.wav");
    expect(audio[2].src).toBe("impact.wav");
    expect(audio[3]).toMatchObject({ loop: true, src: "rain.wav" });

    audio[1].finish();
    await Promise.resolve();
    expect(audio).toHaveLength(5);
    expect(audio[4].src).toBe("voice-2.wav");
    expect(signals).toContainEqual({ playbackId: "voice-1", state: "started" });
    expect(signals).toContainEqual({ playbackId: "voice-1", state: "finished" });

    player.stopLoopEffect("rain");
    expect(audio[3].pause).toHaveBeenCalledOnce();
  });

  it("applies the configured volume to new and active sound effects", async () => {
    const { audio, player } = createHarness();

    player.playEffect("impact.wav");
    player.startLoopEffect("rain", "rain.wav");
    player.setEffectVolume(0.35);
    player.playEffect("typing.wav");
    await Promise.resolve();

    expect(audio).toHaveLength(3);
    expect(audio.map((item) => item.volume)).toEqual([0.35, 0.35, 0.35]);
  });

  it("plays a one-shot effect asset only once while its instance is alive", async () => {
    const { audio, player } = createHarness();

    player.playEffect("footsteps.wav");
    player.playEffect("footsteps.wav");
    await Promise.resolve();

    expect(audio).toHaveLength(1);
    audio[0].finish();
    player.playEffect("footsteps.wav");
    expect(audio).toHaveLength(2);
  });

  it("keeps one loop instance per asset even when different aliases start it", async () => {
    const { audio, player } = createHarness();

    player.startLoopEffect("rain", "rain.wav");
    player.startLoopEffect("雨声", "rain.wav");
    await Promise.resolve();

    expect(audio).toHaveLength(1);
    expect(audio[0].play).toHaveBeenCalledTimes(1);

    player.stopLoopEffect("rain");
    expect(audio[0].pause).toHaveBeenCalledOnce();

    player.stopLoopEffect("雨声");
    expect(audio[0].pause).toHaveBeenCalledOnce();
  });

  it("keeps ambient audio in sync without restarting unchanged assets", async () => {
    const { audio, player } = createHarness();

    player.setAmbientAudio([{ key: "ambient:rain", url: "rain.wav" }]);
    player.setAmbientAudio([{ key: "ambient:rain", url: "rain.wav" }]);
    await Promise.resolve();

    expect(audio).toHaveLength(1);
    player.setAmbientAudio([]);
    expect(audio[0].pause).toHaveBeenCalledOnce();
  });

  it("replaces the previous asset when the same loop key moves to a new one", async () => {
    const { audio, player } = createHarness();

    player.startLoopEffect("weather", "rain.wav");
    player.startLoopEffect("weather", "storm.wav");
    await Promise.resolve();

    expect(audio).toHaveLength(2);
    expect(audio[0].pause).toHaveBeenCalledOnce();
    expect(audio[1]).toMatchObject({ loop: true, src: "storm.wav" });
  });

  it("reports autoplay blocking and retries active channels after unlock", async () => {
    const { audio, player } = createHarness();
    const lockStates: boolean[] = [];
    player.subscribeLock((locked) => lockStates.push(locked));
    const blocked = Object.assign(new Error("autoplay blocked"), { name: "NotAllowedError" });

    player.setBgm("bgm.mp3");
    audio[0].play.mockRejectedValueOnce(blocked);
    audio[0].paused = true;
    player.setBgm("bgm.mp3");
    await Promise.resolve();
    await Promise.resolve();

    expect(lockStates.at(-1)).toBe(true);
    await player.unlock();
    expect(lockStates.at(-1)).toBe(false);
  });

  it("does not report voice start until autoplay is unlocked", async () => {
    const signals: Array<{ playbackId: string; state: string }> = [];
    const blocked = Object.assign(new Error("autoplay blocked"), { name: "NotAllowedError" });
    const audio = new FakeAudio("voice.wav");
    audio.play.mockRejectedValueOnce(blocked);
    const player = new SoundPlayer(() => audio as unknown as HTMLAudioElement);
    player.subscribeVoiceSignal((signal) => signals.push(signal));

    player.playVoice("voice-locked", "voice.wav");
    await Promise.resolve();
    await Promise.resolve();

    expect(signals).toEqual([]);
    await player.unlock();
    expect(signals).toEqual([{ playbackId: "voice-locked", state: "started" }]);

    audio.finish();
    expect(signals.at(-1)).toEqual({ playbackId: "voice-locked", state: "finished" });
  });

  it("ends a stopped voice exactly once with interrupted and drops its mouth at once", async () => {
    vi.useFakeTimers();
    try {
      const audio: FakeAudio[] = [];
      const mouth = vi.fn();
      const boundary = vi.fn();
      const player = new SoundPlayer(
        (url) => {
          const item = new FakeAudio(url);
          audio.push(item);
          return item as unknown as HTMLAudioElement;
        },
        mouth,
        boundary,
      );
      const signals: Array<{ playbackId: string; state: string }> = [];
      player.subscribeVoiceSignal((signal) => signals.push(signal));
      player.playVoice("one", "one.wav", 1, "A");
      player.playVoice("two", "two.wav", 1, "B");
      await vi.advanceTimersByTimeAsync(0);

      player.stopVoice();
      // Late element events and a repeated stop add nothing.
      audio[0].finish();
      audio[0].onerror?.call(audio[0] as unknown as GlobalEventHandlers, new Event("error"));
      player.stopVoice("one");
      await vi.advanceTimersByTimeAsync(1000);

      expect(signals).toEqual([
        { playbackId: "one", state: "started" },
        { playbackId: "one", state: "interrupted" },
        { playbackId: "two", state: "interrupted" },
      ]);
      expect(mouth).toHaveBeenLastCalledWith("A", 0);
      // An interruption is not a sentence ending.
      expect(boundary.mock.calls).toEqual([["A", "started"]]);
      player.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends a queued voice stopped by its id with interrupted and keeps the playing one", async () => {
    const { audio, player } = createHarness();
    const signals: Array<{ playbackId: string; state: string }> = [];
    player.subscribeVoiceSignal((signal) => signals.push(signal));
    player.playVoice("one", "one.wav");
    player.playVoice("two", "two.wav");
    await Promise.resolve();

    player.stopVoice("two");
    audio[0].finish();

    expect(signals).toEqual([
      { playbackId: "one", state: "started" },
      { playbackId: "two", state: "interrupted" },
      { playbackId: "one", state: "finished" },
    ]);
    expect(audio).toHaveLength(1);
    player.dispose();
  });

  it("reports nothing more once the stage goes away", async () => {
    const { player } = createHarness();
    const signals: Array<{ playbackId: string; state: string }> = [];
    player.subscribeVoiceSignal((signal) => signals.push(signal));
    player.playVoice("one", "one.wav");
    await Promise.resolve();

    player.dispose();

    expect(signals).toEqual([{ playbackId: "one", state: "started" }]);
  });
});
