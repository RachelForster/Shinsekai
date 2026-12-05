import { PlatformRequestError } from "../errors";
import { p2pConnectionManager } from "../p2pConnectionManager";
import type { ChatUpstreamCommand } from "./chatTypes";

const MAX_QUEUED_COMMANDS = 32;

/**
 * Ensures the WebSocket URL shares the active bridge origin (essential when
 * connected through the mobile P2P local loopback proxy).
 */
export function normalizeChatWebSocketUrl(wsUrl: string, bridgeHttpBase: string): string {
  try {
    const target = new URL(wsUrl);
    if (!bridgeHttpBase.trim()) {
      return target.toString();
    }
    const bridge = new URL(bridgeHttpBase);
    if (bridge.protocol !== "http:" && bridge.protocol !== "https:") {
      return target.toString();
    }
    const expectedProtocol = bridge.protocol === "https:" ? "wss:" : "ws:";
    if (target.host !== bridge.host || target.protocol !== expectedProtocol) {
      target.protocol = expectedProtocol;
      target.host = bridge.host;
    }
    return target.toString();
  } catch {
    return wsUrl;
  }
}

export function isTransientP2pCommandError(error: unknown, p2pState: string): boolean {
  if (p2pState === "connecting" || p2pState === "reconnecting" || p2pState === "discovering") {
    return true;
  }
  if (error instanceof PlatformRequestError) {
    return error.status === 502 || error.status === 503 || error.errorCode === "PEER_OFFLINE";
  }
  return error instanceof TypeError;
}

export class ChatCommandQueue {
  private readonly pending: ChatUpstreamCommand[] = [];
  private readonly seenCmdIds = new Set<string>();
  private flushing = false;

  size(): number {
    return this.pending.length;
  }

  enqueue(command: ChatUpstreamCommand): boolean {
    const id = command.cmdId?.trim();
    if (!id || this.seenCmdIds.has(id)) {
      return false;
    }
    if (this.pending.length >= MAX_QUEUED_COMMANDS) {
      const dropped = this.pending.shift();
      if (dropped?.cmdId) {
        this.seenCmdIds.delete(dropped.cmdId);
      }
    }
    this.pending.push(command);
    this.seenCmdIds.add(id);
    return true;
  }

  clear(): void {
    this.pending.length = 0;
    this.seenCmdIds.clear();
  }

  async flush(
    reconcileSnapshot: () => Promise<void>,
    sendCommand: (command: ChatUpstreamCommand) => Promise<void>,
  ): Promise<number> {
    if (this.flushing || this.pending.length === 0) {
      return 0;
    }
    this.flushing = true;
    let flushedCount = 0;
    try {
      await reconcileSnapshot();
      while (this.pending.length > 0) {
        const next = this.pending[0];
        await sendCommand(next);
        this.pending.shift();
        if (next.cmdId) {
          this.seenCmdIds.delete(next.cmdId);
        }
        flushedCount += 1;
      }
      return flushedCount;
    } finally {
      this.flushing = false;
    }
  }
}

export interface ChatCommandQueueFlushHandlers {
  reconcileSnapshot: () => Promise<void>;
  sendCommand: (command: ChatUpstreamCommand) => Promise<void>;
}

export const sharedChatCommandQueue = new ChatCommandQueue();

let activeFlushHandlers: ChatCommandQueueFlushHandlers | null = null;
let unsubscribeFlushListener: (() => void) | null = null;
let subscribedSource: ((listener: (snapshot: { state: string }) => void) => () => void) | null = null;

export function bindChatCommandQueueTransport(
  flushFns: ChatCommandQueueFlushHandlers,
  subscribe?: (listener: (snapshot: { state: string }) => void) => () => void,
): void {
  activeFlushHandlers = flushFns;
  if (unsubscribeFlushListener && subscribe !== undefined && subscribedSource !== subscribe) {
    unsubscribeFlushListener();
    unsubscribeFlushListener = null;
  }
  if (!unsubscribeFlushListener) {
    const subscribeFn = subscribe ?? ((listener) => p2pConnectionManager.subscribe(listener));
    subscribedSource = subscribe ?? null;
    unsubscribeFlushListener = subscribeFn((snapshot) => {
      if (snapshot.state === "connected" && sharedChatCommandQueue.size() > 0 && activeFlushHandlers) {
        const current = activeFlushHandlers;
        void sharedChatCommandQueue.flush(current.reconcileSnapshot, current.sendCommand);
      }
    });
  }
}

export function resetChatCommandQueueBinding(): void {
  unsubscribeFlushListener?.();
  unsubscribeFlushListener = null;
  subscribedSource = null;
  activeFlushHandlers = null;
  sharedChatCommandQueue.clear();
}
