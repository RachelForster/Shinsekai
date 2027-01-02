import { describe, expect, it, vi } from "vitest";

import { SoundPlayer } from "../../../features/chat-stage/audio/soundPlayer";
import { VoicePrefetchPool } from "../../../features/chat-stage/audio/voicePrefetchPool";
import { emptyChatState } from "../../../features/chat-stage/chatState";
import { stageEventHandlers } from "../../../features/chat-stage/state/eventHandlers";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, reject, resolve };
}

function harness(limit = 8) {
  const downloads = new Map<string, ReturnType<typeof deferred<Blob>>>();
  const fetchBlob = vi.fn((url: string) => {
    const download = deferred<Blob>();
    downloads.set(url, download);
    return download.promise;
  });
  let next = 0;
  const objectUrls = { create: vi.fn(() => `blob:clip-${next++}`), revoke: vi.fn() };
  const pool = new VoicePrefetchPool(fetchBlob, limit, objectUrls);
  return { downloads, fetchBlob, objectUrls, pool };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("VoicePrefetchPool", () => {
  it("hands over a downloaded clip once and frees it when released", async () => {
    const { downloads, objectUrls, pool } = harness();
    pool.prefetch("http://pc/api/media?path=b.wav");
    downloads.get("http://pc/api/media?path=b.wav")?.resolve(new Blob(["b"]));
    await flush();

    const src = pool.take("http://pc/api/media?path=b.wav");
    expect(src).toBe("blob:clip-0");
    expect(pool.take("http://pc/api/media?path=b.wav")).toBeNull();
    pool.release(src);
    pool.release(src);
    pool.release("http://pc/api/media?path=b.wav");
    pool.release("blob:made-elsewhere");
    expect(objectUrls.revoke).toHaveBeenCalledTimes(1);
    expect(objectUrls.revoke).toHaveBeenCalledWith("blob:clip-0");
  });

  it("falls back to the network for a clip still downloading, and drops it when it arrives", async () => {
    const { downloads, objectUrls, pool } = harness();
    pool.prefetch("c.wav");

    expect(pool.take("c.wav")).toBeNull();
    downloads.get("c.wav")?.resolve(new Blob(["c"]));
    await flush();
    expect(objectUrls.create).not.toHaveBeenCalled();
    expect(pool.size).toBe(0);
  });

  it("forgets failed downloads", async () => {
    const { downloads, pool } = harness(2);
    pool.prefetch("a.wav");
    downloads.get("a.wav")?.reject(new Error("offline"));
    await flush();
    expect(pool.size).toBe(0);
    expect(pool.take("a.wav")).toBeNull();
  });

  it("when full, keeps the next clips to play and lets later ones wait for room", async () => {
    const { downloads, fetchBlob, objectUrls, pool } = harness(2);
    for (const name of ["x.wav", "y.wav", "z.wav"]) pool.prefetch(name);
    expect(fetchBlob.mock.calls.map(([url]) => url)).toEqual(["x.wav", "y.wav"]);
    downloads.get("x.wav")?.resolve(new Blob(["x"]));
    downloads.get("y.wav")?.resolve(new Blob(["y"]));
    await flush();
    expect(objectUrls.revoke).not.toHaveBeenCalled();

    expect(pool.take("x.wav")).toBe("blob:clip-0");
    expect(fetchBlob).toHaveBeenLastCalledWith("z.wav");
    downloads.get("z.wav")?.resolve(new Blob(["z"]));
    await flush();
    expect(pool.take("y.wav")).toBe("blob:clip-1");
    expect(pool.take("z.wav")).toBe("blob:clip-2");
  });

  it("drops the clips announced before the one taken, since they were skipped", async () => {
    const { downloads, fetchBlob, objectUrls, pool } = harness(2);
    for (const name of ["a.wav", "b.wav", "c.wav", "d.wav"]) pool.prefetch(name);
    downloads.get("a.wav")?.resolve(new Blob(["a"]));
    downloads.get("b.wav")?.resolve(new Blob(["b"]));
    await flush();

    expect(pool.take("b.wav")).toBe("blob:clip-1");
    expect(objectUrls.revoke).toHaveBeenCalledWith("blob:clip-0");
    expect(pool.take("a.wav")).toBeNull();
    // Room freed by b.wav let c.wav and d.wav download; taking d.wav skips c.wav, and d.wav (not here yet) plays
    // from the network.
    expect(pool.take("d.wav")).toBeNull();
    expect(pool.size).toBe(0);
    expect(fetchBlob.mock.calls.map(([url]) => url)).toEqual(["a.wav", "b.wav", "c.wav", "d.wav"]);
  });

  it("ignores an empty address and forgets waiting clips on clear", () => {
    const { fetchBlob, pool } = harness(1);
    pool.prefetch("");
    pool.prefetch("   ");
    expect(fetchBlob).not.toHaveBeenCalled();
    pool.prefetch("a.wav");
    pool.prefetch("b.wav");
    pool.clear();
    pool.prefetch("c.wav");
    expect(fetchBlob.mock.calls.map(([url]) => url)).toEqual(["a.wav", "c.wav"]);
  });

  it("replaces a clip announced again under the same name", async () => {
    const { downloads, fetchBlob, pool } = harness();
    pool.prefetch("slot.wav");
    downloads.get("slot.wav")?.resolve(new Blob(["old"]));
    await flush();
    pool.prefetch("slot.wav");
    expect(fetchBlob).toHaveBeenCalledTimes(2);
    expect(pool.take("slot.wav")).toBeNull();
  });
});

describe("prefetched voice playback", () => {
  it("plays a prefetched clip from memory and the rest from the network", async () => {
    const { downloads, objectUrls, pool } = harness();
    const sources: string[] = [];
    const player = new SoundPlayer(
      (url) => {
        sources.push(url);
        return { pause: vi.fn(), play: vi.fn(async () => undefined), src: url } as unknown as HTMLAudioElement;
      },
      undefined,
      undefined,
      pool,
    );
    player.prefetchVoice("http://pc/api/media?path=second.wav");
    downloads.get("http://pc/api/media?path=second.wav")?.resolve(new Blob(["2"]));
    await flush();

    player.playVoice("voice-2", "http://pc/api/media?path=second.wav");
    player.stopVoice();
    player.playVoice("voice-3", "http://pc/api/media?path=third.wav");

    expect(sources[0]).toBe("blob:clip-0");
    expect(objectUrls.revoke).toHaveBeenCalledWith("blob:clip-0");
    expect(sources[1]).toContain("path=third.wav");
    expect(sources[1]).toContain("playbackId=voice-3");
  });

  it("turns a tts.prefetch event into a download command", () => {
    const next = stageEventHandlers["tts.prefetch"](
      emptyChatState,
      { seq: 4, ts: 0, type: "tts.prefetch", url: "/api/media?path=second.wav", v: 1 },
      { eventSeq: 4, receivedAt: 0 },
    );
    expect(next.audioCommands.at(-1)).toEqual({ kind: "voice-prefetch", seq: 4, url: "/api/media?path=second.wav" });
    expect(next.status).toBe(emptyChatState.status);
  });
});
