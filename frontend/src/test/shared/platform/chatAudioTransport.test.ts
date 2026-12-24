import { afterEach, describe, expect, it, vi } from "vitest";

import { sendChatAudioChunk } from "../../../entities/chat/repository";
import { createHttpPlatform } from "../../../shared/platform/httpPlatform";
import { resetPlatformForModeSwitch } from "../../../shared/platform/platform";

function mockSnapshotResponse() {
  return Promise.resolve({
    json: () =>
      Promise.resolve({
        backgroundPath: "",
        characterName: "Nanami",
        dialogText: "",
        eventSeq: 0,
        inputDraft: "",
        options: [],
        sessionId: "session-1",
        sprites: [],
        status: "idle",
        wsUrl: "ws://127.0.0.1:8788/ws",
      }),
    ok: true,
    status: 200,
    statusText: "OK",
  } as Response);
}

describe("chatAudioTransport", () => {
  afterEach(() => {
    delete window.__SHINSEKAI_IPC__;
    resetPlatformForModeSwitch();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends valid PCM frames only while the event WebSocket is open and returns false otherwise", async () => {
    class FakeWebSocket {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSING = 2;
      static CLOSED = 3;
      static instances: FakeWebSocket[] = [];

      bufferedAmount = 0;
      onclose: ((event: Event) => void) | null = null;
      onerror: ((event: Event) => void) | null = null;
      onmessage: ((event: MessageEvent<string>) => void) | null = null;
      onopen: ((event: Event) => void) | null = null;
      readyState = FakeWebSocket.OPEN;
      send = vi.fn();
      close = vi.fn();

      constructor(public url: string) {
        FakeWebSocket.instances.push(this);
      }
    }

    vi.stubGlobal("fetch", vi.fn(mockSnapshotResponse));
    vi.stubGlobal("WebSocket", FakeWebSocket as unknown as typeof WebSocket);

    const platform = createHttpPlatform("http://127.0.0.1:8787", "token");
    const validChunk = new ArrayBuffer(3200);

    // Before WebSocket connects
    expect(platform.chat.sendAudioChunk?.(validChunk)).toBe(false);

    const unsubscribe = platform.chat.subscribeEvents(vi.fn());
    await new Promise((resolve) => setTimeout(resolve, 0));

    const ws = FakeWebSocket.instances[0];
    expect(ws).toBeDefined();
    ws?.onopen?.(new Event("open"));

    window.__SHINSEKAI_IPC__ = platform;
    resetPlatformForModeSwitch();

    expect(sendChatAudioChunk(validChunk)).toBe(true);
    expect(ws?.send).toHaveBeenCalledWith(validChunk);

    // Reject empty, odd-byte, oversized, or backpressured frames
    expect(platform.chat.sendAudioChunk?.(new ArrayBuffer(0))).toBe(false);
    expect(platform.chat.sendAudioChunk?.(new ArrayBuffer(3))).toBe(false);
    expect(platform.chat.sendAudioChunk?.(new ArrayBuffer(65538))).toBe(false);

    ws!.bufferedAmount = 65537;
    expect(platform.chat.sendAudioChunk?.(validChunk)).toBe(false);
    ws!.bufferedAmount = 0;

    // Closed WebSocket rejects sends
    ws!.readyState = FakeWebSocket.CLOSED;
    expect(platform.chat.sendAudioChunk?.(validChunk)).toBe(false);

    // Reopen and verify unsubscribe clears activeEventSocket
    ws!.readyState = FakeWebSocket.OPEN;
    expect(platform.chat.sendAudioChunk?.(validChunk)).toBe(true);
    unsubscribe();
    expect(platform.chat.sendAudioChunk?.(validChunk)).toBe(false);
  });
});
