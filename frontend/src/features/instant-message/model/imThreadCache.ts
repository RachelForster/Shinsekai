import type { QueryClient } from "@tanstack/react-query";

import { imThreadDetailQueryKey, imThreadsQueryKey } from "../../../entities/im/repository";
import { markVoiceSegmentsRead } from "../../../shared/platform/slices/imSegments";
import type { ImMessage, ImThreadDetail, ImThreadSummary } from "../../../shared/platform/types";

/**
 * Inserts or updates a thread summary in the IM thread list cache and keeps
 * threads ordered by latest activity timestamp.
 */
export function upsertImThreadSummary(client: QueryClient, summary: ImThreadSummary): void {
  client.setQueryData<ImThreadSummary[]>(imThreadsQueryKey, (current = []) => {
    const exists = current.some((item) => item.id === summary.id);
    const updated = exists ? current.map((item) => (item.id === summary.id ? summary : item)) : [summary, ...current];
    return [...updated].sort((a, b) => (b.lastMessageAt || b.updatedAt) - (a.lastMessageAt || a.updatedAt));
  });
  client.setQueryData<ImThreadDetail | undefined>(imThreadDetailQueryKey(summary.id), (prev) =>
    prev ? { ...prev, thread: summary } : prev,
  );
}

/**
 * Replaces the cached detail for a thread and synchronizes its list summary.
 */
export function applyImDetailUpdate(client: QueryClient, detail: ImThreadDetail): void {
  client.setQueryData<ImThreadDetail>(imThreadDetailQueryKey(detail.thread.id), detail);
  upsertImThreadSummary(client, detail.thread);
}

/**
 * Merges newly persisted user/assistant messages into the cached thread detail,
 * deduplicating by message ID and sorting by sequence number.
 */
export function appendImMessagesToCache(
  client: QueryClient,
  thread: ImThreadSummary,
  extraMessages: readonly ImMessage[],
  userMessage?: ImMessage | null,
): void {
  const additions = [userMessage, ...extraMessages].filter((m): m is ImMessage => Boolean(m));
  let cacheMissed = false;
  client.setQueryData<ImThreadDetail | undefined>(imThreadDetailQueryKey(thread.id), (prev) => {
    if (!prev) {
      cacheMissed = true;
      return prev;
    }
    const byId = new Map(prev.messages.map((m) => [m.id, m]));
    for (const msg of additions) {
      byId.set(msg.id, msg);
    }
    const merged = [...byId.values()].sort((a, b) => a.seq - b.seq);
    return { ...prev, thread, messages: merged };
  });
  if (cacheMissed) {
    void client.invalidateQueries({ queryKey: imThreadDetailQueryKey(thread.id) });
  }
  upsertImThreadSummary(client, thread);
}

/**
 * Removes trailing assistant messages from the cached thread detail before
 * revealing rerolled replies.
 */
export function stripTrailingAssistantMessages(client: QueryClient, threadId: string): void {
  client.setQueryData<ImThreadDetail | undefined>(imThreadDetailQueryKey(threadId), (prev) => {
    if (!prev) return prev;
    const kept = [...prev.messages];
    while (kept.length > 0 && kept[kept.length - 1].role === "assistant") {
      kept.pop();
    }
    return { ...prev, messages: kept };
  });
}

/**
 * Marks voice segments on a cached message as read after playback begins.
 */
export function markImMessageVoiceReadInCache(client: QueryClient, updated: ImMessage): void {
  client.setQueryData<ImThreadDetail | undefined>(imThreadDetailQueryKey(updated.threadId), (prev) => {
    if (!prev) return prev;
    return {
      ...prev,
      messages: prev.messages.map((item) =>
        item.id === updated.id ? { ...item, message: markVoiceSegmentsRead(item.message) } : item,
      ),
    };
  });
}
