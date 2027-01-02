import { afterEach, describe, expect, it, vi } from "vitest";

import { PlatformRequestError } from "../../../shared/platform/errors";
import { createChatHttpPlatform } from "../../../shared/platform/slices/chatHttpPlatform";
import type { ChatSnapshot } from "../../../shared/platform/slices/chatTypes";
import {
  ChatCommandQueue,
  bindChatCommandQueueTransport,
  isQueueableChatCommand,
  isTransientP2pCommandError,
  normalizeChatWebSocketUrl,
  resetChatCommandQueueBinding,
  sharedChatCommandQueue,
} from "../../../shared/platform/slices/chatCommandQueue";

function makeSnapshot(overrides: Partial<ChatSnapshot> = {}): ChatSnapshot {
  return {
    dialogText: "hello",
    inputDraft: "",
    options: [],
    sprites: [],
    status: "listening",
    sessionId: "sess-1",
    eventSeq: 10,
    ...overrides,
  };
}

describe("chatCommandQueue", () => {
  afterEach(() => {
    resetChatCommandQueueBinding();
    window.localStorage?.clear();
    vi.restoreAllMocks();
  });

  it("rewrites mismatched WebSocket host and protocol onto active proxy origin", () => {
    expect(normalizeChatWebSocketUrl("ws://127.0.0.1:9001/ws?token=abc", "http://127.0.0.1:54321")).toBe(
      "ws://127.0.0.1:54321/ws?token=abc",
    );

    expect(normalizeChatWebSocketUrl("ws://127.0.0.1:9001/ws", "https://proxy.local:8443")).toBe(
      "wss://proxy.local:8443/ws",
    );

    expect(normalizeChatWebSocketUrl("ws://127.0.0.1:54321/ws", "")).toBe("ws://127.0.0.1:54321/ws");
  });

  it("limits transient P2P queueing to active recoverable P2P transport and queueable commands", () => {
    expect(isTransientP2pCommandError(new Error("boom"), "reconnecting", true)).toBe(true);
    expect(isTransientP2pCommandError(new TypeError("Failed to fetch"), "connected", true)).toBe(true);
    expect(
      isTransientP2pCommandError(new PlatformRequestError("Bad Gateway", 502, "PEER_OFFLINE"), "connected", true),
    ).toBe(true);
    expect(isTransientP2pCommandError(new PlatformRequestError("Bad Request", 400), "reconnecting", true)).toBe(false);

    // Non-P2P or idle/revoked transports must never swallow transient HTTP failures.
    expect(isTransientP2pCommandError(new TypeError("Failed to fetch"), "idle", false)).toBe(false);
    expect(isTransientP2pCommandError(new TypeError("Failed to fetch"), "idle", true)).toBe(false);
    expect(isTransientP2pCommandError(new PlatformRequestError("Unavailable", 503), "auth_revoked", true)).toBe(false);
    expect(isTransientP2pCommandError(new TypeError("Failed to fetch"), "reconnecting", false)).toBe(false);

    expect(isQueueableChatCommand({ type: "send-message", cmdId: "1", payload: { text: "hi", attachments: [] } })).toBe(
      true,
    );
    expect(isQueueableChatCommand({ type: "submit-option", cmdId: "2", payload: "Choice A" })).toBe(true);
    expect(isQueueableChatCommand({ type: "clear-history" })).toBe(false);
    expect(isQueueableChatCommand({ type: "revert-history" })).toBe(false);
    expect(isQueueableChatCommand({ type: "audio-playback-signal" })).toBe(false);
  });

  it("propagates HTTP failures instead of queueing on ordinary desktop/LAN platforms", async () => {
    const requestJson = vi.fn().mockRejectedValue(new TypeError("NetworkError"));
    const chat = createChatHttpPlatform({
      apiBase: "http://127.0.0.1:8765",
      authToken: () => "tok",
      bridgeUrl: (p) => p,
      encodePath: encodeURIComponent,
      exportPackage: vi.fn(),
      isFileList: (items): items is File[] => Array.isArray(items) && items.every((item) => item instanceof File),
      openBridgeWindow: vi.fn(),
      requestBlob: vi.fn(),
      requestJson,
      uploadFiles: vi.fn(),
      waitForTask: vi.fn(),
    });

    await expect(chat.command({ type: "send-message", payload: { text: "hi", attachments: [] } })).rejects.toThrow(
      "NetworkError",
    );
    await expect(chat.command({ type: "clear-history" })).rejects.toThrow("NetworkError");
    expect(sharedChatCommandQueue.size()).toBe(0);
  });

  it("dedupes cmdId, requires session authority, caps at 32, and reconciles before FIFO flush", async () => {
    const queue = new ChatCommandQueue();
    expect(queue.enqueue({ cmdId: "no-sess", type: "dialog-advance" })).toBe(false);
    expect(
      queue.enqueue(
        { cmdId: "c1", type: "send-message", payload: { text: "hi" } },
        { sessionId: "sess-1", baseEventSeq: 10 },
      ),
    ).toBe(true);
    expect(
      queue.enqueue(
        { cmdId: "c1", type: "send-message", payload: { text: "dup" } },
        { sessionId: "sess-1", baseEventSeq: 10 },
      ),
    ).toBe(false);

    for (let i = 2; i <= 35; i += 1) {
      queue.enqueue({ cmdId: `c${i}`, type: "dialog-advance" }, { sessionId: "sess-1", baseEventSeq: 10 });
    }
    expect(queue.size()).toBe(32);

    const order: string[] = [];
    const flushed = await queue.flush(
      async () => {
        order.push("reconcile");
        return makeSnapshot({ sessionId: "sess-1", eventSeq: 10 });
      },
      async (cmd) => {
        order.push(cmd.cmdId);
        return makeSnapshot({ sessionId: "sess-1", eventSeq: 10 });
      },
    );

    expect(flushed).toBe(32);
    expect(order[0]).toBe("reconcile");
    expect(order[1]).toBe("c4");
    expect(order[order.length - 1]).toBe("c35");
    expect(queue.size()).toBe(0);
  });

  it("drops already-confirmed, stale-seq, stale-story-revision, and cross-session items", async () => {
    const queue = new ChatCommandQueue();
    queue.enqueue({ cmdId: "ack-via-ws", type: "send-message" }, { sessionId: "sess-1", baseEventSeq: 10 });
    queue.enqueue(
      { cmdId: "ack-via-story", type: "submit-option" },
      { sessionId: "sess-1", baseEventSeq: 10, baseStoryRevision: 3 },
    );
    queue.enqueue({ cmdId: "stale-seq", type: "send-message" }, { sessionId: "sess-1", baseEventSeq: 9 });
    queue.enqueue(
      { cmdId: "stale-rev", type: "submit-option" },
      { sessionId: "sess-1", baseEventSeq: 12, baseStoryRevision: 2 },
    );
    queue.enqueue({ cmdId: "other-sess", type: "dialog-advance" }, { sessionId: "sess-0", baseEventSeq: 12 });
    queue.enqueue({ cmdId: "valid-cmd", type: "dialog-advance" }, { sessionId: "sess-1", baseEventSeq: 12 });

    queue.markConfirmed("ack-via-ws");
    const sent: string[] = [];
    const flushed = await queue.flush(
      async () =>
        makeSnapshot({
          sessionId: "sess-1",
          eventSeq: 11,
          storyAck: { cmdId: "ack-via-story" },
          story: {
            activeCast: [],
            castRevision: 1,
            currentNodeId: "n2",
            currentNodeTitle: "Node 2",
            objectives: [],
            options: [],
            revision: 3,
            storyId: "s1",
            storyVersion: 1,
            unlockedNotifications: [],
            visibleVariables: [],
          },
        }),
      async (cmd) => {
        sent.push(cmd.cmdId);
        return makeSnapshot({ sessionId: "sess-1", eventSeq: 12 });
      },
    );

    expect(flushed).toBe(1);
    expect(sent).toEqual(["valid-cmd"]);
    expect(queue.size()).toBe(0);
  });

  it("swaps active transport handlers without registering duplicate listeners", async () => {
    const listeners: Array<(snapshot: { state: string }) => void> = [];
    const subscribe = vi.fn((listener: (snapshot: { state: string }) => void) => {
      listeners.push(listener);
      return vi.fn();
    });

    const oldSend = vi.fn();
    const newReconcile = vi.fn().mockResolvedValue(makeSnapshot({ sessionId: "sess-1", eventSeq: 10 }));
    const newSend = vi.fn().mockResolvedValue(makeSnapshot({ sessionId: "sess-1", eventSeq: 11 }));

    bindChatCommandQueueTransport({ reconcileSnapshot: vi.fn(), sendCommand: oldSend }, subscribe);
    bindChatCommandQueueTransport({ reconcileSnapshot: newReconcile, sendCommand: newSend }, subscribe);

    expect(subscribe).toHaveBeenCalledTimes(1);
    sharedChatCommandQueue.enqueue(
      { cmdId: "queued-1", type: "dialog-advance" },
      { sessionId: "sess-1", baseEventSeq: 10 },
    );

    for (const fn of listeners) {
      fn({ state: "connected" });
    }
    await Promise.resolve();
    await Promise.resolve();

    expect(oldSend).not.toHaveBeenCalled();
    expect(newReconcile).toHaveBeenCalledTimes(1);
    expect(newSend).toHaveBeenCalledWith({ cmdId: "queued-1", type: "dialog-advance" });
  });
});
