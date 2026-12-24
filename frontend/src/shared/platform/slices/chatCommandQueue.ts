import { PlatformRequestError } from "../errors";
import { p2pConnectionManager } from "../p2pConnectionManager";
import { getRemoteBridgeConfig, isRemotePcActive } from "../runtimeTarget";
import type { ChatCommand, ChatCommandResult, ChatSnapshot, ChatUpstreamCommand } from "./chatTypes";

const MAX_QUEUED_COMMANDS = 32;
const MAX_CONFIRMED_CMD_IDS = 128;

const NON_QUEUEABLE_COMMAND_TYPES = new Set<ChatCommand["type"]>([
  "audio-playback-signal",
  "begin-asr-hold",
  "cancel-asr-hold",
  "chat-input-state",
  "clear-history",
  "copy-history",
  "dismiss-cg",
  "dismiss-plugin-page",
  "finish-asr-hold",
  "open-history",
  "pause-asr",
  "resume-asr",
  "revert-history",
]);

export function isQueueableChatCommand(command: ChatCommand): command is ChatUpstreamCommand {
  return !NON_QUEUEABLE_COMMAND_TYPES.has(command.type);
}

export function isActiveP2pTransport(): boolean {
  return isRemotePcActive() && getRemoteBridgeConfig().transportType === "iroh";
}

export interface ChatCommandAuthority {
  sessionId: string;
  baseEventSeq?: number;
  baseStoryRevision?: number;
}

export interface QueuedChatCommand {
  command: ChatUpstreamCommand;
  sessionId: string;
  baseEventSeq?: number;
  baseStoryRevision?: number;
}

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

export function isTransientP2pCommandError(error: unknown, p2pState: string, isP2pTransportActive = true): boolean {
  if (!isP2pTransportActive || p2pState === "idle" || p2pState === "auth_revoked") {
    return false;
  }
  if (error instanceof PlatformRequestError && error.status >= 400 && error.status < 500) {
    return false;
  }
  if (
    p2pState === "discovering" ||
    p2pState === "connecting" ||
    p2pState === "authenticating" ||
    p2pState === "reconnecting" ||
    p2pState === "peer_offline"
  ) {
    return true;
  }
  if (p2pState === "connected") {
    if (error instanceof PlatformRequestError) {
      return error.status === 502 || error.status === 503 || error.errorCode === "PEER_OFFLINE";
    }
    return error instanceof TypeError;
  }
  return false;
}

function snapshotConfirmsCmdId(snapshot: ChatSnapshot, cmdId: string): boolean {
  const ack = snapshot.storyAck;
  if (!ack || typeof ack !== "object") {
    return false;
  }
  return ack.cmdId === cmdId || ack.commandId === cmdId;
}

function isQueuedEntryValidForSnapshot(
  entry: QueuedChatCommand,
  snapshot: ChatSnapshot,
  confirmedIds: ReadonlySet<string>,
): boolean {
  if (!snapshot.sessionId || snapshot.sessionId !== entry.sessionId) {
    return false;
  }
  if (confirmedIds.has(entry.command.cmdId) || snapshotConfirmsCmdId(snapshot, entry.command.cmdId)) {
    return false;
  }
  if (
    entry.baseEventSeq !== undefined &&
    typeof snapshot.eventSeq === "number" &&
    snapshot.eventSeq > entry.baseEventSeq
  ) {
    return false;
  }
  if (entry.baseStoryRevision !== undefined && snapshot.story?.revision !== entry.baseStoryRevision) {
    return false;
  }
  return true;
}

export class ChatCommandQueue {
  private readonly pending: QueuedChatCommand[] = [];
  private readonly seenCmdIds = new Set<string>();
  private readonly confirmedCmdIds = new Set<string>();
  private readonly confirmedOrder: string[] = [];
  private flushing = false;

  size(): number {
    return this.pending.length;
  }

  markConfirmed(cmdId: string): void {
    const id = cmdId.trim();
    if (!id) {
      return;
    }
    if (!this.confirmedCmdIds.has(id)) {
      this.confirmedCmdIds.add(id);
      this.confirmedOrder.push(id);
      while (this.confirmedOrder.length > MAX_CONFIRMED_CMD_IDS) {
        const evicted = this.confirmedOrder.shift();
        if (evicted) {
          this.confirmedCmdIds.delete(evicted);
        }
      }
    }
    for (let idx = this.pending.length - 1; idx >= 0; idx -= 1) {
      if (this.pending[idx].command.cmdId === id) {
        this.pending.splice(idx, 1);
        this.seenCmdIds.delete(id);
      }
    }
  }

  enqueue(command: ChatUpstreamCommand, authority?: ChatCommandAuthority): boolean {
    const id = command.cmdId?.trim();
    const sessionId = authority?.sessionId?.trim() ?? "";
    if (!id || !sessionId || this.seenCmdIds.has(id) || this.confirmedCmdIds.has(id)) {
      return false;
    }
    if (this.pending.length >= MAX_QUEUED_COMMANDS) {
      const dropped = this.pending.shift();
      if (dropped?.command.cmdId) {
        this.seenCmdIds.delete(dropped.command.cmdId);
      }
    }
    this.pending.push({
      command: { ...command, cmdId: id },
      sessionId,
      baseEventSeq: authority?.baseEventSeq,
      baseStoryRevision: authority?.baseStoryRevision,
    });
    this.seenCmdIds.add(id);
    return true;
  }

  clear(): void {
    this.pending.length = 0;
    this.seenCmdIds.clear();
  }

  async flush(
    reconcileSnapshot: () => Promise<ChatSnapshot | null | undefined>,
    sendCommand: (command: ChatUpstreamCommand) => Promise<ChatCommandResult | void>,
  ): Promise<number> {
    if (this.flushing || this.pending.length === 0) {
      return 0;
    }
    this.flushing = true;
    let flushedCount = 0;
    try {
      const reconciled = await reconcileSnapshot();
      if (!reconciled || !reconciled.sessionId) {
        this.clear();
        return 0;
      }

      const retained = this.pending.filter((entry) =>
        isQueuedEntryValidForSnapshot(entry, reconciled, this.confirmedCmdIds),
      );
      this.clear();
      for (const entry of retained) {
        this.pending.push(entry);
        this.seenCmdIds.add(entry.command.cmdId);
      }

      let rollingSnapshot: ChatSnapshot = reconciled;
      while (this.pending.length > 0) {
        const next = this.pending[0];
        if (
          rollingSnapshot.sessionId !== next.sessionId ||
          this.confirmedCmdIds.has(next.command.cmdId) ||
          snapshotConfirmsCmdId(rollingSnapshot, next.command.cmdId) ||
          (next.command.type === "submit-option" &&
            next.baseStoryRevision !== undefined &&
            rollingSnapshot.story?.revision !== next.baseStoryRevision)
        ) {
          this.pending.shift();
          this.seenCmdIds.delete(next.command.cmdId);
          continue;
        }
        const sentSnapshot = await sendCommand(next.command);
        this.pending.shift();
        this.seenCmdIds.delete(next.command.cmdId);
        this.markConfirmed(next.command.cmdId);
        if (sentSnapshot) {
          rollingSnapshot = sentSnapshot;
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
  reconcileSnapshot: () => Promise<ChatSnapshot | null | undefined>;
  sendCommand: (command: ChatUpstreamCommand) => Promise<ChatCommandResult | void>;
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
