import { afterEach, describe, expect, it, vi } from "vitest";

import { PlatformRequestError } from "../../../shared/platform/errors";
import {
  ChatCommandQueue,
  bindChatCommandQueueTransport,
  isTransientP2pCommandError,
  normalizeChatWebSocketUrl,
  resetChatCommandQueueBinding,
  sharedChatCommandQueue,
} from "../../../shared/platform/slices/chatCommandQueue";

describe("chatCommandQueue", () => {
  afterEach(() => {
    resetChatCommandQueueBinding();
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

  it("classifies transient P2P disconnect errors cleanly", () => {
    expect(isTransientP2pCommandError(new Error("boom"), "reconnecting")).toBe(true);
    expect(isTransientP2pCommandError(new TypeError("Failed to fetch"), "connected")).toBe(true);
    expect(isTransientP2pCommandError(new PlatformRequestError("Bad Gateway", 502, "PEER_OFFLINE"), "connected")).toBe(
      true,
    );
    expect(isTransientP2pCommandError(new PlatformRequestError("Bad Request", 400), "connected")).toBe(false);
  });

  it("dedupes cmdId, caps queue at 32, and reconciles snapshot before FIFO flush", async () => {
    const queue = new ChatCommandQueue();
    expect(queue.enqueue({ cmdId: "c1", type: "send-message", payload: { text: "hi" } })).toBe(true);
    expect(queue.enqueue({ cmdId: "c1", type: "send-message", payload: { text: "dup" } })).toBe(false);

    for (let i = 2; i <= 35; i += 1) {
      queue.enqueue({ cmdId: `c${i}`, type: "dialog-advance" });
    }
    expect(queue.size()).toBe(32);

    const order: string[] = [];
    const flushed = await queue.flush(
      async () => {
        order.push("reconcile");
      },
      async (cmd) => {
        order.push(cmd.cmdId ?? "");
      },
    );

    expect(flushed).toBe(32);
    expect(order[0]).toBe("reconcile");
    // c1, c2, c3 were evicted once 35 total items entered capacity 32.
    expect(order[1]).toBe("c4");
    expect(order[order.length - 1]).toBe("c35");
    expect(queue.size()).toBe(0);
  });

  it("swaps active transport handlers without registering duplicate listeners", async () => {
    const listeners: Array<(snapshot: { state: string }) => void> = [];
    const unsubscribeSpy = vi.fn();
    const subscribe = vi.fn((listener: (snapshot: { state: string }) => void) => {
      listeners.push(listener);
      return unsubscribeSpy;
    });

    const oldSend = vi.fn();
    const newReconcile = vi.fn().mockResolvedValue(undefined);
    const newSend = vi.fn().mockResolvedValue(undefined);

    bindChatCommandQueueTransport({ reconcileSnapshot: vi.fn(), sendCommand: oldSend }, subscribe);
    bindChatCommandQueueTransport({ reconcileSnapshot: newReconcile, sendCommand: newSend }, subscribe);

    expect(subscribe).toHaveBeenCalledTimes(1);
    sharedChatCommandQueue.enqueue({ cmdId: "queued-1", type: "dialog-advance" });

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
